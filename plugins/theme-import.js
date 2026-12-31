// ==LiLite==
// @name        主题助手
// @id          theme-import
// @version     4.22
// @versionCode 422
// @description 作用：批量导入主题包（每批最多 5 个）、粘贴链接/文本导入、读剪贴板导入、导出全部已安装主题、对照清单查漏，以及切换/删除主题。权限：app 读取、安装、切换、删除和导出 App 主题；files 读写插件文件夹及选择主题文件；network 下载你粘贴的/指定的外部主题链接；clipboard 复制主题链接或分享文本；device 震动反馈及读取剪贴板。风险：会修改或删除 App 主题（删除前确认）、读取剪贴板文本并访问你提供的外部链接；不读取或上传 B站登录 Cookie，不修改账号数据；请只安装可信来源的主题包。
// @author      诺兰Nolan
// @icon        paintpalette.fill pink
// @permission  app, files, network, clipboard, device
// @changelog   补充插件作用、权限用途与风险说明
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const s = lilite.settings({
  autoApply: {
    title: '导入后切到最后一个成功的主题',
    default: false,
  },
  gapMs: {
    title: '每个主题之间停顿（毫秒）',
    default: 150,
    min: 100,
    max: 1000,
    step: 50,
    description: '装完一个留点喘息时间，减少卡顿',
  },
})

const TMP_DIR = 'theme_import'
const MAX_RESULTS = 30
const SHOW_RESULTS = 10
const MAX_INSTALLED_ROWS = 20
const TEXT_CHUNK = 160000      // 粘贴文本每次写入的字符数（小片走桥接，避免一次性大分配）
const MAX_FILE_MB = 40         // 单个主题包超过这个大小直接跳过，防止安装时把 App 内存撑爆
const MAX_ITEMS = 300          // 单次最多导入项数，防止异常输入
const BATCH_SIZE = 5           // 每批最多选几个文件（系统选择器不能限数量，改为每次选 1 个、连选 5 次为一批）

let pageRef = null
let busy = false
let busyKind = 'import'   // 'import' | 'export'
let cancelRequested = false
let progress = null
let results = []
let runStats = { ok: 0, fail: 0 }
let installedCache = []
let lastUiAt = 0
let uiTimer = null
let rendering = false
let pendingRefresh = false
let tmpSeq = 0
let sourceText = ''            // 粘贴原文（全局持有，导入结束立即清空释放）
let checkResult = null         // { total, exact, fuzzy, missing: [] }

// 读回上次的导入结果、计数与查漏结果（旧版本数据也能兼容）
try {
  const saved = JSON.parse(localStorage.getItem('lastResults') || '[]')
  if (Array.isArray(saved)) results = saved.slice(-MAX_RESULTS)
  const st = JSON.parse(localStorage.getItem('lastStats') || 'null')
  if (st && typeof st === 'object') {
    runStats = { ok: Number(st.ok) || 0, fail: Number(st.fail) || 0 }
  } else {
    runStats = {
      ok: results.filter(r => r.ok).length,
      fail: results.filter(r => !r.ok).length,
    }
  }
  const ck = JSON.parse(localStorage.getItem('lastCheck') || 'null')
  if (ck && typeof ck === 'object' && Array.isArray(ck.missing)) checkResult = ck
} catch (e) {}

function pushResult(r) {
  results.push(r)
  if (results.length > MAX_RESULTS) results.splice(0, results.length - MAX_RESULTS)
}

function saveState() {
  try {
    localStorage.setItem('lastResults', JSON.stringify(results.slice(-MAX_RESULTS)))
    localStorage.setItem('lastStats', JSON.stringify(runStats))
  } catch (e) {}
}

function errText(e) {
  if (!e) return '未知错误'
  return String(e.message || e || '').slice(0, 200)
}

function isOOM(v) {
  const msg = (v && v.message) ? String(v.message) : String(v || '')
  return /out of memory|memory pressure|内存/i.test(msg)
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, Math.max(100, Number(ms) || 100)))
}

function safeRun(p) {
  if (p && typeof p.catch === 'function') {
    p.catch(e => {
      busy = false
      busyKind = 'import'
      progress = null
      try { lilite.toast('出错：' + errText(e)) } catch (x) {}
    })
  }
}

function refreshPage() {
  if (rendering) {
    pendingRefresh = true
    return
  }
  try {
    if (pageRef && typeof pageRef.refresh === 'function') pageRef.refresh()
  } catch (e) {}
}

// 重绘节流：导入过程中最多约每 600ms 刷新一次页面并保存一次状态
function scheduleRefresh(force) {
  const minGap = 600
  const now = Date.now()
  if (force || now - lastUiAt >= minGap) {
    if (uiTimer) { clearTimeout(uiTimer); uiTimer = null }
    lastUiAt = now
    saveState()
    refreshPage()
    return
  }
  if (!uiTimer) {
    uiTimer = setTimeout(() => {
      uiTimer = null
      lastUiAt = Date.now()
      saveState()
      refreshPage()
    }, minGap - (now - lastUiAt))
  }
}

function stopImport() {
  if (!busy) return
  cancelRequested = true
  try { lilite.toast('正在停止…') } catch (e) {}
}

// ---------- 临时文件 ----------

async function removeTmp(path) {
  if (!path) return
  try { await lilite.files.remove(path) } catch (e) {}
}

async function cleanupTmp() {
  try {
    const list = await lilite.files.list(TMP_DIR)
    if (!Array.isArray(list)) return
    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      if (!f || f.folder) continue
      const p = f.path || (TMP_DIR + '/' + f.name)
      try { await lilite.files.remove(p) } catch (e) {}
    }
  } catch (e) {}
}
try { safeRun(cleanupTmp()) } catch (e) {}

// 把 text 的 [start, end) 分小片写入临时文件（避免一次性切片/传大字符串）
async function writeTextRange(path, text, start, end) {
  let first = true
  for (let pos = start; pos < end; pos += TEXT_CHUNK) {
    const part = text.slice(pos, Math.min(end, pos + TEXT_CHUNK))
    if (first) {
      await lilite.files.write(path, part)
      first = false
    } else {
      await lilite.files.append(path, part)
    }
  }
  if (first) await lilite.files.write(path, '')
}

// 把一项内容准备成安装用的 Source（优先走临时文件路径，失败不盲目回落大对象）
async function prepareSource(item, setTmp) {
  if (!item) throw new Error('无效项目')

  if (item.file) {
    const f = item.file
    item.file = null
    if (!f) throw new Error('文件无法读取')
    const size = Number(f.size) || 0
    if (size > MAX_FILE_MB * 1024 * 1024) {
      throw new Error('主题包过大（' + (size / 1048576).toFixed(1) + ' MB），已跳过')
    }
    // 直接把 File 交给 App 原生层读取安装，不在 JS 里切片/转存，避免再复制一份内容占内存
    return f
  }

  if (item.url) {
    const p = TMP_DIR + '/u' + (++tmpSeq) + '.json'
    try {
      const info = await lilite.download(item.url, { name: p, to: 'files' })
      if (info) {
        const path = info.path || (info.name ? (TMP_DIR + '/' + info.name) : p)
        setTmp(path)
        return path
      }
    } catch (e) {
      if (isOOM(e)) throw e
      return { url: item.url }
    }
    return { url: item.url }
  }

  if (typeof item.content === 'string') {
    const p = TMP_DIR + '/b' + (++tmpSeq) + '.json'
    await lilite.files.write(p, item.content)
    setTmp(p)
    return p
  }

  if (typeof item.start === 'number' && typeof item.end === 'number') {
    const text = sourceText
    if (!text) throw new Error('内容已释放')
    const p = TMP_DIR + '/t' + (++tmpSeq) + '.json'
    await writeTextRange(p, text, item.start, item.end)
    setTmp(p)
    return p
  }

  throw new Error('没有可导入的内容')
}

// 安装单项：任何错误都在这里吃掉，返回结果对象
async function installItem(item, index) {
  const fallbackLabel = `第 ${index + 1} 项`
  const label = (item && item.label) ? String(item.label).slice(0, 60) : fallbackLabel
  let tmpPath = ''
  try {
    const source = await prepareSource(item, p => { tmpPath = p })
    let res = await lilite.app.themes.install(source, { apply: false })
    if (res && typeof res.then === 'function') res = await res
    return {
      ok: true,
      name: (res && res.name) || label,
      label: label,
      accent: (res && res.accent) || '',
      id: (res && res.id) || '',
    }
  } catch (e) {
    return { ok: false, label: label, message: errText(e) }
  } finally {
    if (tmpPath) await removeTmp(tmpPath)
  }
}

// ---------- 收尾提示 ----------

async function finishBatch(lastOk, stoppedByOOM, remain, quietIfEmpty) {
  if (!stoppedByOOM && s.autoApply && lastOk && lastOk.id) {
    try { await lilite.app.themes.apply(lastOk.id) } catch (e) {}
  }
  busy = false
  busyKind = 'import'
  cancelRequested = false
  progress = null
  if (uiTimer) { clearTimeout(uiTimer); uiTimer = null }
  lastUiAt = 0

  if (stoppedByOOM) {
    // 内存刚耗尽：先不调 themes.list / 不立即整页重绘，延后让内存回收
    saveState()
    try {
      uiTimer = setTimeout(() => {
        uiTimer = null
        refreshPage()
      }, 1500)
    } catch (e) {}
  } else {
    try {
      const l = await lilite.app.themes.list()
      if (Array.isArray(l)) installedCache = l
    } catch (e) {}
    scheduleRefresh(true)
  }

  try { lilite.device.haptic(runStats.fail ? 'warning' : 'success') } catch (e) {}
  const done = runStats.ok + runStats.fail
  try {
    if (stoppedByOOM) {
      lilite.toast('内存不足，已停止：成功 ' + runStats.ok + ' 个，失败 ' + runStats.fail + ' 个' + (remain > 0 ? '，' + remain + ' 个未导入' : ''))
    } else if (done === 0) {
      if (!quietIfEmpty) lilite.toast('没有导入任何主题')
    } else if (remain > 0) {
      lilite.toast('已停止：成功 ' + runStats.ok + ' 个，失败 ' + runStats.fail + ' 个，' + remain + ' 个未导入')
    } else if (runStats.fail) {
      lilite.toast('导入完成：成功 ' + runStats.ok + ' 个，失败 ' + runStats.fail + ' 个')
    } else {
      lilite.toast('已导入 ' + runStats.ok + ' 个主题')
    }
  } catch (e) {}
}

// ---------- 批量安装（列表：粘贴 / 剪贴板） ----------

async function runImport(items) {
  if (busy) {
    sourceText = ''
    try { lilite.toast('正在导入，请稍候') } catch (e) {}
    return
  }
  const list = []
  if (items) {
    for (let i = 0; i < items.length; i++) if (items[i]) list.push(items[i])
  }
  if (!list.length) {
    sourceText = ''
    try { lilite.toast('没有可导入的主题') } catch (e) {}
    return
  }

  busy = true
  busyKind = 'import'
  cancelRequested = false
  results = []
  runStats = { ok: 0, fail: 0 }
  progress = { done: 0, total: list.length, label: String(list[0].label || '').slice(0, 40) }
  saveState()
  refreshPage()

  let lastOk = null
  let processed = 0
  let stoppedByOOM = false

  try {
    try {
      const l = await lilite.app.themes.list()
      if (Array.isArray(l)) installedCache = l
    } catch (e) {}

    for (let i = 0; i < list.length; i++) {
      if (cancelRequested) break
      const item = list[i]
      progress = { done: i, total: list.length, label: String(item.label || '').slice(0, 40) }
      scheduleRefresh(false)

      if (i > 0) {
        await sleep(s.gapMs)
        if (cancelRequested) break
      }

      const r = await installItem(item, i)
      list[i] = null
      processed++
      if (r.ok) {
        runStats.ok++
        if (r.id) lastOk = { id: r.id }
        pushResult(r)
      } else {
        runStats.fail++
        pushResult(r)
        if (isOOM(r.message)) {
          stoppedByOOM = true
          break
        }
      }
      scheduleRefresh(false)
    }
  } catch (e) {
    try { lilite.toast('导入中断：' + errText(e)) } catch (err) {}
  } finally {
    const remain = Math.max(0, list.length - processed)
    for (let i = 0; i < list.length; i++) list[i] = null
    list.length = 0
    // 先释放大文本，再做任何收尾/UI 操作
    sourceText = ''
    await finishBatch(lastOk, stoppedByOOM, remain, false)
  }
}

// ---------- 每批最多 5 个：系统选择器只能单选（multiple:false），选完一个装完自动再弹，满 5 个问是否继续下一批 ----------
// 不用 pick({ multiple: true })：多选时 App 会把选中的多个文件一次性塞进 JS 内存，选 9 个就可能 OOM。

// 文件选择器直接选中「批量导出」的主题合集 JSON 时，自动拆成多个主题逐个安装
async function readBundleFromFile(f, limit) {
  try {
    if (!f || typeof f.text !== 'function') return null
    const name = String(f.name || '')
    const size = Number(f.size) || 0
    if (size < 16 || size > 10 * 1024 * 1024) return null
    if (!/\.json$/i.test(name) && !/主题合集|bundle/i.test(name)) return null
    const text = await f.text()
    if (!text || text.indexOf('lilite-theme-bundle') < 0) return null
    const obj = JSON.parse(text)
    if (!obj || obj.format !== 'lilite-theme-bundle' || !Array.isArray(obj.themes)) return null
    const out = []
    for (let i = 0; i < obj.themes.length && out.length < limit; i++) {
      const t = obj.themes[i] || {}
      const content = typeof t.content === 'string' ? t.content : ''
      if (!content) continue
      out.push({ label: String(t.name || t.id || `主题 ${i + 1}`).slice(0, 60), content })
    }
    return out.length ? out : null
  } catch (e) {
    return null
  }
}

async function pickFilesOneByOne() {
  if (busy) {
    try { lilite.toast('正在导入，请稍候') } catch (e) {}
    return
  }

  busy = true
  busyKind = 'import'
  cancelRequested = false
  results = []
  runStats = { ok: 0, fail: 0 }
  progress = { done: 0, total: 0, label: '' }
  saveState()
  refreshPage()

  let lastOk = null
  let stoppedByOOM = false
  let total = 0
  let batchCount = 0

  try {
    try {
      const l = await lilite.app.themes.list()
      if (Array.isArray(l)) installedCache = l
    } catch (e) {}

    while (!cancelRequested && total < MAX_ITEMS) {
      let files = []
      try {
        files = await lilite.files.pick({ multiple: false })
      } catch (e) {
        try { lilite.toast('打不开文件选择器：' + errText(e)) } catch (err) {}
        break
      }
      if (!files || !files.length) break   // 取消选择 = 结束
      let f = files[0]
      files[0] = null
      files = null

      total++
      batchCount++
      const label = (f && f.name) ? String(f.name) : `文件 ${total}`
      let bundleItems = null
      try { bundleItems = await readBundleFromFile(f, Math.max(1, MAX_ITEMS - total + 1)) } catch (e) {}
      if (bundleItems && bundleItems.length) {
        f = null
        const n = bundleItems.length
        const baseDone = total - 1
        const totalAll = baseDone + n
        for (let j = 0; j < n; j++) {
          if (cancelRequested) break
          const it = bundleItems[j]
          progress = { done: baseDone + j, total: totalAll, label: String(it.label || '').slice(0, 40) }
          scheduleRefresh(false)
          const r = await installItem(it, baseDone + j)
          bundleItems[j] = null
          if (r.ok) {
            runStats.ok++
            if (r.id) lastOk = { id: r.id }
            pushResult(r)
          } else {
            runStats.fail++
            pushResult(r)
            if (isOOM(r.message)) {
              stoppedByOOM = true
              break
            }
          }
          scheduleRefresh(false)
          if (j < n - 1 && !cancelRequested) await sleep(Math.max(250, Number(s.gapMs) || 150))
        }
        bundleItems = null
        total = baseDone + n
        if (stoppedByOOM || cancelRequested) break
      } else {
        progress = { done: total - 1, total: total, label: label.slice(0, 40) }
        scheduleRefresh(false)

        const pending = installItem({ label: label, file: f }, total - 1)
        f = null
        const r = await pending
        if (r.ok) {
          runStats.ok++
          if (r.id) lastOk = { id: r.id }
          pushResult(r)
        } else {
          runStats.fail++
          pushResult(r)
          if (isOOM(r.message)) {
            stoppedByOOM = true
            break
          }
        }
        scheduleRefresh(false)
      }

      if (cancelRequested) break
      // 喘口气让界面刷新、上一个 File 释放
      await sleep(Math.max(250, Number(s.gapMs) || 150))

      // 每批满 5 个：问是否继续下一批，不继续就停
      if (batchCount >= BATCH_SIZE) {
        let cont = false
        try {
          cont = await lilite.confirm(
            '本批已导入 ' + batchCount + ' 个（累计成功 ' + runStats.ok + ' 个、失败 ' + runStats.fail + ' 个）。继续下一批（最多 ' + BATCH_SIZE + ' 个）？',
            '主题助手'
          )
        } catch (e) {
          cont = false
        }
        if (!cont) break
        batchCount = 0
      }
    }
  } catch (e) {
    try { lilite.toast('导入中断：' + errText(e)) } catch (err) {}
  } finally {
    sourceText = ''
    await finishBatch(lastOk, stoppedByOOM, 0, true)
  }
}

async function pickFilesBatch() {
  // 兼容旧按钮：现在一律逐个选，避免多选文件撑爆内存
  return pickFilesOneByOne()
}

// ---------- 粘贴文本 / 链接解析（零拷贝：只记偏移，不动原字符串） ----------

// 扫描 [from, to) 范围内的顶层 {...} / [...] 片段，返回 [start, end) 偏移；忽略字符串里的括号
function scanSegments(text, from, to) {
  const startAt = from == null ? 0 : from
  const endAt = to == null ? text.length : to
  const segs = []
  let depth = 0
  let start = -1
  let inStr = false
  let esc = false
  for (let i = startAt; i < endAt; i++) {
    const c = text.charCodeAt(i)
    if (inStr) {
      if (esc) esc = false
      else if (c === 92) esc = true      // \
      else if (c === 34) inStr = false   // "
      continue
    }
    if (c === 34) { inStr = true; continue }
    if (c === 123 || c === 91) {         // { [
      if (depth === 0) start = i
      depth++
    } else if (c === 125 || c === 93) {  // } ]
      if (depth > 0) depth--
      if (depth === 0 && start >= 0) {
        segs.push([start, i + 1])
        start = -1
        if (segs.length >= MAX_ITEMS) break
      }
    }
  }
  return segs
}

function pickName(head) {
  const m = head.match(/"(?:name|title)"\s*:\s*"((?:[^"\\]|\\.)*)"/)
  if (!m) return ''
  try {
    return String(JSON.parse('"' + m[1] + '"')).slice(0, 40)
  } catch (e) {
    return m[1].slice(0, 40)
  }
}

function makeChunkItem(text, seg, index) {
  const head = text.slice(seg[0], Math.min(seg[1], seg[0] + 4000))
  const name = pickName(head)
  return { label: name || `主题 ${index + 1}`, start: seg[0], end: seg[1] }
}

function parseInput(input) {
  const text = input == null ? '' : String(input)
  let s0 = 0
  let e0 = text.length
  while (s0 < e0 && text.charCodeAt(s0) <= 32) s0++
  while (e0 > s0 && text.charCodeAt(e0 - 1) <= 32) e0--
  if (e0 - s0 < 2) return []
  const items = []
  const first = text.charCodeAt(s0)

  // 0) 批量导出的主题合集（一个 JSON 包多个主题）
  if (first === 123 && text.indexOf('lilite-theme-bundle') >= 0 && text.indexOf('lilite-theme-bundle') < s0 + 200) {
    try {
      const obj = JSON.parse(text.slice(s0, e0))
      if (obj && obj.format === 'lilite-theme-bundle' && Array.isArray(obj.themes)) {
        for (let i = 0; i < obj.themes.length && items.length < MAX_ITEMS; i++) {
          const t = obj.themes[i] || {}
          const content = typeof t.content === 'string' ? t.content : ''
          if (!content) continue
          items.push({ label: String(t.name || t.id || `主题 ${i + 1}`).slice(0, 60), content })
        }
        if (items.length) return items
      }
    } catch (e) {}
  }

  // 1) JSON 数组 / 单个对象 / 连续多个对象：只记录偏移
  if (first === 91 || first === 123) {   // [ or {
    const segs = scanSegments(text, s0, e0)
    if (segs.length) {
      if (segs.length === 1 && first === 91 && segs[0][0] === s0 && segs[0][1] === e0) {
        // 整个输入是一个数组：把数组里的元素逐个当主题
        const inner = scanSegments(text, s0 + 1, e0 - 1)
        for (let i = 0; i < inner.length; i++) items.push(makeChunkItem(text, inner[i], items.length))
      } else {
        for (let i = 0; i < segs.length; i++) {
          const seg = segs[i]
          if (text.charCodeAt(seg[0]) === 91) {
            const inner = scanSegments(text, seg[0] + 1, seg[1] - 1)
            for (let k = 0; k < inner.length && items.length < MAX_ITEMS; k++) {
              items.push(makeChunkItem(text, inner[k], items.length))
            }
          } else {
            items.push(makeChunkItem(text, seg, items.length))
          }
          if (items.length >= MAX_ITEMS) break
        }
      }
      if (items.length) return items
    }
  }

  // 2) 文本里的链接（不整段 split，直接在原文上扫）
  const urlRe = /https?:\/\/[^\s"'<>`]+/g
  const seen = new Set()
  let m
  while ((m = urlRe.exec(text)) !== null) {
    if (m.index < s0) continue
    if (m.index >= e0) break
    // 跳过 # 开头的注释行
    const ls = text.lastIndexOf('\n', m.index - 1) + 1
    let q = ls
    while (q < m.index && text.charCodeAt(q) <= 32) q++
    if (text.charCodeAt(q) === 35) continue    // '#'
    const u = m[0].replace(/[)\]}>，。、；;！!？?]+$/g, '')
    if (!u || seen.has(u)) continue
    seen.add(u)
    let name = ''
    try {
      const p = new URL(u).pathname.split('/').filter(Boolean).pop() || ''
      name = decodeURIComponent(p)
    } catch (e) {}
    items.push({ label: (name || u).slice(0, 60), url: u })
    if (items.length >= MAX_ITEMS) break
  }
  if (items.length) return items

  // 3) 其它文本：当作一整份主题内容试一次
  if (e0 - s0 > 1) {
    let nl = text.indexOf('\n', s0)
    if (nl < 0 || nl > e0) nl = e0
    const firstLine = text.slice(s0, Math.min(nl, s0 + 24))
    items.push({ label: firstLine || '粘贴的主题', start: s0, end: e0 })
  }
  return items
}

async function submitText(text) {
  let raw = String(text || '')
  let items = []
  try {
    items = parseInput(raw)
  } catch (e) {
    raw = null
    try { lilite.toast('内容解析失败：' + errText(e)) } catch (err) {}
    return
  }
  if (!items.length) {
    raw = null
    try { lilite.toast('没识别到链接或主题内容') } catch (e) {}
    return
  }
  try { await lilite.app.back() } catch (e) {}
  sourceText = items.some(it => typeof it.start === 'number' && typeof it.end === 'number') ? raw : ''
  raw = null
  await runImport(items)
}

async function importFromClipboard() {
  if (busy) {
    try { lilite.toast('正在导入，请稍候') } catch (e) {}
    return
  }
  let text = ''
  try { text = await lilite.device.paste() } catch (e) {}
  if (!text || !String(text).trim()) {
    try { lilite.toast('剪贴板里没有文字') } catch (e) {}
    return
  }
  let raw = String(text)
  text = null
  let items = []
  try {
    items = parseInput(raw)
  } catch (e) {
    raw = null
    try { lilite.toast('内容解析失败：' + errText(e)) } catch (err) {}
    return
  }
  if (!items.length) {
    raw = null
    try { lilite.toast('没识别到链接或主题内容') } catch (e) {}
    return
  }
  sourceText = items.some(it => typeof it.start === 'number' && typeof it.end === 'number') ? raw : ''
  raw = null
  await runImport(items)
}

function openPasteSheet() {
  try {
    lilite.sheet('主题助手', () => {
      try {
        return [
          { text: '每行一个主题链接，也可以把整段主题文本或 JSON 直接粘贴进来，会逐个安装。' },
          {
            input: '导入',
            value: '',
            multiline: true,
            placeholder: 'https://…\nhttps://…',
            onSubmit: text => { safeRun(submitText(text)) },
          },
        ]
      } catch (e) {
        return [
          { header: '主题助手' },
          { text: '面板出错：' + errText(e) },
        ]
      }
    })
  } catch (e) {
    try { lilite.toast('打不开面板：' + errText(e)) } catch (err) {}
  }
}

// ---------- 已安装主题操作 ----------

async function refreshInstalled() {
  try {
    const l = await lilite.app.themes.list()
    if (Array.isArray(l)) installedCache = l
  } catch (e) {}
}

async function applyTheme(t) {
  try {
    if (busy) {
      lilite.toast('正在导入，请稍候')
      return
    }
    const ok = await lilite.app.themes.apply(t.id)
    lilite.toast(ok ? `已切换到「${t.name || t.id}」` : '切换失败')
  } catch (e) {
    try { lilite.toast('切换失败：' + errText(e)) } catch (err) {}
  }
  await refreshInstalled()
  refreshPage()
}

async function removeTheme(t) {
  try {
    if (busy) {
      lilite.toast('正在导入，请稍候')
      return
    }
    const yes = await lilite.confirm(`删除主题「${t.name || t.id}」？`, '删除主题')
    if (!yes) return
    const ok = await lilite.app.themes.remove(t.id)
    lilite.toast(ok ? '已删除' : '删除失败')
  } catch (e) {
    try { lilite.toast('删除失败：' + errText(e)) } catch (err) {}
  }
  await refreshInstalled()
  refreshPage()
}

async function exportTheme(t) {
  try {
    if (busy) {
      lilite.toast('正在导入，请稍候')
      return
    }
    lilite.toast('正在导出主题…')
    const info = await lilite.app.themes.export(t.id)
    if (!info || !info.path) {
      lilite.toast('导出失败：没有拿到主题文件')
      return
    }
    await lilite.files.share(info.path, info.name || (t.name || t.id) + '.json')
    lilite.toast('已打开分享面板')
  } catch (e) {
    try { lilite.toast('导出失败：' + errText(e)) } catch (err) {}
  }
}

async function exportAllThemes() {
  try {
    if (busy) {
      lilite.toast(busyKind === 'export' ? '正在导出，请稍候' : '正在导入，请稍候')
      return
    }
    await refreshInstalled()
    const list = installedCache.slice()
    if (!list.length) {
      lilite.toast('还没有已安装主题')
      return
    }
    const yes = await lilite.confirm(`把 ${list.length} 个已安装主题打包成一个文件导出？`, '批量导出主题')
    if (!yes) return
    busy = true
    busyKind = 'export'
    cancelRequested = false
    progress = { done: 0, total: list.length, label: '准备导出…' }
    scheduleRefresh(true)

    const d = new Date()
    const p2 = n => String(n).padStart(2, '0')
    const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}`
    const fileName = `主题合集_${stamp}.json`
    const path = 'theme_export/' + fileName
    // 逐项追加写入，避免把所有主题内容同时堆在内存里
    await lilite.files.write(path, `{"format":"lilite-theme-bundle","version":1,"exportedAt":${d.getTime()},"themes":[`)
    let count = 0
    let fail = 0
    for (let i = 0; i < list.length; i++) {
      if (cancelRequested) break
      const t = list[i]
      progress = { done: i, total: list.length, label: String(t.name || t.id || '').slice(0, 40) }
      scheduleRefresh(false)
      let tmp = ''
      try {
        const info = await lilite.app.themes.export(t.id)
        if (!info || !info.path) { fail++; continue }
        tmp = info.path
        const content = await lilite.files.read(info.path, 'text')
        if (typeof content !== 'string') { fail++; continue }
        const entry = JSON.stringify({
          id: t.id || '',
          name: t.name || '',
          accent: t.accent || '',
          fileName: info.name || '',
          content,
        })
        await lilite.files.append(path, (count > 0 ? ',' : '') + entry)
        count++
      } catch (e) {
        fail++
      } finally {
        if (tmp) await removeTmp(tmp)
      }
    }
    if (cancelRequested || !count) {
      await removeTmp(path)
      finishExport()
      lilite.toast(cancelRequested ? '已取消导出' : '导出失败：没有导出任何主题')
      return
    }
    await lilite.files.append(path, `],"count":${count}}`)
    progress = { done: list.length, total: list.length, label: '导出完成' }
    finishExport()
    lilite.toast(fail ? `已导出 ${count} 个主题（${fail} 个失败）` : `已导出 ${count} 个主题`)
    await lilite.files.share(path, fileName)
    return
  } catch (e) {
    finishExport()
    try { lilite.toast('批量导出失败：' + errText(e)) } catch (err) {}
  }
  refreshPage()
}

function finishExport() {
  busy = false
  busyKind = 'import'
  cancelRequested = false
  progress = null
  if (uiTimer) { clearTimeout(uiTimer); uiTimer = null }
  lastUiAt = 0
  scheduleRefresh(true)
}

// ---------- 对照清单查漏 ----------

function normalizeName(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase()
  s = s.replace(/\.(json|lilite|theme|txt)$/i, '')
  s = s.replace(/[\s_\-·.（）()【】\[\]「」《》]+/g, '')
  return s
}

function parseNameList(text) {
  const out = []
  const lines = String(text || '').split(/\r?\n/)
  const seen = new Set()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.charAt(0) === '#') continue
    if (seen.has(line)) continue
    seen.add(line)
    out.push(line)
  }
  return out
}

async function runCheck(text) {
  const raw = String(text || '')
  const trimmed = raw.trim()
  let list = []
  // 也支持直接粘贴主题包（JSON 数组/多个对象）或链接清单，自动取出其中的主题名/文件名
  const looksJson = trimmed.charAt(0) === '[' || trimmed.charAt(0) === '{'
  const looksLinks = !looksJson && /https?:\/\//.test(trimmed)
  if (looksJson || looksLinks) {
    try {
      const parts = parseInput(raw)
      for (const p of parts) {
        const lb = p && p.label ? String(p.label) : ''
        if (!lb || /^主题 \d+$/.test(lb)) continue
        list.push(lb)
      }
    } catch (e) {}
  }
  if (!list.length) list = parseNameList(raw)
  if (!list.length) {
    try { lilite.toast('没有识别到主题名称') } catch (e) {}
    return
  }
  let installed = []
  try {
    const l = await lilite.app.themes.list()
    if (Array.isArray(l)) {
      installed = l
      installedCache = l
    }
  } catch (e) {}

  const nameKeys = []
  const idKeys = []
  for (const t of installed) {
    if (!t) continue
    if (t.name) {
      const k = normalizeName(t.name)
      if (k) nameKeys.push(k)
    }
    if (t.id) {
      const k = normalizeName(t.id)
      if (k) idKeys.push(k)
    }
  }

  const missing = []
  const unresolved = []
  let exact = 0
  let fuzzy = 0

  for (const item of list) {
    const key = normalizeName(item)
    if (!key) continue
    if (nameKeys.includes(key) || idKeys.includes(key)) {
      exact++
    } else {
      unresolved.push({ raw: item, key: key })
    }
  }
  for (const u of unresolved) {
    let hit = false
    for (const nk of nameKeys) {
      if (nk && (nk.includes(u.key) || u.key.includes(nk))) { hit = true; break }
    }
    if (!hit) {
      for (const ik of idKeys) {
        if (ik && (ik.includes(u.key) || u.key.includes(ik))) { hit = true; break }
      }
    }
    if (hit) fuzzy++
    else missing.push(u.raw)
  }

  checkResult = { total: list.length, exact: exact, fuzzy: fuzzy, missing: missing }
  try { localStorage.setItem('lastCheck', JSON.stringify(checkResult)) } catch (e) {}
  refreshPage()
  try {
    const miss = missing.length
    lilite.toast(miss ? '对照完成：缺 ' + miss + ' 个' : '对照完成：清单里的都已安装')
  } catch (e) {}
}

async function checkFromSheet(text) {
  try { await lilite.app.back() } catch (e) {}
  await runCheck(text)
}

function openCheckSheet() {
  try {
    lilite.sheet('对照清单查漏', () => {
      try {
        return [
          { text: '粘贴全部主题的文件名或主题名（每行一个），也可以直接把原来的主题包 JSON / 链接清单整段粘进来；会对照当前已安装的主题，列出没找到的。' },
          {
            input: '对照',
            value: '',
            multiline: true,
            placeholder: '主题A\n主题B.json\n…',
            onSubmit: text => { safeRun(checkFromSheet(text)) },
          },
        ]
      } catch (e) {
        return [{ header: '对照清单查漏' }, { text: '面板出错：' + errText(e) }]
      }
    })
  } catch (e) {
    try { lilite.toast('打不开面板：' + errText(e)) } catch (err) {}
  }
}

async function copyInstalled() {
  try {
    let list = []
    try {
      const l = await lilite.app.themes.list()
      if (Array.isArray(l)) {
        list = l
        installedCache = l
      }
    } catch (e) {}
    const lines = []
    for (const t of list) {
      if (!t) continue
      lines.push(t.name ? String(t.name) : String(t.id || ''))
    }
    if (!lines.length) {
      lilite.toast('还没有已安装主题')
      return
    }
    lilite.copy(lines.join('\n'))
    lilite.toast('已复制 ' + lines.length + ' 个已安装主题名称')
  } catch (e) {
    try { lilite.toast('复制失败：' + errText(e)) } catch (err) {}
  }
}

// ---------- 页面 ----------

async function buildPage() {
  let installed = installedCache
  if (!busy) {
    try {
      const l = await lilite.app.themes.list()
      if (Array.isArray(l)) {
        installed = l
        installedCache = l
      }
    } catch (e) {}
  }
  if (!Array.isArray(installed)) installed = []

  const current = installed.find(t => t && t.current) || null
  const okCount = runStats.ok
  const failCount = runStats.fail

  const blocks = []

  blocks.push({
    stats: [
      { title: '已安装主题', value: installed.length, symbol: 'paintpalette.fill', color: 'pink' },
      { title: '上次成功', value: okCount, symbol: 'checkmark.circle.fill', color: 'green' },
      { title: '上次失败', value: failCount, symbol: 'xmark.circle.fill', color: failCount ? 'red' : 'gray' },
    ],
  })

  if (current) {
    blocks.push({
      title: current.name || current.id,
      subtitle: '当前主题' + (current.accent ? ' · ' + current.accent : ''),
      symbol: 'checkmark.circle.fill',
      color: current.accent || 'green',
    })
  }

  if (busy && progress && progress.total > 0) {
    const verb = busyKind === 'export' ? '正在导出' : '正在导入'
    blocks.push({
      progress: progress.total ? progress.done / progress.total : 0,
      title: `${verb} ${Math.min(progress.done + 1, progress.total)}/${progress.total}`,
      note: progress.label || '',
    })
  }

  blocks.push({ header: '主题助手', note: `每批最多 ${BATCH_SIZE} 个：系统选择器每次只能选 1 个（多选会把文件一次性塞进内存导致闪退），装完自动弹下一个，满 ${BATCH_SIZE} 个问是否继续；也可粘贴链接` })
  if (busy) {
    blocks.push({
      buttons: [
        { title: busyKind === 'export' ? '停止导出' : '停止导入', action: stopImport, destructive: true, symbol: 'stop.circle' },
      ],
    })
  } else {
    blocks.push({
      buttons: [
        { title: '导入主题包', action: () => { safeRun(pickFilesOneByOne()) }, primary: true, symbol: 'folder.badge.plus' },
        { title: '粘贴导入', action: () => { openPasteSheet() }, symbol: 'link' },
        { title: '读剪贴板', action: () => { safeRun(importFromClipboard()) }, symbol: 'doc.on.clipboard' },
        { title: '导出全部', action: () => { safeRun(exportAllThemes()) }, symbol: 'square.and.arrow.up.on.square' },
      ],
    })
  }
  blocks.push({
    toggle: '导入后切到最后一个成功的主题',
    value: !!s.autoApply,
    onChange: on => {
      try {
        s.autoApply = !!on
        refreshPage()
      } catch (e) {}
    },
  })

  if (results.length) {
    const shown = results.slice(-SHOW_RESULTS).reverse()
    const total = okCount + failCount
    blocks.push({
      header: '导入结果',
      note: `成功 ${okCount} 个，失败 ${failCount} 个` + (total > SHOW_RESULTS ? ` · 显示最近 ${shown.length} 条` : ''),
    })
    for (const r of shown) {
      if (r.ok) {
        blocks.push({
          title: r.name || r.label || '未命名主题',
          subtitle: r.label && r.label !== r.name ? r.label : '导入成功',
          value: '已导入',
          symbol: 'checkmark.circle.fill',
          color: r.accent || 'green',
        })
      } else {
        blocks.push({
          title: r.label || '导入失败',
          subtitle: r.message || '未知错误',
          value: '失败',
          symbol: 'xmark.circle.fill',
          color: 'red',
        })
      }
    }
  }

  blocks.push({ header: '查漏', note: '粘贴全部主题的文件名/主题名对照已安装清单' })
  blocks.push({
    buttons: [
      { title: '对照清单查漏', action: () => { openCheckSheet() }, symbol: 'checklist' },
      { title: '复制已安装清单', action: () => { safeRun(copyInstalled()) }, symbol: 'doc.on.doc' },
    ],
  })
  if (checkResult) {
    const found = (Number(checkResult.exact) || 0) + (Number(checkResult.fuzzy) || 0)
    const missList = Array.isArray(checkResult.missing) ? checkResult.missing : []
    blocks.push({
      stats: [
        { title: '对照总数', value: Number(checkResult.total) || 0, symbol: 'list.number', color: 'blue' },
        { title: '已安装命中', value: found, symbol: 'checkmark.circle.fill', color: 'green' },
        { title: '没找到', value: missList.length, symbol: 'questionmark.circle.fill', color: missList.length ? 'red' : 'gray' },
      ],
    })
    if (Number(checkResult.fuzzy) > 0) {
      blocks.push({ text: `其中 **${checkResult.fuzzy}** 个是按近似名称匹配上的（文件名和主题名略有差异）。` })
    }
    if (missList.length) {
      blocks.push({ header: '没有找到的主题', note: '点一下复制这个名称' })
      for (const name of missList) {
        blocks.push({
          title: name,
          value: '未找到',
          symbol: 'xmark.circle.fill',
          color: 'red',
          action: () => {
            try { lilite.copy(name); lilite.toast('已复制：' + name) } catch (e) {}
          },
        })
      }
      blocks.push({
        button: '复制全部缺失名称',
        symbol: 'doc.on.doc',
        action: () => {
          try {
            lilite.copy(missList.join('\n'))
            lilite.toast('已复制 ' + missList.length + ' 个缺失名称')
          } catch (e) {}
        },
      })
    } else {
      blocks.push({ text: '这份清单里的主题都已安装。' })
    }
  }

  const installedShown = installed
  blocks.push({
    header: '已安装主题',
    note: installed.length > MAX_INSTALLED_ROWS
      ? `共 ${installed.length} 个；点一下切换，长按删除/导出`
      : '点一下切换；长按可删除、导出',
  })
  if (!installed.length) {
    blocks.push({ empty: '还没有安装主题', symbol: 'paintpalette' })
  } else {
    for (const t of installedShown) {
      blocks.push({
        title: t.name || t.id,
        subtitle: t.id + (t.accent ? ' · ' + t.accent : ''),
        value: t.current ? '使用中' : '',
        symbol: t.current ? 'checkmark.circle.fill' : 'paintpalette.fill',
        color: t.accent || 'gray',
        action: () => {
          if (t.current) return
          safeRun(applyTheme(t))
        },
        menu: [
          { title: '设为当前主题', action: () => { safeRun(applyTheme(t)) }, symbol: 'checkmark.circle' },
          { title: '导出主题包', action: () => { safeRun(exportTheme(t)) }, symbol: 'square.and.arrow.up' },
          { title: '删除主题', action: () => { safeRun(removeTheme(t)) }, symbol: 'trash', destructive: true },
        ],
      })
    }
  }

  return blocks
}

async function render() {
  rendering = true
  try {
    return await buildPage()
  } catch (e) {
    try {
      return [
        { header: '主题助手' },
        { text: '页面加载出错：' + errText(e) },
      ]
    } catch (err) {
      return [{ text: '页面加载出错' }]
    }
  } finally {
    rendering = false
    if (pendingRefresh) {
      pendingRefresh = false
      try { refreshPage() } catch (e) {}
    }
  }
}

try {
  pageRef = lilite.page('主题助手', render, {
    entry: ['settings', 'mine'],
    symbol: 'paintpalette.fill',
    color: 'pink',
  })
} catch (e) {}
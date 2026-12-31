// ==LiLite==
// @name        主题助手
// @id          theme-import
// @version     4.23
// @versionCode 423
// @description 作用：仅从本地文件批量导入主题包（每批最多5个），导出全部/单个主题、对照清单查漏、切换或删除主题。权限：app 管理主题；files 选本地文件及读写插件文件；device 仅震动反馈。风险：会修改或删除 App 主题（删除前确认），只访问你选择的本地文件，不联网、不读剪贴板、不导出 Cookie、不上传数据。
// @author      诺兰Nolan
// @icon        paintpalette.fill pink
// @permission  app, files, device
// @changelog   4.23 仅支持本地文件导入，移除链接/剪贴板导入；精简介绍与权限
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

  if (typeof item.content === 'string') {
    const p = TMP_DIR + '/b' + (++tmpSeq) + '.json'
    await lilite.files.write(p, item.content)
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
    await finishBatch(lastOk, stoppedByOOM, 0, true)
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
  const list = parseNameList(raw)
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
          { text: '输入全部主题的文件名或主题名（每行一个），会对照当前已安装的主题，列出没找到的。' },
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

  blocks.push({ header: '主题助手', note: `只能从本地文件导入；每批最多 ${BATCH_SIZE} 个：系统选择器每次单选 1 个（多选易闪退），装完自动弹下一个，满 ${BATCH_SIZE} 个问是否继续` })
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

  blocks.push({ header: '查漏', note: '输入全部主题的文件名/主题名对照已安装清单' })
  blocks.push({
    buttons: [
      { title: '对照清单查漏', action: () => { openCheckSheet() }, symbol: 'checklist' },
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
      blocks.push({ header: '没有找到的主题' })
      for (const name of missList) {
        blocks.push({
          title: name,
          value: '未找到',
          symbol: 'xmark.circle.fill',
          color: 'red',
        })
      }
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
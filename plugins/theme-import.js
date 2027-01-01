// ==LiLite==
// @name        主题助手
// @id          theme-import
// @version     4.30
// @versionCode 430
// @description 作用：导出全部或单个已安装主题包并分享，不再提供插件内导入。权限：app 读取已安装主题并导出主题文件；files 读写、分享导出的文件。风险：仅读取并导出主题，不修改/删除主题、不导入、不联网、不读剪贴板、不导出 Cookie、不上传数据。导入请走 App 自带渠道批量导入压缩包。
// @author      诺兰Nolan
// @icon        paintpalette.fill pink
// @permission  app, files
// @changelog   4.30 流式写入 zip，避免大文件一次性写入导致内存不足
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const MAX_INSTALLED_ROWS = 20

let pageRef = null
let busy = false
let cancelRequested = false
let progress = null
let installedCache = []
let rendering = false
let pendingRefresh = false

function errText(e) {
  if (!e) return '未知错误'
  return String(e.message || e || '').slice(0, 200)
}

function safeRun(p) {
  if (p && typeof p.catch === 'function') {
    p.catch(e => {
      busy = false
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

async function removeTmp(path) {
  if (!path) return
  try { await lilite.files.remove(path) } catch (e) {}
}

async function refreshInstalled() {
  try {
    const l = await lilite.app.themes.list()
    if (Array.isArray(l)) installedCache = l
  } catch (e) {}
}

async function exportTheme(t) {
  try {
    if (busy) {
      lilite.toast('正在导出，请稍候')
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


async function readThemeBytes(info) {
  const p = info.path
  let last = 'null'
  for (const mode of ['bytes', 'blob']) {
    try {
      const b = await lilite.files.read(p, mode)
      if (b instanceof ArrayBuffer) return new Uint8Array(b)
      if (b && b.buffer instanceof ArrayBuffer) return new Uint8Array(b.buffer, b.byteOffset || 0, b.byteLength)
      if (b && typeof b.arrayBuffer === 'function') return new Uint8Array(await b.arrayBuffer())
      last = mode + ':' + Object.prototype.toString.call(b)
    } catch (e) { last = mode + '错误:' + errText(e) }
  }
  try {
    if (info.url) {
      const f = await lilite.download(info.url, { to: 'files', name: 'theme_tmp.lilitheme' })
      if (f && f.path) {
        const b = await lilite.files.read(f.path, 'bytes')
        if (b instanceof ArrayBuffer) return new Uint8Array(b)
        if (b && b.buffer instanceof ArrayBuffer) return new Uint8Array(b.buffer, b.byteOffset || 0, b.byteLength)
      }
    }
  } catch (e) { last += ' 下载错误:' + errText(e) }
  throw new Error('读取主题文件失败 ' + p + ' ' + last)
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    t[n] = c >>> 0
  }
  return t
})()

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

// 分块计算 CRC32，并在块间让出事件循环，避免主题较大时同步循环超时
async function crc32(u8) {
  let c = 0xFFFFFFFF
  const CHUNK = 128 * 1024
  for (let start = 0; start < u8.length; start += CHUNK) {
    const end = Math.min(u8.length, start + CHUNK)
    for (let i = start; i < end; i++) {
      c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8)
    }
    if (end < u8.length) await tick()
  }
  return (c ^ 0xFFFFFFFF) >>> 0
}

function safeZipName(name, used) {
  let n = String(name || 'theme').replace(/[\\/:*?"<>|]/g, ch => ({'\\':'＼','/':'／',':':'：','*':'＊','?':'？','"':'＂','<':'＜','>':'＞','|':'｜'}[ch] || '_')).trim() || 'theme'
  let base = n.replace(/\.lilitheme$/i, '')
  let out = base + '.lilitheme'
  let k = 2
  while (used.has(out)) { out = base + '_' + k + '.lilitheme'; k++ }
  used.add(out)
  return out
}

const U16 = v => [v & 255, (v >>> 8) & 255]
const U32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]

function zipTimeDate() {
  const now = new Date()
  return {
    time: ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() / 2) & 31),
    date: (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31),
  }
}

function localHeader(nameBytes, crc, size, time, date) {
  return new Uint8Array([
    ...U32(0x04034b50), ...U16(20), ...U16(0x0800), ...U16(0), ...U16(time), ...U16(date),
    ...U32(crc), ...U32(size), ...U32(size), ...U16(nameBytes.length), ...U16(0),
  ])
}

function centralHeader(nameBytes, crc, size, offset, time, date) {
  return new Uint8Array([
    ...U32(0x02014b50), ...U16(20), ...U16(20), ...U16(0x0800), ...U16(0), ...U16(time), ...U16(date),
    ...U32(crc), ...U32(size), ...U32(size), ...U16(nameBytes.length), ...U16(0),
    ...U16(0), ...U16(0), ...U16(0), ...U32(0), ...U32(offset),
  ])
}

function eocdBlock(count, cdSize, cdOffset) {
  return new Uint8Array([
    ...U32(0x06054b50), ...U16(0), ...U16(0), ...U16(count), ...U16(count),
    ...U32(cdSize), ...U32(cdOffset), ...U16(0),
  ])
}

function joinBytes(a, b) {
  const out = new Uint8Array(a.length + b.length)
  out.set(a, 0)
  out.set(b, a.length)
  return out
}

async function exportAllThemes() {
  try {
    if (busy) {
      lilite.toast('正在导出，请稍候')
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
    cancelRequested = false
    progress = { done: 0, total: list.length, label: '准备导出…' }
    refreshPage()

    const d = new Date()
    const p2 = n => String(n).padStart(2, '0')
    const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}`
    const fileName = `主题合集_${stamp}.zip`
    const enc = new TextEncoder()
    const { time, date } = zipTimeDate()
    const central = []
    const usedNames = new Set()
    let started = false
    let offset = 0
    let fail = 0
    let firstErr = ''

    const writePiece = async (bytes) => {
      if (!started) {
        await lilite.files.write(fileName, bytes)
        started = true
      } else {
        await lilite.files.append(fileName, bytes)
      }
    }

    for (let i = 0; i < list.length; i++) {
      if (cancelRequested) break
      const t = list[i]
      progress = { done: i, total: list.length, label: String(t.name || t.id || '').slice(0, 40) }
      refreshPage()
      let tmp = ''
      try {
        const info = await lilite.app.themes.export(t.id)
        if (!info || !info.path) throw new Error('导出接口未返回文件路径')
        tmp = info.path
        const bytes = await readThemeBytes(info)
        const nameBytes = enc.encode(safeZipName(t.name || t.id, usedNames))
        const crc = await crc32(bytes)
        const header = localHeader(nameBytes, crc, bytes.length, time, date)
        await writePiece(joinBytes(header, nameBytes))
        const CHUNK = 512 * 1024
        for (let pos = 0; pos < bytes.length; pos += CHUNK) {
          const part = bytes.slice(pos, Math.min(bytes.length, pos + CHUNK))
          await writePiece(part)
          if (cancelRequested) break
        }
        if (!cancelRequested) {
          central.push({ nameBytes, crc, size: bytes.length, offset })
          offset += header.length + nameBytes.length + bytes.length
        }
      } catch (e) {
        fail++
        if (!firstErr) firstErr = errText(e)
      } finally {
        if (tmp) await removeTmp(tmp)
      }
    }
    if (cancelRequested) {
      if (started) await removeTmp(fileName)
      finishExport()
      lilite.toast('已取消导出')
      return
    }
    if (!central.length) {
      if (started) await removeTmp(fileName)
      finishExport()
      lilite.toast('导出失败：' + (firstErr || '没有导出任何主题'))
      return
    }
    const cdStart = offset
    let cdSize = 0
    for (const c of central) {
      const h = centralHeader(c.nameBytes, c.crc, c.size, c.offset, time, date)
      await writePiece(h)
      await writePiece(c.nameBytes)
      cdSize += h.length + c.nameBytes.length
    }
    await writePiece(eocdBlock(central.length, cdSize, cdStart))
    progress = { done: list.length, total: list.length, label: '导出完成' }
    finishExport()
    lilite.toast(fail ? `已导出 ${central.length} 个主题（${fail} 个失败）` : `已导出 ${central.length} 个主题`)
    await lilite.files.share(fileName, fileName)
    return
  } catch (e) {
    finishExport()
    try { lilite.toast('批量导出失败：' + errText(e)) } catch (err) {}
  }
  refreshPage()
}

function stopExport() {
  if (!busy) return
  cancelRequested = true
  try { lilite.toast('正在停止…') } catch (e) {}
}

function finishExport() {
  busy = false
  cancelRequested = false
  progress = null
  refreshPage()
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
  const blocks = []

  blocks.push({
    stats: [
      { title: '已安装主题', value: installed.length, symbol: 'paintpalette.fill', color: 'pink' },
      { title: '导出模式', value: '仅导出', symbol: 'square.and.arrow.up.on.square', color: 'blue' },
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
    blocks.push({
      progress: progress.total ? progress.done / progress.total : 0,
      title: `正在导出 ${Math.min(progress.done + 1, progress.total)}/${progress.total}`,
      note: progress.label || '',
    })
  }

  blocks.push({ header: '主题助手', note: '本插件仅支持导出主题。导入请走轻哩 App 自带渠道批量导入压缩包。' })
  if (busy) {
    blocks.push({
      buttons: [
        { title: '停止导出', action: stopExport, destructive: true, symbol: 'stop.circle' },
      ],
    })
  } else {
    blocks.push({
      buttons: [
        { title: '导出全部', action: () => { safeRun(exportAllThemes()) }, primary: true, symbol: 'square.and.arrow.up.on.square' },
      ],
    })
  }

  blocks.push({
    header: '已安装主题',
    note: installed.length > MAX_INSTALLED_ROWS
      ? `共 ${installed.length} 个；点一下导出该主题包`
      : '点一下导出该主题包',
  })
  if (!installed.length) {
    blocks.push({ empty: '还没有安装主题', symbol: 'paintpalette' })
  } else {
    for (const t of installed) {
      blocks.push({
        title: t.name || t.id,
        subtitle: t.id + (t.accent ? ' · ' + t.accent : ''),
        value: t.current ? '使用中' : '',
        symbol: t.current ? 'checkmark.circle.fill' : 'paintpalette.fill',
        color: t.accent || 'gray',
        action: () => { safeRun(exportTheme(t)) },
        menu: [
          { title: '导出主题包', action: () => { safeRun(exportTheme(t)) }, symbol: 'square.and.arrow.up' },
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

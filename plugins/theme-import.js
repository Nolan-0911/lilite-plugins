// ==LiLite==
// @name        主题助手
// @id          theme-import
// @version     4.25
// @versionCode 425
// @description 作用：导出全部或单个已安装主题包并分享，不再提供插件内导入。权限：app 读取已安装主题并导出主题文件；files 读写、分享导出的文件。风险：仅读取并导出主题，不修改/删除主题、不导入、不联网、不读剪贴板、不导出 Cookie、不上传数据。导入请走 App 自带渠道批量导入压缩包。
// @author      诺兰Nolan
// @icon        paintpalette.fill pink
// @permission  app, files
// @changelog   4.25 仅保留导出，移除导入；提示导入请走 App 自带渠道批量导入压缩包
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
      refreshPage()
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

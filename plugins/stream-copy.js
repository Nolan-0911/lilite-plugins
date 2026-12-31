// ==LiLite==
// @name        取流
// @id          stream-copy
// @version     3.16
// @versionCode 316
// @description 作用：在播放页「更多」增加「取流」，一键复制当前播放的视频流、音频流地址（含 UP 主、标题和 BV 号，支持自定义格式）。权限：player 读取当前播放流并解析视频地址；clipboard 将地址复制到剪贴板。风险：只写入剪贴板，不修改账号、不上传数据；播放地址约两小时失效且可能带账号相关参数，请谨慎分享。
// @author      诺兰Nolan
// @icon        link pink
// @permission  player, clipboard
// @changelog   补充插件作用、权限用途与风险说明
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const s = lilite.settings({
  format: {
    title: '复制格式',
    default: 'lines',
    options: [
      { title: 'UP 主、标题、BV 号 + 两行链接', value: 'lines' },
      { title: '仅两行链接（视频、音频，前带 UP 主名）', value: 'links' },
      { title: 'JSON（含 UP 主、标题、BV 号）', value: 'json' },
    ],
  },
})

const QN_NAME = {
  127: '8K', 126: '杜比视界', 125: 'HDR', 120: '4K', 116: '1080P60',
  112: '1080P+', 100: '智能修复', 80: '1080P', 74: '720P60',
  64: '720P', 32: '480P', 16: '360P',
}

// ---------- 直接读播放器正在用的视频/音频地址 ----------

// lilite.player.source()：正在播放的画面和声音地址，和 App 原生「播放地址」面板一致
async function getLiveSource() {
  try {
    if (typeof lilite.player.source === 'function') {
      const src = await lilite.player.source()
      if (src && (src.video || src.audio || (src.files && src.files.length))) return src
    }
  } catch (e) {}
  return null
}

function sourceUrls(src) {
  if (!src) return { vurl: '', aurl: '' }
  const vurl = (src.video && src.video.url) || (src.files && src.files[0]) || ''
  const aurl = (src.audio && src.audio.url) || ''
  return { vurl: String(vurl || ''), aurl: String(aurl || '') }
}

// ---------- 拼复制文本（带标题和 BV 号） ----------

function buildCopyText(vurl, aurl, title, bvid, up) {
  const fmt = s.format === 'labels' ? 'lines' : s.format
  const upName = up || ''
  if (fmt === 'json') {
    return JSON.stringify({ up: upName, title: title || '', bvid: bvid || '', video: vurl, audio: aurl })
  }
  if (fmt === 'links') {
    const parts = []
    if (upName) parts.push('UP主：' + upName)
    if (vurl) parts.push(vurl)
    if (aurl) parts.push(aurl)
    return parts.join('\n')
  }
  const lines = []
  if (upName) lines.push('UP主：' + upName)
  if (title) lines.push('标题：' + title)
  if (bvid) lines.push('BV号：' + bvid)
  if (vurl) lines.push('视频：' + vurl)
  if (aurl) lines.push('音频：' + aurl)
  return lines.join('\n')
}

// ---------- 小提示：等「更多」面板收起来再弹 toast，否则会被一起吞掉 ----------

let noticeMsg = ''
let noticeTimer = null
let noticeSince = 0

function scheduleFlush(ms) {
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(flushNotice, ms)
}

function showNotice(msg) {
  noticeMsg = msg
  noticeSince = Date.now()
  scheduleFlush(650)
}

async function flushNotice() {
  noticeTimer = null
  if (!noticeMsg) return
  const elapsed = Date.now() - noticeSince
  if (elapsed < 600) { scheduleFlush(600 - elapsed); return }
  let page = null
  try {
    if (lilite.app && typeof lilite.app.page === 'function') page = await lilite.app.page()
  } catch (e) {}
  if (page && page.sheet && elapsed < 3000) {
    scheduleFlush(250)
    return
  }
  const msg = noticeMsg
  noticeMsg = ''
  try { lilite.toast(msg) } catch (e) {}
}

try {
  if (lilite.app && typeof lilite.app.on === 'function') {
    lilite.app.on('page', info => {
      if (noticeMsg && info && !info.sheet) flushNotice()
    })
  }
} catch (e) {}

// ---------- 清晰度简称（4K / 1080P …） ----------

function qnLabel(qn) {
  return QN_NAME[Number(qn)] || ''
}

function liveQualityLabel(live) {
  if (!live) return ''
  let q = qnLabel(live.quality)
  if (!q && live.video) q = qnLabel(live.video.id)
  if (!q && live.qualityName) q = String(live.qualityName)
  if (!q && live.video && live.video.name) q = String(live.video.name)
  return q
}

// 播放器当前流是否属于这个视频（避免在菜单里点了别的视频却拿到正在播的那条流）
function liveBelongsTo(live, video) {
  if (!live) return false
  if (!video) return true
  const lb = live.bvid || ''
  const vb = video.bvid || ''
  if (lb && vb && lb !== vb) return false
  const lc = Number(live.cid) || 0
  const vc = Number(video.cid) || 0
  if (lc && vc && lc !== vc) return false
  return true
}

// 不在播放页时（首页长按等）：用 App 自己的解析取流，取返回里码率最高的视频和音频
async function getResolved(video) {
  try {
    if (!video || typeof lilite.player.resolve !== 'function') return null
    const src = await lilite.player.resolve(video.bvid || video, { quality: 127 })
    if (!src) return null
    const vlist = ((src.videos && src.videos.length) ? src.videos : (src.video ? [src.video] : []))
      .filter(t => t && t.url)
      .sort((a, b) => (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0))
    const alist = ((src.audios && src.audios.length) ? src.audios : (src.audio ? [src.audio] : []))
      .filter(t => t && t.url)
      .sort((a, b) => (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0))
    const v = vlist[0] || null
    const a = alist[0] || null
    const f = (!v && src.files && src.files.length) ? src.files[0] : ''
    if (!v && !a && !f) return null
    return {
      vurl: v ? v.url : f,
      aurl: a ? a.url : '',
      v, a,
      qualityName: src.qualityName || '',
    }
  } catch (e) { return null }
}

// ---------- 一键复制 ----------

async function quickCopy(video) {
  try {
    const title = (video && video.title) || ''
    const up = (video && video.owner && video.owner.name) || ''
    const live = await getLiveSource()
    const liveUrls = sourceUrls(live)

    // 只复制播放器正在播的地址：与 App「播放地址」面板完全一致
    if ((liveUrls.vurl || liveUrls.aurl) && liveBelongsTo(live, video)) {
      const bvid = (video && video.bvid) || (live && live.bvid) || ''
      lilite.copy(buildCopyText(liveUrls.vurl, liveUrls.aurl, title, bvid, up))
      const q = liveQualityLabel(live)
      showNotice(`已复制${q ? ' ' + q : ''}${liveUrls.aurl ? ' 音视频' : ' 视频'}地址`)
      return
    }

    // 2. 不在播放页（首页长按等）：用 App 的解析取流
    const resolved = await getResolved(video)
    if (resolved) {
      const bvid = (video && video.bvid) || ''
      lilite.copy(buildCopyText(resolved.vurl, resolved.aurl, title, bvid, up))
      const q = qnLabel(resolved.v && resolved.v.id) || resolved.qualityName || (resolved.v && resolved.v.name) || ''
      showNotice(`已复制${q ? ' ' + q : ''}${resolved.aurl ? ' 音视频' : ' 视频'}地址`)
      return
    }

    showNotice('没拿到播放地址')
  } catch (e) {
    showNotice('获取失败：' + (e && e.message ? e.message : e))
  }
}

// 入口：只在播放器「更多」的插件按钮组里
lilite.player.button('取流', video => quickCopy(video), { symbol: 'link' })

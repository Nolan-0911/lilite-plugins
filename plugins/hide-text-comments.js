// ==LiLite==
// @name        只看图评
// @id          hide-text-comments
// @version     1.19
// @versionCode 119
// @description 作用：播放页「更多」一键开关，评论区只显示带图评论；视频评论区与动态详情页顶部固定显示只看图评入口和开启/关闭状态提示。权限：comments 隐藏纯文字评论；player 注册播放页开关按钮；ui 在评论区顶部插入提示条。风险：仅影响本机评论显示，不删除、不发评论、不联网、不上传数据；为避开 App 原生“隐藏/显示”提示导致开关失效，每批评论会保留一条非置顶纯文字评论作为兜底。
// @author      诺兰Nolan
// @icon        text.bubble pink
// @permission  comments, player, ui
// @changelog   1.16 动态详情页也显示只看图评入口
// @changelog   1.17 在评论接口返回前过滤纯文字评论，修复点击原生“显示”后开关失效
// @changelog   1.18 移除 comments.map 隐藏，避免触发原生“隐藏/显示”提示
// @changelog   1.19 恢复 comments.map 过滤；每批保留一条非置顶纯文字评论，避免 App 弹出原生隐藏提示后开关失效
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const s = lilite.settings({
  on: { title: '只看图评', default: false, description: '打开后评论区只显示带图片的评论（每批会保留一条非置顶纯文字评论，避免触发 App 原生隐藏提示）' },
})

const hasPics = c => {
  const pics = c && c.pictures
  // 旧版 App 没有 pictures 字段，直接放行，避免把整个评论区清空
  if (!Array.isArray(pics)) return true
  return pics.length > 0
}

let commentMap = null
let playerBtn = null
let commentBars = []

// 记录当前这一批评论里保留的“锚点”评论，防止把整批评论全部隐藏后
// App 弹出原生“评论被插件隐藏 显示”；一旦点了“显示”，插件滤镜会被强制放行且刷新也失效。
let anchorOid = ''
let anchorAt = 0
let anchorRpid = 0

function isAnchor(c) {
  const now = Date.now()
  const oid = String(c.oid || '')
  if (oid !== anchorOid || now - anchorAt > 800) {
    anchorOid = oid
    anchorAt = now
    anchorRpid = 0
  } else {
    anchorAt = now
  }
  if (!anchorRpid) {
    anchorRpid = c.rpid
    return true
  }
  return anchorRpid === c.rpid
}

function applyCommentFilter() {
  if (s.on) {
    if (!commentMap) {
      anchorOid = ''
      anchorAt = 0
      anchorRpid = 0
      commentMap = lilite.comments.map(c => {
        if (!s.on) return
        if (hasPics(c)) return
        // 置顶纯文字评论仍隐藏（保留置顶会触发长按菜单重复）；每批留一条普通纯文字评论兜底
        if (!c.isReply && !c.pinned && isAnchor(c)) return
        return false
      })
    }
  } else if (commentMap) {
    commentMap.remove()
    commentMap = null
    anchorOid = ''
    anchorAt = 0
    anchorRpid = 0
  }
}

function refreshUI() {
  if (playerBtn && typeof playerBtn.update === 'function') playerBtn.update({ active: s.on })
  for (const bar of commentBars) {
    if (bar && typeof bar.refresh === 'function') bar.refresh()
  }
}

function setFilter(on, toastText) {
  s.on = !!on
  applyCommentFilter()
  refreshUI()
  if (toastText) {
    try { lilite.toast(toastText) } catch (e) {}
  }
}

// 等「更多」面板收起来再弹提示，否则会被吞掉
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

// 播放页「更多」面板的「工具」格里的开关
playerBtn = lilite.player.button('只看图评', () => {
  setFilter(!s.on)
  showNotice(s.on ? '已开启只看图评，评论区只显示带图评论' : '已关闭只看图评')
}, { symbol: 'eye.slash', active: s.on })

// 固定入口：开启时提示可恢复全部评论，未开启时也可一键开启
function renderCommentBar() {
  if (s.on) {
    return [{
      title: '只看图评',
      subtitle: '已开启，仅显示带图评论（刷新后生效）',
      value: '关闭',
      symbol: 'text.bubble.fill',
      color: 'pink',
      action: () => {
        setFilter(false, '已关闭只看图评')
      },
    }]
  }
  return [{
    title: '只看图评',
    subtitle: '未开启，显示全部评论（刷新后生效）',
    value: '开启',
    symbol: 'text.bubble',
    color: 'pink',
    action: () => {
      setFilter(true, '已开启只看图评，评论区只显示带图评论')
    },
  }]
}

// 视频评论区顶部 + 动态详情页顶部（API 暂无动态评论区顶部槽位）
commentBars = [
  lilite.ui.insert('video.comments.top', renderCommentBar),
  lilite.ui.insert('dynamic.top', renderCommentBar),
]

// 启动时按已保存的开关状态应用筛选
applyCommentFilter()

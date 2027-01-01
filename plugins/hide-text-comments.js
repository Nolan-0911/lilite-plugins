// ==LiLite==
// @name        只看图评
// @id          hide-text-comments
// @version     1.17
// @versionCode 117
// @description 作用：播放页「更多」一键开关，评论区只显示带图评论；视频评论区与动态详情页顶部固定显示只看图评入口和开启/关闭状态提示。权限：rewrite 在评论接口返回时先过滤掉纯文字评论，避免触发原生“隐藏/显示”后滤镜失效；comments 兜底隐藏纯文字评论；player 注册播放页开关按钮；ui 在评论区顶部插入提示条。风险：仅影响本机评论显示，不删除、不发评论、不联网、不上传数据。
// @author      诺兰Nolan
// @icon        text.bubble pink
// @permission  comments, player, ui, rewrite
// @changelog   1.16 动态详情页也显示只看图评入口
// @changelog   1.17 在评论接口返回前过滤纯文字评论，修复点击原生“显示”后开关失效
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const s = lilite.settings({
  on: { title: '只看图评', default: false, description: '打开后评论区只显示带图片的评论（置顶的纯文字评论也一并隐藏）' },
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

const hasRawPics = reply => {
  const content = reply && reply.content
  const pics = content && content.pictures
  return Array.isArray(pics) && pics.length > 0
}

const pruneRawReplies = list => {
  if (!Array.isArray(list)) return list
  return list.filter(reply => {
    if (!reply) return false
    if (Array.isArray(reply.replies)) reply.replies = pruneRawReplies(reply.replies)
    return hasRawPics(reply)
  })
}

// 在评论数据进入 App 前就过滤纯文字评论，避免 App 因“全部评论被插件隐藏”弹出原生“显示”
// 按钮；点过该按钮后 App 会强制显示被隐藏的评论，导致插件开关和刷新都失效。
lilite.api.response(
  /^\/x\/v2\/reply(?:\/(?:main|reply|wbi\/main|wbi\/reply))?$/,
  json => {
    if (!s.on || !json || !json.data || typeof json.data !== 'object') return
    const data = json.data
    if (Array.isArray(data.replies)) data.replies = pruneRawReplies(data.replies)
    if (Array.isArray(data.top_replies)) data.top_replies = pruneRawReplies(data.top_replies)
    if (data.top && data.top.upper) {
      if (Array.isArray(data.top.upper.replies)) {
        data.top.upper.replies = pruneRawReplies(data.top.upper.replies)
      }
      if (!hasRawPics(data.top.upper)) delete data.top.upper
    }
    if (data.root) {
      if (Array.isArray(data.root.replies)) data.root.replies = pruneRawReplies(data.root.replies)
      if (!hasRawPics(data.root)) data.root = null
    }
  },
)

function applyCommentFilter() {
  if (s.on) {
    if (!commentMap) {
      commentMap = lilite.comments.map(c => {
        if (!s.on) return
        if (!hasPics(c)) return false
      })
    }
  } else if (commentMap) {
    commentMap.remove()
    commentMap = null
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

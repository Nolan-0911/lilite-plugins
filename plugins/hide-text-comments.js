// ==LiLite==
// @name        只看图评
// @id          hide-text-comments
// @version     1.12
// @versionCode 112
// @description 作用：播放页「更多」一键开关，评论区只显示带图评论，并在评论区顶部固定显示隐藏提示和「显示」按钮；隐藏全部纯文字评论（含置顶）。权限：comments 隐藏纯文字评论；player 注册播放页开关按钮；ui 在评论区顶部插入固定提示条。风险：仅影响本机显示，不删除、不发评论、不联网、不上传数据。
// @author      诺兰Nolan
// @icon        text.bubble pink
// @permission  comments, player, ui
// @changelog   1.12 评论区固定显示隐藏提示和显示按钮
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
let commentBar = null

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
  if (commentBar && typeof commentBar.refresh === 'function') commentBar.refresh()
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

// 评论区顶部固定提示：即使还有图评也一直显示，方便随时恢复全部评论
commentBar = lilite.ui.insert('video.comments.top', () => {
  if (!s.on) return []
  return [{
    title: '评论被插件「只看图评」隐藏',
    subtitle: '仅显示带图评论',
    value: '显示',
    symbol: 'text.bubble.fill',
    color: 'pink',
    action: () => {
      setFilter(false, '已显示全部评论')
    },
  }]
})

// 启动时按已保存的开关状态应用筛选
applyCommentFilter()

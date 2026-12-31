// ==LiLite==
// @name        只看图评
// @id          hide-text-comments
// @version     1.10
// @versionCode 110
// @description 作用：播放页「更多」一键开关，开启后评论区只显示带图评论，隐藏全部纯文字评论（含置顶）。权限：comments 读取评论是否带图并隐藏纯文字评论；player 在播放页「更多」注册开关按钮。风险：仅影响本机显示，不删除评论、不发评论、不联网、不上传任何数据。
// @author      诺兰Nolan
// @icon        text.bubble pink
// @permission  comments, player
// @changelog   补充插件作用、权限用途与风险说明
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
lilite.player.button('只看图评', () => {
  s.on = !s.on
  showNotice(s.on ? '已开启只看图评，评论区只显示带图评论' : '已关闭只看图评')
}, { symbol: 'eye.slash' })

// 用 map 返回 false 隐藏，绕开 comments.filter 在部分版本里隐藏纯文字评论后遗留长按菜单的问题
lilite.comments.map(c => {
  if (!s.on) return
  if (!hasPics(c)) return false
})

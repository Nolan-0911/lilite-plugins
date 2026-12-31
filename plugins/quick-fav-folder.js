// ==LiLite==
// @name        快捷收藏
// @id          quick-fav-folder
// @version     1.32
// @versionCode 6
// @description 作用：长按原生收藏按钮更换快速收藏夹；点按收藏用所选收藏夹快速收藏，未选择时走原生，已收藏时交给原生处理。权限：actions 接管收藏与长按；biliRead/biliWrite 读取收藏夹并添加收藏。风险：会接管收藏按钮并修改收藏关系，不联网、不上传数据。
// @author      诺兰Nolan
// @icon        star.fill pink
// @permission  actions, biliRead, biliWrite
// @changelog   1.32 原生设置键未开放，改为点按收藏到所选收藏夹
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const KEY_ID = 'quickFavFolderId'
const KEY_TITLE = 'quickFavFolderTitle'

let busy = false
let pageRef = null

function errText(e) {
  if (!e) return '未知错误'
  return String(e.message || e || '').slice(0, 200)
}

function getTarget() {
  let id = ''
  let title = ''
  try {
    id = String(localStorage.getItem(KEY_ID) || '')
    title = String(localStorage.getItem(KEY_TITLE) || '')
  } catch (e) {}
  return id ? { id: id, title: title || ('收藏夹 ' + id) } : null
}

function saveTarget(folder) {
  try {
    if (!folder || !folder.id) {
      localStorage.removeItem(KEY_ID)
      localStorage.removeItem(KEY_TITLE)
      return
    }
    localStorage.setItem(KEY_ID, String(folder.id))
    localStorage.setItem(KEY_TITLE, String(folder.title || ''))
  } catch (e) {}
}

function refreshPage() {
  try {
    if (pageRef && typeof pageRef.refresh === 'function') pageRef.refresh()
  } catch (e) {}
}

async function getFolders(video) {
  let me = null
  try { me = await lilite.bili.user() } catch (e) {}
  if (!me || !me.mid) throw new Error('未登录或拿不到账号信息')
  const params = { up_mid: me.mid, type: 2 }
  if (video && video.aid) params.rid = video.aid
  const res = await lilite.bili.get('/x/v3/fav/folder/created/list-all', params)
  const list = (res && res.data && res.data.list) || []
  return Array.isArray(list) ? list : []
}

async function addToFolder(video, folder) {
  if (!video || !video.aid) throw new Error('没有拿到视频信息')
  const folders = await getFolders(video)
  if (folders.some(f => Number(f.fav_state) === 1)) {
    return { handled: false }
  }
  const f = folders.find(x => String(x.id) === String(folder.id))
  if (!f) {
    const err = new Error('收藏夹不存在或已删除')
    err.folderMissing = true
    throw err
  }
  await lilite.bili.post('/x/v3/fav/resource/batch-deal', {
    resources: video.aid + ':2',
    add_media_ids: String(f.id),
  })
  return { handled: true, title: f.title || folder.title }
}

async function openFolderPicker() {
  let folders = []
  try {
    folders = await getFolders(null)
  } catch (e) {
    try { lilite.toast('读取收藏夹失败：' + errText(e)) } catch (x) {}
    return
  }
  if (!folders.length) {
    try { lilite.toast('没有找到收藏夹') } catch (e) {}
    return
  }
  const target = getTarget()
  await lilite.sheet('选择快速收藏夹', () => {
    const blocks = [{
      note: '选好后，点按收藏会直接收藏到该收藏夹；未选择时完全使用原生收藏。',
    }]
    for (const f of folders) {
      const isCur = target && String(target.id) === String(f.id)
      blocks.push({
        title: f.title || ('收藏夹 ' + f.id),
        subtitle: (Number(f.media_count) || 0) + ' 个视频',
        value: isCur ? '当前' : '',
        symbol: isCur ? 'star.fill' : 'star',
        color: 'pink',
        action: async () => {
          saveTarget({ id: f.id, title: f.title || ('收藏夹 ' + f.id) })
          try { await lilite.app.back() } catch (e) {}
          try { lilite.toast('快速收藏夹已设为「' + (f.title || f.id) + '」') } catch (e) {}
          refreshPage()
        },
      })
    }
    if (target) {
      blocks.push({
        button: '恢复使用原生收藏',
        action: async () => {
          saveTarget(null)
          try { await lilite.app.back() } catch (e) {}
          try { lilite.toast('已恢复使用原生收藏') } catch (e) {}
          refreshPage()
        },
      })
    }
    blocks.push({ button: '取消', action: () => {} })
    return blocks
  })
}

lilite.actions.on('favorite', async video => {
  const target = getTarget()
  if (!target) return
  if (busy) {
    try { lilite.toast('正在处理收藏，请稍候') } catch (e) {}
    return true
  }
  busy = true
  try {
    const r = await addToFolder(video, target)
    if (!r.handled) return
    lilite.toast('已收藏到' + r.title)
    return true
  } catch (e) {
    if (e && e.folderMissing) {
      saveTarget(null)
      try { lilite.toast('快捷收藏夹已不存在，请重新选择') } catch (x) {}
      busy = false
      await openFolderPicker()
      return true
    }
    try { lilite.toast('收藏失败：' + errText(e)) } catch (x) {}
    return true
  } finally {
    busy = false
  }
})

lilite.actions.on('favoriteHold', async video => {
  if (busy) {
    try { lilite.toast('正在处理，请稍候') } catch (e) {}
    return true
  }
  try {
    await openFolderPicker()
  } catch (e) {
    try { lilite.toast('打开收藏夹失败：' + errText(e)) } catch (x) {}
  }
  return true
})

lilite.menu.favorite('更换快速收藏夹', () => openFolderPicker(), { symbol: 'star.fill' })

pageRef = lilite.page('快捷收藏', async () => {
  const target = getTarget()
  let folders = []
  let foldersError = ''
  try {
    folders = await getFolders(null)
  } catch (e) {
    foldersError = errText(e)
  }

  const blocks = []
  blocks.push({
    title: target ? target.title : '使用原生收藏',
    subtitle: target ? '当前快速收藏夹' : '未设置快捷收藏夹',
    symbol: target ? 'star.fill' : 'star',
    color: 'pink',
  })
  blocks.push({
    header: '快捷收藏',
    note: target
      ? '点按收藏会直接收藏到「' + target.title + '」；已收藏的视频仍交给原生处理。长按收藏按钮可更换。'
      : '还没有设置，点按收藏保持原生行为；长按收藏按钮可选择快速收藏夹。',
  })
  blocks.push({
    buttons: [
      { title: '更换收藏夹', action: () => openFolderPicker(), primary: true, symbol: 'star' },
    ],
  })
  if (target) {
    blocks.push({
      buttons: [
        { title: '恢复使用原生收藏', action: () => { saveTarget(null); lilite.toast('已恢复使用原生收藏'); refreshPage() }, symbol: 'arrow.uturn.backward' },
      ],
    })
  }

  blocks.push({ header: '我的收藏夹', note: foldersError ? '读取失败：' + foldersError : '点一下设为快速收藏夹' })
  if (!folders.length) {
    if (!foldersError) blocks.push({ empty: '没有找到收藏夹', symbol: 'star' })
    return blocks
  }
  for (const f of folders) {
    const isCur = target && String(target.id) === String(f.id)
    blocks.push({
      title: f.title || ('收藏夹 ' + f.id),
      subtitle: (Number(f.media_count) || 0) + ' 个视频',
      value: isCur ? '当前' : '',
      symbol: isCur ? 'star.fill' : 'star',
      color: 'pink',
      action: () => {
        saveTarget({ id: f.id, title: f.title || ('收藏夹 ' + f.id) })
        try { lilite.toast('快速收藏夹已设为「' + (f.title || f.id) + '」') } catch (e) {}
        refreshPage()
      },
    })
  }
  return blocks
}, { entry: ['settings', 'mine'], symbol: 'star.fill', color: 'pink' })

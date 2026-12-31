// ==LiLite==
// @name        快速收藏夹
// @id          quick-fav-folder
// @version     1.1
// @versionCode 2
// @description 作用：点收藏时直接把视频收藏到设定的收藏夹，再点取消；长按收藏按钮可直接更换快捷收藏夹。权限：actions 接管收藏按钮和长按收藏；biliRead 读取账号与收藏夹列表；biliWrite 添加或移除收藏。风险：会接管原生收藏按钮，只按你的选择操作该收藏夹；不导出 Cookie、不上传数据。
// @author      诺兰Nolan
// @icon        star.fill yellow
// @permission  actions, biliRead, biliWrite
// @changelog   1.1 长按原生收藏按钮可直接更换快捷收藏夹
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const KEY_ID = 'quickFavFolderId'
const KEY_TITLE = 'quickFavFolderTitle'

let favBusy = false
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
    localStorage.setItem(KEY_ID, String(folder.id))
    localStorage.setItem(KEY_TITLE, String(folder.title || ''))
  } catch (e) {}
}

function clearTarget() {
  try {
    localStorage.removeItem(KEY_ID)
    localStorage.removeItem(KEY_TITLE)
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
  const f = folders.find(x => String(x.id) === String(folder.id))
  if (!f) throw new Error('收藏夹不存在或已删除')
  if (f.fav_state) return { added: false, title: f.title || folder.title }
  await lilite.bili.post('/x/v3/fav/resource/deal', {
    rid: video.aid,
    type: 2,
    add_media_ids: f.id,
  })
  return { added: true, title: f.title || folder.title }
}

async function toggleFolder(video, folder) {
  if (!video || !video.aid) throw new Error('没有拿到视频信息')
  const folders = await getFolders(video)
  const f = folders.find(x => String(x.id) === String(folder.id))
  if (!f) {
    const err = new Error('收藏夹不存在或已删除')
    err.folderMissing = true
    throw err
  }
  const wasFav = !!f.fav_state
  const data = { rid: video.aid, type: 2 }
  if (wasFav) data.del_media_ids = f.id
  else data.add_media_ids = f.id
  await lilite.bili.post('/x/v3/fav/resource/deal', data)
  return { added: !wasFav, title: f.title || folder.title }
}

async function openFolderPicker(opts) {
  opts = opts || {}
  let folders = []
  try {
    folders = await getFolders(opts.video || null)
  } catch (e) {
    try { lilite.toast('读取收藏夹失败：' + errText(e)) } catch (x) {}
    return
  }
  if (!folders.length) {
    try { lilite.toast('没有找到收藏夹') } catch (e) {}
    return
  }
  const target = getTarget()
  await lilite.sheet('选择快捷收藏夹', () => {
    const blocks = [{
      note: opts.video
        ? '选好后会设为快捷收藏夹，并立即把当前视频收藏进去；之后点收藏按钮直接使用这个收藏夹。'
        : '长按收藏按钮可直接更换；平时点收藏会直接使用这个收藏夹，再次点收藏会取消该收藏夹里的收藏。',
    }]
    for (const f of folders) {
      const isCur = target && String(target.id) === String(f.id)
      blocks.push({
        title: f.title || ('收藏夹 ' + f.id),
        subtitle: (Number(f.media_count) || 0) + ' 个视频',
        value: isCur ? '当前' : (f.fav_state ? '已收藏' : ''),
        symbol: isCur ? 'star.fill' : 'star',
        color: 'yellow',
        action: async () => {
          if (favBusy) return
          favBusy = true
          try {
            saveTarget({ id: f.id, title: f.title || ('收藏夹 ' + f.id) })
            try { await lilite.app.back() } catch (e) {}
            if (opts.video) {
              const r = await addToFolder(opts.video, f)
              if (r.added) lilite.toast('已收藏到「' + r.title + '」')
              else lilite.toast('已在「' + r.title + '」中')
            } else {
              lilite.toast('快捷收藏夹已设为「' + (f.title || f.id) + '」')
            }
            refreshPage()
          } catch (e) {
            try { lilite.toast('操作失败：' + errText(e)) } catch (x) {}
          } finally {
            favBusy = false
          }
        },
      })
    }
    blocks.push({ button: '取消', action: () => {} })
    return blocks
  })
}

function refreshPage() {
  try {
    if (pageRef && typeof pageRef.refresh === 'function') pageRef.refresh()
  } catch (e) {}
}

lilite.actions.on('favorite', async video => {
  if (favBusy) {
    try { lilite.toast('正在处理收藏，请稍候') } catch (e) {}
    return true
  }
  try {
    if (!video || !video.aid) {
      try { lilite.toast('没有拿到视频信息') } catch (e) {}
      return true
    }
    const target = getTarget()
    if (!target) {
      await openFolderPicker({ video: video })
      return true
    }
    favBusy = true
    try {
      const r = await toggleFolder(video, target)
      lilite.toast(r.added ? '已收藏到「' + r.title + '」' : '已从「' + r.title + '」取消收藏')
    } catch (e) {
      if (e && e.folderMissing) {
        clearTarget()
        try { lilite.toast('快捷收藏夹已不存在，请重新选择') } catch (x) {}
        favBusy = false
        await openFolderPicker({ video: video })
        return true
      }
      try { lilite.toast('收藏失败：' + errText(e)) } catch (x) {}
    } finally {
      favBusy = false
    }
  } catch (e) {
    favBusy = false
    try { lilite.toast('收藏失败：' + errText(e)) } catch (x) {}
  }
  return true
})

lilite.actions.on('favoriteHold', async video => {
  if (favBusy) {
    try { lilite.toast('正在处理收藏，请稍候') } catch (e) {}
    return true
  }
  try {
    await openFolderPicker({})
  } catch (e) {
    try { lilite.toast('打开收藏夹失败：' + errText(e)) } catch (x) {}
  }
  return true
})

lilite.menu.favorite('更换快速收藏夹', () => openFolderPicker({}), { symbol: 'star.fill' })

lilite.page('快速收藏夹', async () => {
  const target = getTarget()
  const blocks = []

  blocks.push({
    title: target ? target.title : '未设置',
    subtitle: '当前快捷收藏夹' + (target ? ' · ID ' + target.id : ''),
    symbol: target ? 'star.fill' : 'star',
    color: 'yellow',
  })
  blocks.push({
    header: '快速收藏夹',
    note: target
      ? '点视频页收藏按钮会直接收藏到「' + target.title + '」；长按收藏按钮可更换收藏夹。'
      : '还没有设置。点视频页收藏按钮时会先让你选择收藏夹，也可以长按收藏按钮直接更换。',
  })
  blocks.push({
    buttons: [
      { title: '更换收藏夹', action: () => openFolderPicker({}), primary: true, symbol: 'star' },
    ],
  })
  if (target) {
    blocks.push({
      buttons: [
        { title: '清除快捷收藏夹', action: () => { clearTarget(); lilite.toast('已清除'); refreshPage() }, destructive: true, symbol: 'trash' },
      ],
    })
  }

  let folders = []
  try {
    folders = await getFolders(null)
  } catch (e) {
    blocks.push({ header: '我的收藏夹', note: '读取失败：' + errText(e) })
    return blocks
  }
  blocks.push({ header: '我的收藏夹', note: '点一下设为快捷收藏夹' })
  if (!folders.length) {
    blocks.push({ empty: '没有找到收藏夹', symbol: 'star' })
    return blocks
  }
  for (const f of folders) {
    const isCur = target && String(target.id) === String(f.id)
    blocks.push({
      title: f.title || ('收藏夹 ' + f.id),
      subtitle: (Number(f.media_count) || 0) + ' 个视频',
      value: isCur ? '当前' : '',
      symbol: isCur ? 'star.fill' : 'star',
      color: 'yellow',
      action: () => {
        saveTarget({ id: f.id, title: f.title || ('收藏夹 ' + f.id) })
        try { lilite.toast('快捷收藏夹已设为「' + (f.title || f.id) + '」') } catch (e) {}
        refreshPage()
      },
    })
  }
  return blocks
}, { entry: ['settings', 'mine'], symbol: 'star.fill', color: 'yellow' })

// ==LiLite==
// @name        快捷收藏
// @id          quick-fav-folder
// @version     1.31
// @versionCode 5
// @description 作用：长按原生收藏按钮更换快速收藏夹，点按保持原生快速收藏。权限：actions 接管收藏长按；app 修改快速收藏夹设置；biliRead 读取收藏夹列表。风险：会接管长按收藏并修改 App 的快速收藏夹设置，不联网、不上传数据。
// @author      诺兰Nolan
// @icon        star.fill pink
// @permission  actions, app, biliRead
// @changelog   1.31 修复快速收藏夹设置项查找
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const KEY_ID = 'quickFavFolderId'
const KEY_TITLE = 'quickFavFolderTitle'
const NATIVE_KEY = 'detail.quickFolder'

let busy = false
let pageRef = null
let lastSettingDebug = ''

function errText(e) {
  if (!e) return '未知错误'
  return String(e.message || e || '').slice(0, 200)
}

function getLocalTarget() {
  let id = ''
  let title = ''
  try {
    id = String(localStorage.getItem(KEY_ID) || '')
    title = String(localStorage.getItem(KEY_TITLE) || '')
  } catch (e) {}
  return id ? { id: id, title: title || ('收藏夹 ' + id) } : null
}

function saveLocalTarget(folder) {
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

async function getFolders() {
  let me = null
  try { me = await lilite.bili.user() } catch (e) {}
  if (!me || !me.mid) throw new Error('未登录或拿不到账号信息')
  const res = await lilite.bili.get('/x/v3/fav/folder/created/list-all', { up_mid: me.mid, type: 2 })
  const list = (res && res.data && res.data.list) || []
  return Array.isArray(list) ? list : []
}

const GUESS_KEYS = [
  'detail.quickFolder',
  'detail.quickFavFolder',
  'detail.quickFavFolderId',
  'detail.quickFavId',
  'quickFolder',
  'quickFavId',
  'quickFavFolder',
  'quickFavFolderId',
  'controls.quickFolder',
  'controls.quickFavId',
  'controls.quickFavFolder',
  'play.quickFolder',
  'play.quickFavId',
  'play.quickFavFolder',
  'playback.quickFolder',
  'playback.quickFavId',
]

function isQuickFolderSetting(st) {
  if (!st || !st.key) return false
  const key = String(st.key || '')
  const title = String(st.title || '')
  const text = key + ' ' + title + ' ' + (st.group || '') + ' ' + (st.accepts || '')
  if (/quickfav$/i.test(key) && !/folder/i.test(key)) return false
  if (/快速收藏/.test(title) && !/收藏夹/.test(title) && /开关|启用|开启/.test(title)) return false
  return /quick.*folder|folder.*quick|quickfav(id|folder)|quickfolder|quickfavfolder|收藏夹|默认收藏夹/.test(text)
}

async function allAppSettings() {
  const lists = []
  try { lists.push(await lilite.app.settings.list()) } catch (e) {}
  for (const kw of ['收藏夹', '快速收藏', '收藏', 'fav', 'quick', 'folder']) {
    try { lists.push(await lilite.app.settings.list(kw)) } catch (e) {}
  }
  const found = []
  const seen = {}
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const st of list) {
      if (!st || !st.key || seen[st.key]) continue
      seen[st.key] = 1
      found.push(st)
    }
  }
  return found
}

async function readNativeFolderId() {
  try {
    const all = await allAppSettings()
    for (const st of all) {
      if (isQuickFolderSetting(st)) return String(st.value || '')
    }
  } catch (e) {}
  try {
    const st = await lilite.app.settings.get(NATIVE_KEY)
    if (st && st.value !== undefined && st.value !== null) return String(st.value)
  } catch (e) {}
  return null
}

async function writeNativeFolderId(id) {
  const text = String(id || '')
  const keys = []
  const seen = {}
  function add(k) {
    if (!k || seen[k]) return
    seen[k] = 1
    keys.push(k)
  }
  try {
    for (const st of await allAppSettings()) {
      if (isQuickFolderSetting(st)) add(st.key)
    }
  } catch (e) {}
  for (const k of [NATIVE_KEY].concat(GUESS_KEYS)) add(k)
  let lastErr = null
  for (const k of keys) {
    try {
      await lilite.app.settings.set(k, text)
      lastSettingDebug = ''
      return true
    } catch (e) { lastErr = e }
  }
  let related = []
  try {
    for (const st of await allAppSettings()) {
      const text2 = (st.key || '') + ' ' + (st.title || '') + ' ' + (st.group || '')
      if (/收藏|fav|quick|folder/i.test(text2)) {
        related.push((st.key || '') + '=' + (st.value || ''))
      }
    }
  } catch (e) {}
  lastSettingDebug = related.slice(0, 6).join(' | ') || '未找到相关设置项'
  throw lastErr || new Error('当前版本不支持修改快速收藏夹设置')
}

async function setQuickFolder(folder) {
  const id = folder ? String(folder.id || '') : ''
  const title = folder ? String(folder.title || ('收藏夹 ' + id)) : ''
  await writeNativeFolderId(id)
  if (id) saveLocalTarget({ id: id, title: title })
  else saveLocalTarget(null)
}

async function openFolderPicker() {
  let folders = []
  try {
    folders = await getFolders()
  } catch (e) {
    try { lilite.toast('读取收藏夹失败：' + errText(e)) } catch (x) {}
    return
  }
  if (!folders.length) {
    try { lilite.toast('没有找到收藏夹') } catch (e) {}
    return
  }
  let curId = await readNativeFolderId()
  if (curId === null) {
    const local = getLocalTarget()
    curId = local ? local.id : ''
  }
  await lilite.sheet('选择快速收藏夹', () => {
    const blocks = [{
      note: '选好后会修改原生快速收藏的默认收藏夹；点按收藏保持原生行为，长按收藏按钮可再次更换。',
    }]
    for (const f of folders) {
      const isCur = String(curId) === String(f.id)
      blocks.push({
        title: f.title || ('收藏夹 ' + f.id),
        subtitle: (Number(f.media_count) || 0) + ' 个视频',
        value: isCur ? '当前' : '',
        symbol: isCur ? 'star.fill' : 'star',
        color: 'pink',
        action: async () => {
          if (busy) return
          busy = true
          try {
            await setQuickFolder(f)
            try { await lilite.app.back() } catch (e) {}
            lilite.toast('快速收藏夹已设为「' + (f.title || f.id) + '」')
            refreshPage()
          } catch (e) {
            try { lilite.toast('设置失败：' + errText(e)) } catch (x) {}
          } finally {
            busy = false
          }
        },
      })
    }
    blocks.push({
      button: '使用首个收藏夹',
      action: async () => {
        if (busy) return
        busy = true
        try {
          await setQuickFolder(null)
          try { await lilite.app.back() } catch (e) {}
          lilite.toast('已恢复使用首个收藏夹')
          refreshPage()
        } catch (e) {
          try { lilite.toast('设置失败：' + errText(e)) } catch (x) {}
        } finally {
          busy = false
        }
      },
    })
    blocks.push({ button: '取消', action: () => {} })
    return blocks
  })
}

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
  let folders = []
  let foldersError = ''
  try {
    folders = await getFolders()
  } catch (e) {
    foldersError = errText(e)
  }
  let curId = await readNativeFolderId()
  const local = getLocalTarget()
  if (curId === null) curId = local ? local.id : ''
  const curFolder = folders.find(f => String(f.id) === String(curId))

  const blocks = []
  blocks.push({
    title: curId ? (curFolder ? curFolder.title : (local && local.id === curId ? local.title : '收藏夹 ' + curId)) : '使用首个收藏夹',
    subtitle: '当前快速收藏夹',
    symbol: curId ? 'star.fill' : 'star',
    color: 'pink',
  })
  blocks.push({
    header: '快捷收藏',
    note: '点按收藏保持原生快速收藏；长按收藏按钮可更换快速收藏夹。',
  })
  blocks.push({
    buttons: [
      { title: '更换收藏夹', action: () => openFolderPicker(), primary: true, symbol: 'star' },
    ],
  })

  if (lastSettingDebug) {
    blocks.push({ note: '设置项排查：' + lastSettingDebug })
  }
  blocks.push({ header: '我的收藏夹', note: foldersError ? '读取失败：' + foldersError : '点一下设为快速收藏夹' })
  if (!folders.length) {
    if (!foldersError) blocks.push({ empty: '没有找到收藏夹', symbol: 'star' })
    return blocks
  }
  for (const f of folders) {
    const isCur = String(curId) === String(f.id)
    blocks.push({
      title: f.title || ('收藏夹 ' + f.id),
      subtitle: (Number(f.media_count) || 0) + ' 个视频',
      value: isCur ? '当前' : '',
      symbol: isCur ? 'star.fill' : 'star',
      color: 'pink',
      action: async () => {
        if (busy) return
        busy = true
        try {
          await setQuickFolder(f)
          try { lilite.toast('快速收藏夹已设为「' + (f.title || f.id) + '」') } catch (e) {}
          refreshPage()
        } catch (e) {
          try { lilite.toast('设置失败：' + errText(e)) } catch (x) {}
        } finally {
          busy = false
        }
      },
    })
  }
  return blocks
}, { entry: ['settings', 'mine'], symbol: 'star.fill', color: 'pink' })

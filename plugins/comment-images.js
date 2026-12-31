// ==LiLite==
// @name        存评论图
// @id          comment-images
// @version     4.31
// @versionCode 431
// @description 作用：评论区长按「保存所有原图」，按「UP主 - oid - 评论编号 - 序号」批量保存评论配图到相册，也可拷贝图片到剪贴板。权限：comments 读取当前评论及配图地址；photos 将图片写入相册；clipboard 将图片写入剪贴板；actions 接管 App 原生「保存原图」的相簿与文件名。风险：仅在本机处理，不联网、不上传、不读取账号 Cookie；会写入相册和剪贴板，发布确认页可能显示“接管点赞、收藏、分享等按钮”，但实际只处理保存原图，不操作点赞收藏分享。
// @author      诺兰Nolan
// @icon        photo.on.rectangle pink
// @permission  comments, photos, clipboard, actions
// @changelog   补充插件作用、权限用途与风险说明
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

const cleanUrl = u => {
  if (!u) return ''
  u = String(u).trim()
  if (u.startsWith('//')) return 'https:' + u
  if (u.startsWith('http://')) return 'https://' + u.slice(7)
  return u
}

const picsOf = comment => {
  const raw = []
  const fields = [comment?.pictures, comment?.pics, comment?.images, comment?.imgs]
  for (const field of fields) {
    if (Array.isArray(field)) raw.push(...field)
    else if (field) raw.push(field)
  }
  const out = []
  const seen = new Set()
  for (const item of raw) {
    const src = typeof item === 'string'
      ? item
      : (item?.img_src || item?.url || item?.src || item?.img_url || '')
    const url = cleanUrl(src)
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push(url)
  }
  return out
}

// 相簿名设置（系统相簿列表无法读取，只能手填名称；不存在时会自动新建）
const prefs = lilite.settings({
  album: {
    title: '相簿名',
    default: '哔哩哔哩',
    description: '保存到系统相簿的这个名称；没有该相簿时会自动新建',
  },
})

// 固定命名：UP主 - oid - 评论编号 - 序号
const FIXED_TPL = '{UP主} - {oid} - {编号} - {序号}'

// ---------- 读取 App 自己的保存设置 ----------

const BAD_VALUE = /^(true|false|1|0|系统相册|系统相簿|最近项目|相机胶卷|所有照片|无|不指定|默认|关闭|关|开|on|off)$/i

const listSettings = async () => {
  try {
    const list = await lilite.app.settings.list()
    return Array.isArray(list) ? list : []
  } catch (e) {
    return []
  }
}

const itemText = it => `${it?.key || ''} ${it?.title || ''} ${it?.group || ''} ${it?.description || ''}`

// 从设置里取一个看起来像人话的值（文本框用 value，枚举用 shown）
function settingDisplayValue(item) {
  const value = String(item?.value ?? '').trim()
  const shown = String(item?.shown ?? '').trim()
  if (value && !BAD_VALUE.test(value) && !/^[a-z0-9_.-]{1,20}$/i.test(value)) return value
  if (shown && !BAD_VALUE.test(shown)) return shown
  if (value && !BAD_VALUE.test(value)) return value
  return ''
}

function albumScore(item) {
  const text = itemText(item)
  if (!/相[簿册]|album/i.test(text)) return -1
  if (/视频|video|封面|cover|直播|live|头像|avatar|壁纸/i.test(text)) return -1
  let score = 0
  if (/图片|照片|image|photo/i.test(text)) score += 3
  if (/保存|save|下载/i.test(text)) score += 1
  if (/评论|动态/i.test(text)) score += 1
  return score
}

function nameScore(item) {
  const text = itemText(item)
  if (!/文件名|命名|名称|name|file.?name/i.test(text)) return -1
  if (/相[簿册]|album|主题|theme|图标|icon|字体|font|插件|plugin/i.test(text)) return -1
  let score = 0
  const v = `${item?.value || ''} ${item?.shown || ''}`
  if (/\{[^{}]+\}/.test(v)) score += 5
  if (/图片|照片|动态|评论|image|photo/i.test(text)) score += 2
  if (/保存|save/i.test(text)) score += 1
  return score
}

// 默认就是 App「图片文件名」的默认样式
const DEFAULT_TPL = '{UP主} - {编号} - {序号}'
const DEFAULT_ALBUM = '哔哩哔哩'

async function getAppSaveSettings() {
  const list = await listSettings()
  let album = ''
  let tpl = ''

  const albumRows = list
    .map(item => ({ item, score: albumScore(item) }))
    .filter(x => x.score >= 0)
    .sort((a, b) => b.score - a.score)
  for (const { item } of albumRows) {
    const v = settingDisplayValue(item)
    if (v) { album = v; break }
  }

  const nameRows = list
    .map(item => ({ item, score: nameScore(item) }))
    .filter(x => x.score >= 0)
    .sort((a, b) => b.score - a.score)
  for (const { item } of nameRows) {
    const value = String(item?.value ?? '').trim()
    const shown = String(item?.shown ?? '').trim()
    const v = /\{[^{}]+\}/.test(value) ? value : (/\{[^{}]+\}/.test(shown) ? shown : '')
    if (v) { tpl = v; break }
  }

  return {
    album: album || DEFAULT_ALBUM,
    tpl: tpl || DEFAULT_TPL,
  }
}

// ---------- 套用 App 的文件名模板 ----------

function pad2(n) { return String(n).padStart(2, '0') }

function formatDate(fmt, d) {
  const f = String(fmt || 'yyyy-MM-dd')
  return f
    .replace(/yyyy|YYYY/g, String(d.getFullYear()))
    .replace(/MM/g, pad2(d.getMonth() + 1))
    .replace(/dd|DD/g, pad2(d.getDate()))
    .replace(/HH/g, pad2(d.getHours()))
    .replace(/mm/g, pad2(d.getMinutes()))
    .replace(/ss/g, pad2(d.getSeconds()))
}

function fillTemplate(tpl, ctx) {
  const now = new Date()
  return String(tpl).replace(/\{([^{}]+)\}/g, (m, raw) => {
    const whole = String(raw || '').trim()
    const key = whole.toLowerCase()
    const fmtIdx = whole.indexOf(':')
    const fmt = fmtIdx >= 0 ? whole.slice(fmtIdx + 1) : ''

    if (/序号|index|序|\bi\b|\bn\b|第几张|图片序号/.test(key)) {
      const n = Number(ctx.index) || 1
      const width = fmt && /^0\d+$/.test(fmt.trim()) ? fmt.trim().length : 0
      return width ? String(n).padStart(width, '0') : String(n)
    }
    if (/^oid$|稿件|动态id|视频id/.test(key)) {
      return ctx.oid || ''
    }
    if (/编号|id|号码|rpid|评论号|动态号/.test(key) && !/序号/.test(key)) {
      return ctx.id || ''
    }
    if (/up|作者|昵称|用户名|author|name|发布/.test(key)) {
      return ctx.author || ''
    }
    if (/时间|time/.test(key)) return formatDate(fmt || 'HH:mm:ss', now)
    if (/日期|date|年|月|日/.test(key)) return formatDate(fmt || 'yyyy-MM-dd', now)
    if (/标题|title/.test(key)) return ctx.title || ''
    if (/bv|bvid/.test(key)) return ctx.bvid || ''
    return ''
  })
}

function sanitizeName(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|]/g, ch => ({
      '\\': '＼', '/': '／', ':': '：', '*': '＊', '?': '？', '"': '＂', '<': '＜', '>': '＞', '|': '｜',
    }[ch] || ch))
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function extOf(url) {
  try {
    const p = new URL(url, 'https://x').pathname
    const m = p.match(/\.(jpe?g|png|webp|gif|heic|avif)$/i)
    if (m) return '.' + m[1].toLowerCase()
  } catch (e) {}
  return '.jpg'
}

function baseName(tpl, ctx) {
  let name = sanitizeName(fillTemplate(tpl, ctx))
  if (!name) name = sanitizeName(`${ctx.author || '评论'} - ${ctx.id || ''} - ${ctx.index || 1}`)
  return name.replace(/^[\s\-_]+|[\s\-_]+$/g, '')
}

function buildName(tpl, ctx, url) {
  let name = baseName(tpl, ctx)
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += extOf(url)
  return name
}

// ---------- 评论长按：直接复制图片 ----------

async function copyOnePic(url) {
  try {
    await lilite.photos.copy(url)
    lilite.toast('已复制图片')
  } catch (e) {
    lilite.toast('复制失败：' + (e?.message || String(e)))
  }
}

lilite.menu.comment('复制图片', async comment => {
  const pics = picsOf(comment)
  if (!pics.length) {
    lilite.toast('这条评论没有图片')
    return
  }
  if (pics.length === 1) {
    await copyOnePic(pics[0])
    return
  }
  await lilite.sheet('选择要复制的图片', () => pics.map((u, i) => ({
    title: `第 ${i + 1} 张`,
    image: u,
    symbol: 'photo.on.rectangle',
    action: () => copyOnePic(u),
  })))
}, { symbol: 'photo.on.rectangle' })

// ---------- 评论长按：保存全部原图 ----------

lilite.menu.comment('保存所有原图', async comment => {
  const pics = picsOf(comment)
  if (!pics.length) {
    lilite.toast('这条评论没有图片')
    return
  }

  const appCfg = await getAppSaveSettings()
  const cfg = {
    tpl: FIXED_TPL,
    album: String(prefs.album || '').trim() || appCfg.album,
  }
  const author = comment?.user?.name || comment?.author?.name || ''
  const id = String(comment?.rpid ?? comment?.id ?? '')
  const title = comment?.item?.title || ''
  const oid = String(comment?.oid ?? '')

  lilite.toast(`正在保存 ${pics.length} 张原图到「${cfg.album}」…`)

  let ok = 0
  let fail = 0
  let err = ''
  for (let i = 0; i < pics.length; i++) {
    const url = pics[i]
    const name = buildName(cfg.tpl, { author, id, index: i + 1, title, oid }, url)
    try {
      await lilite.photos.save(url, { name, album: cfg.album })
      ok++
    } catch (e) {
      fail++
      err = e?.message || String(e)
    }
  }

  if (fail) {
    lilite.toast(ok ? `已保存 ${ok} 张，${fail} 张失败：${err}` : `保存失败：${err}`)
  } else {
    lilite.toast(`已保存 ${ok} 张原图到「${cfg.album}」`)
  }
}, { symbol: 'square.and.arrow.down' })

// ---------- 记录评论配图 → 评论信息，供 App 原生保存时套用命名 ----------

const picMeta = new Map()
const picKey = u => cleanUrl(u).replace(/[?#].*$/, '').replace(/^https?:\/\//i, '').replace(/@.*$/, '')

const rememberComment = comment => {
  const pics = picsOf(comment)
  if (!pics.length) return
  const meta = {
    author: comment?.user?.name || comment?.author?.name || '',
    rpid: String(comment?.rpid ?? comment?.id ?? ''),
    oid: String(comment?.oid ?? ''),
  }
  for (const u of pics) {
    const key = picKey(u)
    if (key) picMeta.set(key, meta)
  }
  if (picMeta.size > 2000) {
    const first = picMeta.keys().next().value
    if (first !== undefined) picMeta.delete(first)
  }
}

lilite.comments.map(c => {
  try { rememberComment(c) } catch (e) {}
  // 不返回 false，评论照常显示
})

// ---------- 接管 App 原生「保存原图 / 保存全部原图」的命名和相簿（只处理评论配图） ----------

lilite.actions.on('saveImage', p => {
  try {
    if (!p) return
    const items = Array.isArray(p.items) && p.items.length ? p.items : [p]
    const rows = items.map((it, i) => {
      const url = typeof it === 'string' ? it : (it?.url || it?.src || it?.img_src || '')
      let meta = url ? picMeta.get(picKey(url)) : null
      if (!meta && p?.url) meta = picMeta.get(picKey(p.url))
      const rawIndex = typeof it === 'object' && it && typeof it.index === 'number' ? it.index : (i || (typeof p.index === 'number' ? p.index : 0))
      return {
        meta,
        author: meta?.author || (typeof it === 'object' && it?.author) || p.author || '',
        id: meta?.rpid || (typeof it === 'object' && it?.id != null ? String(it.id) : '') || (p.id != null ? String(p.id) : ''),
        oid: meta?.oid || (typeof it === 'object' && it?.oid != null ? String(it.oid) : '') || '',
        index: rawIndex + 1,
      }
    })
    if (!rows.some(r => r.meta)) return
    const album = String(prefs.album || '').trim() || DEFAULT_ALBUM
    const names = rows.map(r => baseName(FIXED_TPL, r) || baseName(DEFAULT_TPL, r))
    return { album, name: names.length === 1 ? names[0] : names }
  } catch (e) {
    return
  }
})

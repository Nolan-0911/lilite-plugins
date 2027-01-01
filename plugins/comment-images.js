// ==LiLite==
// @name        存评论图
// @id          comment-images
// @version     4.33
// @versionCode 433
// @description 作用：接管 App 原生保存评论图片时的重命名，按「UP主 - oid - 编号 - 序号」命名；oid 在视频评论对应 AV 号，在动态评论对应动态 id，编号为评论 rpid。权限：comments 读取评论作者、oid、rpid 和配图；actions 接管原生保存图片的文件名。风险：仅修改保存到相册时的文件名，不联网、不上传、不读 Cookie、不保存或复制图片。
// @author      诺兰Nolan
// @icon        photo.on.rectangle pink
// @permission  comments, actions
// @changelog   4.33 原生已支持保存/复制图片；移除插件保存与复制菜单，仅保留原生保存重命名，并说明 oid 对应 AV 号或动态 id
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

// 固定命名：UP主 - oid - 评论编号 - 序号
const FIXED_TPL = '{UP主} - {oid} - {编号} - {序号}'

function fillTemplate(tpl, ctx) {
  return String(tpl).replace(/\{([^{}]+)\}/g, (m, raw) => {
    const key = String(raw || '').trim().toLowerCase()
    if (/序号|index|序|\bi\b|\bn\b|第几张|图片序号/.test(key)) {
      return String(Number(ctx.index) || 1)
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

function baseName(tpl, ctx) {
  let name = sanitizeName(fillTemplate(tpl, ctx))
  if (!name) name = sanitizeName(`${ctx.author || '评论'} - ${ctx.oid || ''} - ${ctx.id || ''} - ${ctx.index || 1}`)
  return name.replace(/^[\s\-_]+|[\s\-_]+$/g, '')
}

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

// ---------- 接管 App 原生「保存原图 / 保存全部原图」的命名（只处理评论配图） ----------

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
    const names = rows.map(r => baseName(FIXED_TPL, r))
    return { name: names.length === 1 ? names[0] : names }
  } catch (e) {
    return
  }
})

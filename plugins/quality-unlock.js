// ==LiLite==
// @name        画质解锁
// @version     1.5
// @description 移植自 Bili.Copilot：顶部双源额度可视化、画质解锁后联动 SDR 转 HDR 与补帧插帧（高画质依旧允许插帧）
// @author      Bili.Copilot 移植
// @icon        sparkles pink
// ==/LiLite==

// 默认配置（与 Bili.Copilot 的 QualityUnlockService 保持一致）
// 注意：mxd.indevs.in 仅支持 http，不要改成 https，否则会卡在 TLS 握手超时
const DEFAULT_SERVER = 'http://mxd.indevs.in'
const DEFAULT_HOME_PAGE = 'http://mxd.indevs.in/hd2a'
const DEFAULT_SCRIPT_URL = 'http://mxd.indevs.in/hd2a/assets/min.baidu.user.js'
const DEFAULT_BACKUP_SERVER = 'https://bilihelper.cv'
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const SUCCESS_TTL_MS = 90 * 1000
const FAILURE_TTL_MS = 8 * 1000
const PROFILE_TTL_MS = 2 * 60 * 1000
const WBI_TTL_MS = 2 * 60 * 60 * 1000
const BUDGET_WINDOW_MS = 60 * 1000
const BUDGET_PER_MINUTE = 6
const MAX_HISTORY = 300
const MAX_DEBUG_LOGS = 80
const DEFAULT_DAILY_QUOTA = 100
const HDR_SETTING_KEY = 'play.sdrToHDR'
const FILL_SETTING_KEY = 'play.fillFrames'
const FORCE120_SETTING_KEY = 'display.force120'
const NATIVE_HDR_QUALITIES = new Set([125, 126, 129])
const API_RESPONSE_WAIT_MS = 2400
const REGISTER_THROTTLE_MS = 60 * 1000

const KEYS = {
  server: 'qu.server',
  homePage: 'qu.homePage',
  lastSync: 'qu.lastSync',
  quotaPrimary: 'qu.quota.primary',
  quotaBackup: 'qu.quota.backup',
  history: 'qu.history',
}

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

const QUALITY_LABELS = {
  127: '8K 超高清',
  126: '杜比视界',
  125: 'HDR 真彩',
  120: '4K 超清',
  116: '1080P 60帧',
  112: '1080P 高码率',
  80: '1080P 高清',
  74: '720P 60帧',
  64: '720P 高清',
  32: '480P 清晰',
  16: '360P 流畅',
}

const AUDIO_OPTIONS = [
  { title: '自动最高', value: 0 },
  { title: 'Hi-Res 无损优先', value: 1 },
  { title: '杜比全景声优先', value: 2 },
  { title: '高码率 AAC (192k)', value: 3 },
  { title: '标准 AAC (132k)', value: 4 },
  { title: '低码率 AAC (64k)', value: 5 },
]
const AUDIO_PREFERRED_IDS = [0, 30251, 30250, 30280, 30232, 30216]
const AUDIO_LABELS = {
  30251: 'Hi-Res 无损',
  30250: '杜比',
  30280: '高码率 AAC',
  30232: '标准 AAC',
  30216: '低码率 AAC',
}

const BACKUP_ALLOWED_SUFFIXES = [
  '.bilivideo.com',
  '.bilivideo.cn',
  '.bilivideo.net',
  '.szbdyd.com',
  '.mountaintoys.cn',
  '.nexusedgeio.com',
  '.ahdohpiechei.com',
  '.akamaized.net',
]

const NODE_BOUND_SUFFIXES = [
  '.mcdn.bilivideo.cn',
  '.mcdn.bilivideo.com',
  '.mcdn.bilivideo.net',
  '.szbdyd.com',
  '.mountaintoys.cn',
  '.nexusedgeio.com',
  '.ahdohpiechei.com',
]

const s = lilite.settings({
  enabled: { title: '启用画质解锁', default: true },
  unlockPgc: { title: '解锁番剧/影视', default: true, description: '拦截 ogv/pgc playview 并合并高画质轨' },
  preference: {
    title: '画质偏好',
    default: 'auto',
    options: [
      { title: '自动最高（4K / 8K 阶梯）', value: 'auto' },
      { title: '1080P 60帧优先（省额度）', value: 'hd60' },
    ],
  },
  audioPref: {
    title: '音质偏好',
    default: 0,
    options: AUDIO_OPTIONS,
  },
  onlyWhenLocked: {
    title: '仅当原画质不足时解锁',
    default: true,
    description: '原响应已含目标档位或以上时不打解析服务器，节省额度',
  },
  primaryServer: {
    title: '主解析服务器',
    default: DEFAULT_SERVER,
    description: '留空使用默认；注意 mxd.indevs.in 仅支持 http',
  },
  homePage: {
    title: '上游同步主页',
    default: DEFAULT_HOME_PAGE,
    description: '用于同步最新主服务器地址',
  },
  useBackup: {
    title: '主源失败时回退备用源',
    default: true,
    description: '主源（如 mxd.indevs.in）失败时尝试备用源（如 bilihelper.cv）',
  },
  shareToBackup: {
    title: '向备用源发送账号与 Cookie',
    default: true,
    description: '开启后备用源使用完整 ui（与 Bili.Copilot 默认一致）；关闭后备用源仅发匿名请求',
  },
  cookie: {
    title: 'B站 Cookie（可选，用于主源/备用源）',
    default: '',
    multiline: true,
    placeholder: '粘贴含 SESSDATA=...; bili_jct=...; DedeUserID=... 的整串 Cookie',
    description: '轻哩无法让插件直接读取 App 登录态；填入后仅发往你配置的解析服务器，日志自动脱敏',
  },
  backupServer: {
    title: '备用解析服务器',
    default: DEFAULT_BACKUP_SERVER,
  },
  proxyServer: {
    title: '区域代理服务器（可选）',
    default: '',
    placeholder: '如 https://bili.nepnep.moe（留空不启用）',
    description: '主/备解析源均失败时，按 BiliLite 方式尝试代理取源（无 Cookie）',
  },
  timeoutMs: {
    title: '单源超时（毫秒）',
    default: 14000,
    min: 3000,
    max: 30000,
    step: 1000,
  },
  autoSync: {
    title: '每天自动同步主服务器地址',
    default: false,
  },
  notifyOnUnlock: {
    title: '解锁成功时轻提示',
    default: false,
  },
  autoSdrToHdr: {
    title: '解锁后自动开启 SDR 转 HDR',
    default: true,
    description: '联动轻哩原生「画质增强 › SDR 转 HDR」（play.sdrToHDR）',
  },
  strictOrder: {
    title: '严格先画质解锁后转 HDR',
    default: true,
    description: '开始解锁时先暂停 SDR 转 HDR，拿到高画质后再开启',
  },
  skipHdrOnNative: {
    title: '原生 HDR/杜比视界跳过转 HDR',
    default: true,
    description: '实际画质为 125/126/129 时自动关闭 SDR 转 HDR，避免过曝',
  },
  hdrAfterFail: {
    title: '解锁失败时仍开启 SDR 转 HDR',
    default: true,
  },
  autoFillFrames: {
    title: '联动应用原生补帧/插帧',
    default: true,
    description: '联动轻哩原生「画质增强 › 补帧」（play.fillFrames）',
  },
  fillFramesOnHighQuality: {
    title: '高画质后依旧允许插帧',
    default: true,
    description: '解锁拿到 1080P60 / 4K / HDR / 杜比等高画质后仍保持插帧开启',
  },
  reloadOnSlowUnlock: {
    title: '超时解锁完成后自动重载',
    default: true,
    description: '避开 api.response 3 秒超时：慢速解锁成功后自动重载并应用高画质与转 HDR',
  },
  debugLog: {
    title: '记录调试日志',
    default: true,
    description: '在「画质解锁」页面和插件日志里输出请求耗时与失败原因',
  },
})

// ---------------- 本地存储与内存缓存 ----------------

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key)
      return raw ? JSON.parse(raw) : fallback
    } catch {
      return fallback
    }
  },
  set(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val))
    } catch (e) {
      log('本地存储写入失败：' + e.message)
    }
  },
}

const unlockCache = new Map()      // key -> { result, at, ttl }
const unlockInFlight = new Map()   // key -> Promise<result>
const serverBudget = new Map()     // `${id}|${cid}` -> { count, windowStart }
const idCache = new Map()          // input -> { bvid, aid, title, author, cover }
const autoReloadedKeys = new Set() // 已自动重载过的 `id|cid`，防止循环重载
const debugLogs = []

let profileCache = null            // { mid, name, face, vip, level, money, region, at }
let profilePromise = null
let buvid3Cache = ''
let wbiCache = null                // { mixinKey, at }
let lastVideoStatus = null         // 播放器「解锁详情」按钮展示最近一次状态
let lastRegisterAt = 0

// HDR 联动流水线状态（先画质解锁，后转 HDR）
const hdrState = {
  stage: 'idle',                   // 'idle' | 'waiting' | 'enabled' | 'skipped_native' | 'disabled' | 'error'
  appValue: null,                  // boolean | null
  reason: '尚未触发',
  updatedAt: 0,
}

// 补帧/插帧联动状态（play.fillFrames）
const fillState = {
  stage: 'idle',                   // 'idle' | 'enabled' | 'disabled' | 'error'
  appValue: null,                  // boolean | null
  force120: null,                  // boolean | null（只读参考）
  reason: '尚未触发',
  updatedAt: 0,
}

// 页面状态
let historyFilter = 'all'
let busy = false

function log(msg) {
  if (!s.debugLog) return
  const t = new Date()
  const stamp = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`
  const line = `[${stamp}] ${msg}`
  debugLogs.unshift(line)
  if (debugLogs.length > MAX_DEBUG_LOGS) debugLogs.length = MAX_DEBUG_LOGS
  console.log('[画质解锁] ' + msg)
}

function formatQuality(qn) {
  const n = Number(qn) || 0
  if (QUALITY_LABELS[n]) return QUALITY_LABELS[n]
  return n > 0 ? `qn=${n}` : '未知'
}

function formatAudio(id) {
  const n = Number(id) || 0
  if (AUDIO_LABELS[n]) return AUDIO_LABELS[n]
  return n > 0 ? `ID ${n}` : '未知'
}

function describeCodec(codecs) {
  const t = String(codecs || '').toLowerCase()
  if (t.includes('hev') || t.includes('hvc') || t.includes('h265')) return 'HEVC'
  if (t.includes('av01') || t.includes('av1')) return 'AV1'
  if (t.includes('avc') || t.includes('h264')) return 'AVC'
  if (t.includes('mp4a')) return 'AAC'
  if (t.includes('flac')) return 'FLAC'
  if (t.includes('ec-3') || t.includes('ac-3')) return 'Dolby'
  return codecs || '未知'
}

function shorten(text, max = 140) {
  if (!text) return '空'
  const clean = String(text).replace(/\r?\n/g, ' ').trim()
  return clean.length <= max ? clean : clean.slice(0, max) + '…'
}

function redact(text) {
  return String(text || '').replace(
    /(SESSDATA|bili_jct|DedeUserID|DedeUserID__ckMd5|buvid3|buvid4|refresh_token|access_key|cookie)\s*[=:]\s*[^;\s,"']+/gi,
    '$1=***'
  )
}

function extractCookieValue(cookie, name) {
  const raw = String(cookie || '')
  if (!raw) return ''
  const target = name.toLowerCase()
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    if (part.slice(0, idx).trim().toLowerCase() === target) {
      return part.slice(idx + 1).trim()
    }
  }
  return ''
}

function appendCookieValue(cookie, name, value) {
  if (!value) return String(cookie || '')
  if (extractCookieValue(cookie, name)) return String(cookie || '')
  const trimmed = String(cookie || '').trim().replace(/;+$/, '')
  return trimmed ? `${trimmed}; ${name}=${value}` : `${name}=${value}`
}

function listCookieKeys(cookie) {
  const keys = []
  for (const part of String(cookie || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    if (k) keys.push(k)
  }
  return keys
}

function getRawCookie() {
  return String(s.cookie || '')
    .replace(/\r?\n/g, ' ')
    .replace(/^\s*cookie\s*:\s*/i, '')
    .trim()
}

function hasAuthCookie() {
  const raw = getRawCookie()
  return !!(extractCookieValue(raw, 'SESSDATA') && extractCookieValue(raw, 'bili_jct'))
}

function trimSlash(url) {
  return String(url || '').trim().replace(/\/+$/, '')
}

function getPrimaryServer() {
  const synced = store.get(KEYS.server, '')
  const configured = trimSlash(s.primaryServer)
  if (configured && configured !== DEFAULT_SERVER) return configured
  return trimSlash(synced || configured || DEFAULT_SERVER)
}

function getHomePage() {
  const configured = trimSlash(s.homePage || store.get(KEYS.homePage, DEFAULT_HOME_PAGE) || DEFAULT_HOME_PAGE)
  if (/^https?:\/\/hd2a\.page\.gd$/i.test(configured)) return DEFAULT_HOME_PAGE
  return configured
}

function getBackupServer() {
  return trimSlash(s.backupServer || DEFAULT_BACKUP_SERVER)
}

function getTimeoutMs() {
  const n = Number(s.timeoutMs)
  return Number.isFinite(n) ? Math.min(30000, Math.max(3000, n)) : 14000
}

function parseHost(url) {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function isMediaUrlAllowed(url, isBackup) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && (isBackup || u.protocol !== 'http:')) return false
    if (!u.hostname || u.username || u.password) return false
    if (!isBackup) return true
    const host = u.hostname.toLowerCase()
    return BACKUP_ALLOWED_SUFFIXES.some(sfx => host.endsWith(sfx))
  } catch {
    return false
  }
}

function isNodeBoundUrl(url) {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase()
    if (NODE_BOUND_SUFFIXES.some(sfx => host.endsWith(sfx))) return true
    if (u.pathname.toLowerCase().includes('/v1/resource/')) return true
    const q = u.search.toLowerCase()
    return q.includes('os=mcdn') || q.includes('mcdnid=')
  } catch {
    return false
  }
}

function collectCandidateUrls(item, isBackup) {
  const list = []
  for (const k of ['baseUrl', 'base_url']) {
    if (typeof item?.[k] === 'string' && item[k]) list.push(item[k])
  }
  for (const k of ['backupUrl', 'backup_url']) {
    if (Array.isArray(item?.[k])) {
      for (const b of item[k]) {
        if (typeof b === 'string' && b) list.push(b)
      }
    }
  }
  return list.filter(u => isMediaUrlAllowed(u, isBackup))
}

function pickMediaUrl(item, isBackup) {
  const urls = collectCandidateUrls(item, isBackup)
  if (!urls.length) return ''
  // 优先 bilivideo.com / .cn 官方镜像，避免本机连不上 PCDN/mcdn 节点
  const official = urls.find(u => {
    const h = parseHost(u)
    return h.endsWith('.bilivideo.com') || h.endsWith('.bilivideo.cn')
  })
  return official || urls[0]
}

function findDashObject(root) {
  let cur = root
  for (const key of ['data', 'result', 'video_info', 'dash']) {
    if (cur && typeof cur === 'object' && cur[key] && typeof cur[key] === 'object') {
      cur = cur[key]
    }
  }
  return cur && typeof cur === 'object' && (Array.isArray(cur.video) || Array.isArray(cur.audio) || cur.flac || cur.dolby)
    ? cur
    : null
}

function qualityPriority(qn, fullHd) {
  if (!fullHd) return 0
  if (qn === 116) return 2
  if (qn === 112) return 1
  return 0
}

function audioRank(id, pref) {
  const p = Number(pref) || 0
  if (p > 0 && AUDIO_PREFERRED_IDS[p] === id) return 10
  switch (id) {
    case 30251: return p >= 3 ? 1 : 6
    case 30250: return p >= 3 ? 1 : 5
    case 30280: return 4
    case 30232: return 3
    case 30216: return 2
    default: return 0
  }
}

function buildLadder(currentQn, isPgc) {
  const cur = Number(currentQn) || 0
  if (s.preference === 'hd60') {
    const list = [116, 112]
    if (cur > 0 && cur !== 116 && cur !== 112) list.push(cur)
    return [...new Set(list)]
  }
  if (isPgc) return [Math.max(cur, 127)]
  return [...new Set([Math.max(cur, 120), 112, 80])]
}

function maxQualityInDash(dash) {
  if (!dash || !Array.isArray(dash.video)) return 0
  let max = 0
  for (const v of dash.video) {
    const id = Number(v?.id) || 0
    if (id > max) max = id
  }
  return max
}

function pickAudioFromDash(dash, pref, isBackup) {
  const tracks = []
  const collect = (group, defaultId) => {
    if (!group || typeof group !== 'object') return
    const raw = group.audio
    const arr = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : [])
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') continue
      const url = pickMediaUrl(entry, isBackup)
      if (!url) continue
      tracks.push({
        id: Number(entry.id) || defaultId,
        bandwidth: Number(entry.bandwidth) || 0,
        codecs: entry.codecs || '',
        mimeType: entry.mimeType || entry.mime_type || '',
        url,
      })
    }
  }
  collect(dash, 0)
  if (dash?.flac) collect(dash.flac, 30251)
  if (dash?.dolby) collect(dash.dolby, 30250)
  tracks.sort((a, b) => audioRank(b.id, pref) - audioRank(a.id, pref) || b.bandwidth - a.bandwidth)
  return tracks[0] || null
}

function selectUnlockResult(root, isBackup, server) {
  const dash = findDashObject(root)
  if (!dash || !Array.isArray(dash.video)) return null
  const fullHd = s.preference === 'hd60'
  const videos = []
  for (const item of dash.video) {
    if (!item || typeof item !== 'object') continue
    const url = pickMediaUrl(item, isBackup)
    if (!url) continue
    videos.push({
      id: Number(item.id) || 0,
      width: Number(item.width) || 0,
      height: Number(item.height) || 0,
      bandwidth: Number(item.bandwidth) || 0,
      codecs: item.codecs || '',
      url,
      raw: item,
    })
  }
  if (!videos.length) return null
  videos.sort((a, b) => qualityPriority(b.id, fullHd) - qualityPriority(a.id, fullHd) || b.id - a.id || b.bandwidth - a.bandwidth)
  const bestVideo = videos[0]
  const bestAudio = pickAudioFromDash(dash, s.audioPref, isBackup)
  return {
    success: true,
    quality: bestVideo.id,
    width: bestVideo.width,
    height: bestVideo.height,
    bandwidth: bestVideo.bandwidth,
    codecs: bestVideo.codecs,
    videoUrl: bestVideo.url,
    audio: bestAudio,
    dash,
    raw: root,
    server,
    isBackup,
  }
}

// ---------------- 历史记录与额度 ----------------

function loadHistory() {
  const arr = store.get(KEYS.history, [])
  return Array.isArray(arr) ? arr : []
}

function recordHistory(entry) {
  const list = loadHistory()
  list.unshift({
    ok: !!entry.ok,
    pgc: !!entry.pgc,
    id: String(entry.id || ''),
    bvid: String(entry.bvid || entry.id || ''),
    title: String(entry.title || entry.bvid || entry.id || '(未知视频)'),
    author: String(entry.author || ''),
    cover: String(entry.cover || ''),
    rq: Number(entry.rq) || 0,
    uq: Number(entry.uq) || 0,
    srv: String(entry.srv || ''),
    err: redact(entry.err || ''),
    diag: redact(entry.diag || ''),
    ms: Number(entry.ms) || 0,
    url: String(entry.url || ''),
    ts: Math.floor(Date.now() / 1000),
  })
  if (list.length > MAX_HISTORY) list.length = MAX_HISTORY
  store.set(KEYS.history, list)
}

function parseQuotaInt(obj, keys) {
  for (const k of keys) {
    const v = obj?.[k]
    if (typeof v === 'number' && Number.isFinite(v)) return Math.floor(v)
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return parseInt(v.trim(), 10)
  }
  return null
}

function applyQuotaResponse(text, isBackup) {
  try {
    const root = JSON.parse(text)
    if (typeof root?.code === 'number' && root.code !== 0) return false
    const data = root?.data && typeof root.data === 'object' ? root.data : root
    const unlimited = data?.unlimited === true
    const remaining = parseQuotaInt(data, ['remainingParses', 'remaining_parses', 'remaining'])
    const today = parseQuotaInt(data, ['today', 'used', 'usedCount', 'used_count'])
    const total = parseQuotaInt(data, ['total', 'limit', 'dailyLimit', 'daily_limit', 'quota', 'max'])
    const coin = parseQuotaInt(data, ['coin']) === 1
    const points = parseQuotaInt(data, ['points'])
    let nextTotal = DEFAULT_DAILY_QUOTA
    let nextUsed = 0
    if (unlimited) {
      nextTotal = 0
      nextUsed = 0
    } else if (remaining !== null) {
      nextTotal = Math.max(1, total ?? DEFAULT_DAILY_QUOTA)
      nextUsed = Math.min(nextTotal, Math.max(0, nextTotal - remaining))
    } else if (today !== null) {
      nextTotal = Math.max(today, total ?? DEFAULT_DAILY_QUOTA)
      nextUsed = Math.max(0, today)
    } else {
      return false
    }
    store.set(isBackup ? KEYS.quotaBackup : KEYS.quotaPrimary, {
      total: nextTotal,
      used: nextUsed,
      remaining: unlimited ? null : Math.max(0, nextTotal - nextUsed),
      unlimited,
      coin,
      points,
      updatedAt: Date.now(),
    })
    return true
  } catch {
    return false
  }
}

function takeBudget(id, cid) {
  const key = `${id}|${cid}`
  const now = Date.now()
  const prev = serverBudget.get(key)
  if (!prev || now - prev.windowStart >= BUDGET_WINDOW_MS) {
    serverBudget.set(key, { count: 1, windowStart: now })
    return true
  }
  prev.count += 1
  if (prev.count > BUDGET_PER_MINUTE) {
    log(`额度保护：${key} 一分钟内已请求 ${prev.count} 次，跳过服务端请求`)
    return false
  }
  return true
}

// ---------------- 账号资料 / buvid3 / WBI 签名 ----------------

async function readProfile() {
  if (profileCache && Date.now() - profileCache.at < PROFILE_TTL_MS) return profileCache
  if (profilePromise) return profilePromise
  profilePromise = (async () => {
    try {
      const res = await lilite.bili.get('/x/web-interface/nav')
      const d = res?.data || {}
      // 同时缓存 WBI 密钥，省一次 nav 请求
      extractWbiMixinKey(d?.wbi_img)
      const p = {
        mid: String(d.mid || ''),
        name: String(d.uname || ''),
        face: String(d.face || ''),
        vip: Number(d.vipStatus) !== 0,
        level: Number(d.level_info?.current_level ?? 2),
        money: Math.max(0, Math.floor(Number(d.money) || 0)),
        region: String(d.ip_region || ''),
        at: Date.now(),
      }
      profileCache = p
      return p
    } catch {
      return { mid: '', name: '', face: '', vip: false, level: 2, money: 0, region: '', at: Date.now() }
    } finally {
      profilePromise = null
    }
  })()
  return profilePromise
}

async function getBuvid3() {
  if (buvid3Cache) return buvid3Cache
  try {
    const res = await lilite.bili.get('/x/frontend/finger/spi')
    buvid3Cache = String(res?.data?.b_3 || '')
  } catch {
    buvid3Cache = ''
  }
  return buvid3Cache
}

function extractKeyFromUrl(url) {
  if (typeof url !== 'string' || !url) return ''
  const name = url.split('/').pop() || ''
  const dot = name.indexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

function extractWbiMixinKey(wbiImg) {
  if (!wbiImg) return ''
  const imgKey = extractKeyFromUrl(wbiImg.img_url)
  const subKey = extractKeyFromUrl(wbiImg.sub_url)
  if (!imgKey || !subKey) return ''
  const raw = imgKey + subKey
  let mixed = ''
  for (const idx of MIXIN_KEY_ENC_TAB) {
    if (idx < raw.length) mixed += raw[idx]
  }
  const mixinKey = mixed.slice(0, 32)
  wbiCache = { mixinKey, at: Date.now() }
  return mixinKey
}

async function getWbiMixinKey() {
  if (wbiCache && Date.now() - wbiCache.at < WBI_TTL_MS) return wbiCache.mixinKey
  try {
    const res = await lilite.bili.get('/x/web-interface/nav')
    return extractWbiMixinKey(res?.data?.wbi_img)
  } catch {
    return ''
  }
}

async function signWbiQuery(params) {
  const mixinKey = await getWbiMixinKey()
  const wts = String(Math.floor(Date.now() / 1000))
  const all = { ...params, wts }
  const clean = v => String(v ?? '').replace(/[!'()*]/g, '')
  const query = Object.keys(all)
    .sort()
    .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(clean(all[k]))}`)
    .join('&')
  if (!mixinKey) return query
  const wRid = String(await lilite.crypto.hash('md5', query + mixinKey)).toLowerCase()
  return `${query}&w_rid=${wRid}`
}

async function resolveVideoMeta(input) {
  const raw = String(input || '').trim()
  if (!raw) return { bvid: '', aid: 0, title: '', author: '', cover: '' }
  if (idCache.has(raw)) return idCache.get(raw)
  const isBv = /^BV/i.test(raw)
  let aid = 0
  if (!isBv) {
    const digits = raw.replace(/^av/i, '')
    if (/^\d+$/.test(digits)) aid = Number(digits)
  }
  try {
    const params = isBv ? { bvid: raw } : (aid > 0 ? { aid } : null)
    if (!params) return { bvid: raw, aid, title: '', author: '', cover: '' }
    const res = await lilite.bili.get('/x/web-interface/view', params)
    const d = res?.data || {}
    const meta = {
      bvid: String(d.bvid || raw),
      aid: Number(d.aid || aid || 0),
      title: String(d.title || ''),
      author: String(d.owner?.name || ''),
      cover: String(d.pic || ''),
      cid: Number(d.cid || d.pages?.[0]?.cid || 0),
    }
    idCache.set(raw, meta)
    if (meta.bvid) idCache.set(meta.bvid, meta)
    if (meta.aid > 0) idCache.set(String(meta.aid), meta)
    return meta
  } catch {
    return { bvid: raw, aid, title: '', author: '', cover: '', cid: 0 }
  }
}

async function prepareCookieForServer() {
  let cookieForServer = getRawCookie()
  if (!extractCookieValue(cookieForServer, 'buvid3')) {
    const buvid3 = await getBuvid3()
    cookieForServer = appendCookieValue(cookieForServer, 'buvid3', buvid3)
  }
  return cookieForServer
}

// 与 Bili.Copilot QualityUnlockService.BuildUiPairAsync / BuildUiFromProfile 保持一致
async function buildUiPair() {
  const [profile, cookieForServer] = await Promise.all([readProfile(), prepareCookieForServer()])
  const csrf = extractCookieValue(cookieForServer, 'bili_jct')
  const sessdata = extractCookieValue(cookieForServer, 'SESSDATA')
  const buvid3 = extractCookieValue(cookieForServer, 'buvid3')
  const dedeUserId = extractCookieValue(cookieForServer, 'DedeUserID')
  const mid = profile.mid || dedeUserId || ''
  const level = Number.isFinite(profile.level) ? profile.level : 2
  const vip = profile.vip ? 1 : 0

  // 主站（mxd）的 ui 字段与顺序维持与桌面版一致
  const ui = {
    ua: DEFAULT_UA,
    mid: String(mid),
    vip,
    level,
    money: 0,
    cookie: cookieForServer,
    csrf,
    name: profile.name || '',
    face: profile.face || '',
    sessdata,
    bili_jct: csrf,
    buvid3,
    dedeuserid: dedeUserId,
  }

  // bilihelper 备用源的 ui 结构：ua/mid/vip/level/money/region/cookie/csrf/name/face
  const richUi = {
    ua: DEFAULT_UA,
    mid: String(mid),
    vip,
    level,
    money: profile.money || 0,
    region: profile.region || '',
    cookie: cookieForServer,
    csrf,
    name: profile.name || '',
    face: profile.face || '',
  }

  return { ui, richUi, cookieForServer }
}

// ---------------- 上游服务器同步与额度查询 ----------------

async function syncUpstreamServer() {
  const home = getHomePage()
  const primary = getPrimaryServer()
  let foundServer = ''
  let source = ''
  let foundHome = ''

  const homeCandidates = [
    `${home}/assets/home.txt`,
    `${primary}/hd2a/assets/home.txt`,
    `${primary}/assets/home.txt`,
  ]
  for (const url of [...new Set(homeCandidates)]) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': DEFAULT_UA, Referer: home },
        timeout: 10000,
      })
      if (!r.ok) continue
      const text = (await r.text()).trim()
      if (!text.startsWith('{')) continue
      const obj = JSON.parse(text)
      if (typeof obj?.home === 'string' && obj.home) {
        foundServer = trimSlash(obj.home)
        source = url
        break
      }
    } catch (e) {
      log(`读取 home.txt 失败（${url}）：${e.message}`)
    }
  }

  if (!foundServer) {
    const scriptCandidates = [
      `${primary}/hd2a/assets/min.baidu.user.js`,
      DEFAULT_SCRIPT_URL,
      `${home}/assets/tampermonkey.user.js`,
    ]
    for (const url of [...new Set(scriptCandidates)]) {
      try {
        const r = await fetch(url, {
          headers: { 'User-Agent': DEFAULT_UA, Referer: home },
          timeout: 10000,
        })
        if (!r.ok) continue
        const text = await r.text()
        const m = text.match(/home\s*:\s*["'](https?:\/\/[^"']+)["']/)
        if (m) {
          foundServer = trimSlash(m[1])
          source = '上游脚本 home 字段'
        }
        const hm = text.match(/@homepage\s+(https?:\/\/\S+)/)
        if (hm) foundHome = trimSlash(hm[1])
        if (foundServer) break
      } catch (e) {
        log(`拉取上游脚本失败（${url}）：${e.message}`)
      }
    }
  }

  store.set(KEYS.lastSync, Date.now())
  if (foundHome) store.set(KEYS.homePage, foundHome)
  if (foundServer) {
    store.set(KEYS.server, foundServer)
    log(`主服务器已同步：${foundServer}（来源：${source}）`)
  } else {
    log(`同步失败，继续使用：${primary}`)
  }
  return { server: foundServer || primary, source, ok: !!foundServer }
}

async function queryQuotaOnce(server, uiObj, isBackup) {
  const url = `${server}/api/bzusta`
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: server,
      Referer: `${server}/hd2a/`,
      'User-Agent': DEFAULT_UA,
    },
    body: JSON.stringify({ ui: uiObj }),
    timeout: getTimeoutMs(),
  })
  const text = await resp.text()
  log(`额度查询 ${isBackup ? '备用' : '主源'} HTTP ${resp.status}：${shorten(text, 180)}`)
  if (!resp.ok) return { ok: false, message: `HTTP ${resp.status}` }
  const applied = applyQuotaResponse(text, isBackup)
  return { ok: applied, raw: shorten(text, 180) }
}

async function refreshAllQuotas() {
  const { ui, richUi } = await buildUiPair()
  const primary = getPrimaryServer()
  const backup = getBackupServer()
  const isPrimaryBilihelper = /bilihelper\.cv/i.test(primary)
  const tasks = [queryQuotaOnce(primary, isPrimaryBilihelper ? (s.shareToBackup ? richUi : {}) : ui, false).catch(e => ({ ok: false, message: e.message }))]
  if (s.useBackup && backup && backup !== primary) {
    tasks.push(queryQuotaOnce(backup, s.shareToBackup ? richUi : {}, true).catch(e => ({ ok: false, message: e.message })))
  }
  const results = await Promise.all(tasks)
  return { primary: results[0], backup: results[1] || null }
}

// 普通视频解锁时顺带向主源登记一次并更新额度，60 秒节流且不阻塞起播
function registerPrimaryInBackground(server, ui) {
  if (Date.now() - lastRegisterAt < REGISTER_THROTTLE_MS) return
  lastRegisterAt = Date.now()
  queryQuotaOnce(server, ui, false).catch(() => {})
}

// ---------------- 轻哩原生「SDR 转 HDR」联动（先画质解锁，后转 HDR） ----------------

async function readAppHdrValue(force = false) {
  if (!force && typeof hdrState.appValue === 'boolean') return hdrState.appValue
  try {
    const info = await lilite.app.settings.get(HDR_SETTING_KEY)
    const val = String(info?.value ?? '').toLowerCase() === 'true'
    hdrState.appValue = val
    return val
  } catch (e) {
    log(`读取 ${HDR_SETTING_KEY} 失败：${e.message}`)
    return hdrState.appValue
  }
}

async function setAppHdr(on, reason, stage) {
  const desired = !!on
  hdrState.updatedAt = Date.now()
  hdrState.reason = reason || ''
  hdrState.stage = stage || (desired ? 'enabled' : 'disabled')
  try {
    const current = await readAppHdrValue(false)
    if (current === desired) {
      return true
    }
    await lilite.app.settings.set(HDR_SETTING_KEY, desired)
    hdrState.appValue = desired
    log(`SDR 转 HDR 已${desired ? '开启' : '关闭'}：${reason}`)
    return true
  } catch (e) {
    hdrState.stage = 'error'
    hdrState.reason = `设置失败：${e.message || '无权限'}`
    log(`切换 ${HDR_SETTING_KEY} 失败：${e.message}`)
    return false
  }
}

function beginUnlockOrder(reason) {
  if (!s.autoSdrToHdr || !s.strictOrder) return
  // 异步执行，不阻塞 api.response 3 秒窗口；先关掉避免起播低清时提前触发转 HDR
  setAppHdr(false, reason || '等待画质解锁完成后再开启 SDR 转 HDR', 'waiting').catch(() => {})
}

async function readAppFillValue(force = false) {
  if (!force && typeof fillState.appValue === 'boolean') return fillState.appValue
  try {
    const info = await lilite.app.settings.get(FILL_SETTING_KEY)
    const val = String(info?.value ?? '').toLowerCase() === 'true'
    fillState.appValue = val
    return val
  } catch (e) {
    log(`读取 ${FILL_SETTING_KEY} 失败：${e.message}`)
    return fillState.appValue
  }
}

async function readAppForce120() {
  try {
    const info = await lilite.app.settings.get(FORCE120_SETTING_KEY)
    fillState.force120 = String(info?.value ?? '').toLowerCase() === 'true'
  } catch {}
  return fillState.force120
}

async function setAppFill(on, reason, stage) {
  const desired = !!on
  fillState.updatedAt = Date.now()
  fillState.reason = reason || ''
  fillState.stage = stage || (desired ? 'enabled' : 'disabled')
  try {
    const current = await readAppFillValue(false)
    if (current === desired) return true
    await lilite.app.settings.set(FILL_SETTING_KEY, desired)
    fillState.appValue = desired
    log(`补帧/插帧已${desired ? '开启' : '关闭'}：${reason}`)
    return true
  } catch (e) {
    fillState.stage = 'error'
    fillState.reason = `设置失败：${e.message || '无权限'}`
    log(`切换 ${FILL_SETTING_KEY} 失败：${e.message}`)
    return false
  }
}

async function applyFillFramesPolicy(qn, unlockOk, label) {
  if (!s.autoFillFrames) {
    fillState.stage = 'disabled'
    fillState.reason = '插件未开启插帧联动'
    return
  }
  const isHigh = qn >= 112
  if (isHigh && !s.fillFramesOnHighQuality) {
    await setAppFill(false, `${formatQuality(qn)} 高画质按设置关闭插帧`, 'disabled')
    return
  }
  const why = isHigh
    ? `高画质 ${formatQuality(qn)} 依旧允许并保持插帧开启`
    : (unlockOk ? `${formatQuality(qn)} 已开启插帧` : `${label || '常规画质'} 保持插帧开启`)
  await setAppFill(true, why, 'enabled')
}

function formatFillStageLabel() {
  switch (fillState.stage) {
    case 'enabled': return '已开启'
    case 'error': return '权限受限'
    case 'disabled': return '已关闭'
    default: return fillState.appValue === true ? '已开启' : (fillState.appValue === false ? '已关闭' : '未读取')
  }
}

async function finishUnlockOrder(finalQn, unlockOk, label) {
  const qn = Number(finalQn) || 0
  if (!s.autoSdrToHdr) {
    hdrState.stage = 'disabled'
    hdrState.reason = '插件未开启「解锁后自动开启 SDR 转 HDR」'
  } else if (s.skipHdrOnNative && NATIVE_HDR_QUALITIES.has(qn)) {
    await setAppHdr(false, `原生 ${formatQuality(qn)}，跳过 SDR 转 HDR`, 'skipped_native')
    if (s.notifyOnUnlock) lilite.toast(`原生 ${formatQuality(qn)}，已跳过 SDR 转 HDR`)
  } else if (!unlockOk && !s.hdrAfterFail) {
    await setAppHdr(false, `${label || '画质解锁未完成'}，按设置不开启转 HDR`, 'disabled')
  } else {
    const why = unlockOk
      ? `${label || '画质已解锁'}（${formatQuality(qn)}）→ 开启 SDR 转 HDR`
      : `${label || '常规画质'}（${formatQuality(qn)}）→ 开启 SDR 转 HDR`
    const ok = await setAppHdr(true, why, 'enabled')
    if (ok && s.notifyOnUnlock && unlockOk) {
      lilite.toast(`已解锁 ${formatQuality(qn)} · 已开启 SDR 转 HDR${s.autoFillFrames && s.fillFramesOnHighQuality ? ' · 插帧' : ''}`)
    }
  }
  // 高画质完成后依旧允许并确保开启插帧（play.fillFrames）
  await applyFillFramesPolicy(qn, unlockOk, label)
}

function formatHdrStageLabel() {
  switch (hdrState.stage) {
    case 'waiting': return '等待解锁'
    case 'enabled': return '已开启'
    case 'skipped_native': return '原生跳过'
    case 'error': return '权限受限'
    case 'disabled': return '已关闭'
    default: return hdrState.appValue === true ? '已开启' : (hdrState.appValue === false ? '已关闭' : '未读取')
  }
}

function waitWithTimeout(promise, ms) {
  return new Promise(resolve => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) { settled = true; resolve({ timedOut: true }) }
    }, ms)
    Promise.resolve(promise).then(
      value => { if (!settled) { settled = true; clearTimeout(timer); resolve({ timedOut: false, value }) } },
      error => { if (!settled) { settled = true; clearTimeout(timer); resolve({ timedOut: false, error }) } }
    )
  })
}

async function maybeReloadAfterSlowUnlock(matchInfo, res) {
  if (!s.reloadOnSlowUnlock || !res?.success) return
  const reloadKey = `${matchInfo.isPgc ? 'pgc' : 'ugc'}|${matchInfo.id}|${matchInfo.cid}`
  if (autoReloadedKeys.has(reloadKey)) return
  try {
    const ps = await lilite.player.state()
    if (!ps) return
    const same = matchInfo.isPgc
      ? (ps.epId && String(ps.epId) === String(matchInfo.epId))
      : ((matchInfo.bvid && ps.bvid === matchInfo.bvid) && (!matchInfo.cid || String(ps.cid) === String(matchInfo.cid)))
    if (!same) return
    autoReloadedKeys.add(reloadKey)
    log(`慢速解锁完成（${formatQuality(res.quality)}），自动重载播放器应用高画质`)
    await lilite.player.reload()
  } catch (e) {
    log(`自动重载失败：${e.message}`)
  }
}

// ---------------- 核心请求：主源 → 备用源（匿名）→ 可选代理源 ----------------

async function sendUnlockPost(server, apiPath, bodyObj, isBackup, context) {
  const t0 = Date.now()
  try {
    const resp = await fetch(`${server}/${apiPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: server,
        Referer: `${server}/hd2a/`,
        'User-Agent': DEFAULT_UA,
      },
      body: JSON.stringify(bodyObj),
      timeout: getTimeoutMs(),
    })
    const ms = Date.now() - t0
    const text = await resp.text()
    if (!resp.ok) {
      log(`解析失败 ${server} HTTP ${resp.status} (${ms}ms)`)
      return {
        success: false,
        message: `HTTP ${resp.status}`,
        diagnostic: `${context} · 卡在=服务器响应 · ${ms}ms · ${shorten(text, 120)}`,
        server,
        ms,
      }
    }
    let root
    try {
      root = JSON.parse(text)
    } catch {
      return {
        success: false,
        message: '响应不是有效 JSON',
        diagnostic: `${context} · ${ms}ms · ${shorten(text, 120)}`,
        server,
        ms,
      }
    }
    if (typeof root?.code === 'number' && root.code !== 0) {
      let msg = String(root.message || `code=${root.code}`)
      if (root.code === 9) msg = '解锁次数已达上限，给任意视频投币可重置额度'
      if (/invalid|login|cookie/i.test(msg) && !isBackup && !hasAuthCookie()) {
        msg = `${msg}（尚未填写含 SESSDATA/bili_jct 的 Cookie，请到「画质解锁」页或插件设置中填入）`
      }
      log(`解析被拒 ${server} code=${root.code} msg=${msg} (${ms}ms)`)
      return {
        success: false,
        message: msg,
        diagnostic: `${context} · code=${root.code} · ${ms}ms · ${shorten(text, 120)}`,
        server,
        ms,
      }
    }
    const picked = selectUnlockResult(root, isBackup, server)
    if (!picked) {
      return {
        success: false,
        message: '返回数据里没有可用 dash 地址',
        diagnostic: `${context} · code=0 但无 dash · ${ms}ms`,
        server,
        ms,
      }
    }
    picked.ms = ms
    log(`解锁成功 ${server} qn=${picked.quality} host=${parseHost(picked.videoUrl)} (${ms}ms)`)
    return picked
  } catch (e) {
    const ms = Date.now() - t0
    log(`请求异常 ${server} (${ms}ms)：${e.message}`)
    return {
      success: false,
      message: e.message || '网络异常',
      diagnostic: `${context} · 卡在=请求服务器 · ${ms}ms`,
      server,
      ms,
    }
  }
}

async function tryProxyFallback(aid, cid, qn) {
  const proxy = trimSlash(s.proxyServer)
  if (!proxy) return null
  for (const area of ['', 'cn', 'hk', 'tw']) {
    try {
      let url = `${proxy}/x/player/playurl?avid=${aid}&cid=${cid}&qn=${qn}&type=&otype=json&fourk=1&fnver=0&fnval=4048`
      if (area) url += `&area=${area}`
      const resp = await fetch(url, {
        headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://www.bilibili.com/' },
        timeout: Math.min(getTimeoutMs(), 12000),
      })
      if (!resp.ok) continue
      const root = JSON.parse(await resp.text())
      if (root?.code !== 0) continue
      const picked = selectUnlockResult(root, false, `${proxy}${area ? ` [${area}]` : ''}`)
      if (picked) return picked
    } catch (e) {
      log(`代理回退失败（${area || '默认'}）：${e.message}`)
    }
  }
  return null
}

async function requestUnlockCore(opts) {
  const { isPgc, bvid, aid, cid, epId, seasonId, qn, iic } = opts
  const primary = getPrimaryServer()
  const backup = getBackupServer()
  const apiPath = isPgc ? 'api/bzview3' : 'api/bzview2'

  let targetUrl = ''
  if (isPgc) {
    const qp = new URLSearchParams({
      fnver: '0',
      fnval: '4048',
      ep_id: String(epId || ''),
      season_id: String(seasonId || ''),
      cid: String(cid || ''),
      qn: String(qn),
    })
    targetUrl = `https://api.bilibili.com/ogv/player/playview?${qp.toString()}`
  } else {
    const signed = await signWbiQuery({
      avid: aid > 0 ? String(aid) : '0',
      bvid: String(bvid || ''),
      cid: String(cid || ''),
      qn: String(qn),
      fnver: '0',
      fnval: '4048',
      fourk: '1',
      from_client: 'BROWSER',
      is_main_page: 'true',
    })
    targetUrl = `https://api.bilibili.com/x/player/wbi/playurl?${signed}`
  }

  const context = isPgc
    ? `pgc ep=${epId} season=${seasonId} cid=${cid} qn=${qn}`
    : `ugc ${bvid} cid=${cid} qn=${qn}`

  const isPrimaryBilihelper = /bilihelper\.cv/i.test(primary)
  const { ui, richUi, cookieForServer } = await buildUiPair()
  const cookieKeys = listCookieKeys(cookieForServer)
  log(`转发 cookie 字段：${cookieKeys.length ? cookieKeys.join(',') : '空'}`)
  let first = null

  if (!isPrimaryBilihelper) {
    if (apiPath === 'api/bzview2') {
      registerPrimaryInBackground(primary, ui)
    }
    const body = { ui, url: targetUrl }
    first = await sendUnlockPost(primary, apiPath, body, false, context)
    if (first.success) return first
  }

  if (s.useBackup && backup && (isPrimaryBilihelper || backup !== primary)) {
    // 与 Bili.Copilot SendToServerAsync 一致：开启 shareToBackup 时发送 richUi，否则退回匿名请求
    const share = !!s.shareToBackup
    const backupBody = share
      ? { ui: richUi, url: targetUrl, body: '', iic: !!iic }
      : { ui: {}, url: targetUrl, body: '', iic: !!iic }
    const second = await sendUnlockPost(backup, apiPath, backupBody, true, `${context} [${share ? '备用' : '备用匿名'}]`)
    if (second.success) return second
    if (!first) first = second
    else {
      first.diagnostic = `${first.diagnostic} | 备用：${second.message}`
    }
  }

  if (!isPgc && aid > 0 && cid && trimSlash(s.proxyServer)) {
    const proxied = await tryProxyFallback(aid, cid, qn)
    if (proxied) return proxied
  }

  return first || { success: false, message: '无可用解析源', diagnostic: context, server: primary, ms: 0 }
}

async function resolveWithLadder(opts) {
  const { isPgc, bvid, aid, cid, epId, seasonId, currentQn, title, author, cover, iic, force } = opts
  const id = isPgc ? String(epId || seasonId) : String(bvid || aid)
  const ladder = buildLadder(currentQn, isPgc)
  const cacheKey = `${isPgc ? 'pgc' : 'ugc'}|${id}|${cid}|${s.preference}|${s.audioPref}|${getPrimaryServer()}|${s.useBackup ? getBackupServer() : ''}`

  if (!force) {
    const cached = unlockCache.get(cacheKey)
    if (cached && Date.now() - cached.at < cached.ttl) {
      return cached.result
    }
    if (unlockInFlight.has(cacheKey)) {
      return unlockInFlight.get(cacheKey)
    }
  }

  const task = (async () => {
    if (!force && !takeBudget(id, cid)) {
      return {
        success: false,
        message: '本地额度保护（同视频一分钟内请求过多，稍后再试）',
        diagnostic: 'rate-limit',
        server: '',
        requestedQn: ladder[0] || 0,
      }
    }

    const fullHd = s.preference === 'hd60'
    let best = null
    for (const qn of ladder) {
      if (best?.success && qn !== 112) break
      const res = await requestUnlockCore({ isPgc, bvid, aid, cid, epId, seasonId, qn, iic })
      if (res.success && (!fullHd || res.quality === 116 || res.quality === 112)) {
        best = res
        break
      }
      if (!best?.success || (res.success && res.quality > best.quality)) {
        best = res
      }
    }

    const requestedQn = ladder[0] || 0
    const finalRes = best || { success: false, message: '无可请求档位', diagnostic: '', server: '', ms: 0 }
    finalRes.requestedQn = requestedQn
    finalRes.downgraded = !!(finalRes.success && requestedQn > 0 && finalRes.quality > 0 && finalRes.quality < requestedQn)

    unlockCache.set(cacheKey, {
      result: finalRes,
      at: Date.now(),
      ttl: finalRes.success ? SUCCESS_TTL_MS : FAILURE_TTL_MS,
    })

    recordHistory({
      ok: finalRes.success,
      pgc: isPgc,
      id,
      bvid: isPgc ? `ep${epId || seasonId}` : (bvid || String(aid)),
      title,
      author,
      cover,
      rq: requestedQn,
      uq: finalRes.success ? finalRes.quality : 0,
      srv: finalRes.server || '',
      err: finalRes.success ? '' : finalRes.message,
      diag: finalRes.downgraded
        ? `请求 qn=${requestedQn} → 实际 qn=${finalRes.quality}（片源/账号上限）`
        : (finalRes.diagnostic || ''),
      ms: finalRes.ms || 0,
      url: isPgc
        ? (epId ? `https://www.bilibili.com/bangumi/play/ep${epId}` : '')
        : (bvid ? `https://www.bilibili.com/video/${bvid}` : ''),
    })

    return finalRes
  })()

  unlockInFlight.set(cacheKey, task)
  try {
    return await task
  } finally {
    if (unlockInFlight.get(cacheKey) === task) unlockInFlight.delete(cacheKey)
  }
}

// ---------------- 合并解锁 DASH 到 App 响应 ----------------

function stripRestrictions(obj) {
  if (!obj || typeof obj !== 'object') return obj
  if (Array.isArray(obj)) {
    for (const item of obj) stripRestrictions(item)
    return obj
  }
  if (obj.need_login === true) delete obj.need_login
  if (obj.need_vip === true) delete obj.need_vip
  for (const k of Object.keys(obj)) {
    if (obj[k] && typeof obj[k] === 'object') stripRestrictions(obj[k])
  }
  return obj
}

function normalizeVideoTrack(item, isBackup) {
  const url = pickMediaUrl(item, isBackup)
  if (!url) return null
  const out = { ...item }
  if (isNodeBoundUrl(url)) {
    out.baseUrl = url
    out.base_url = url
  } else {
    out.baseUrl = url
    out.base_url = url
    const backups = collectCandidateUrls(item, isBackup).filter(u => u !== url)
    out.backupUrl = backups
    out.backup_url = backups
  }
  return out
}

function mergeDash(origDash, unlockDash, isBackup) {
  const merged = origDash ? { ...origDash } : { ...unlockDash }
  const origVideos = Array.isArray(origDash?.video) ? origDash.video : []
  const newVideos = Array.isArray(unlockDash?.video)
    ? unlockDash.video.map(v => normalizeVideoTrack(v, isBackup)).filter(Boolean)
    : []

  if (newVideos.length) {
    const keyOf = v => `${Number(v.id) || 0}|${String(v.codecs || '').split('.')[0]}`
    const map = new Map()
    for (const v of origVideos) map.set(keyOf(v), v)
    for (const v of newVideos) {
      // 同一 id+编码优先用解锁后的新地址
      map.set(keyOf(v), v)
    }
    merged.video = [...map.values()].sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0) || (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0))
  }

  const origAudios = Array.isArray(origDash?.audio) ? origDash.audio : []
  const newAudios = Array.isArray(unlockDash?.audio)
    ? unlockDash.audio.map(a => normalizeVideoTrack(a, isBackup)).filter(Boolean)
    : []
  if (newAudios.length) {
    const amap = new Map()
    for (const a of origAudios) amap.set(String(a.id || ''), a)
    for (const a of newAudios) amap.set(String(a.id || ''), a)
    merged.audio = [...amap.values()].sort((a, b) => audioRank(Number(b.id) || 0, s.audioPref) - audioRank(Number(a.id) || 0, s.audioPref))
  }

  if (unlockDash?.flac?.audio) merged.flac = unlockDash.flac
  if (unlockDash?.dolby?.audio) merged.dolby = unlockDash.dolby
  return merged
}

function mergeContainer(origBox, unlockRes) {
  if (!origBox || typeof origBox !== 'object') return origBox
  const unlockBox = unlockRes.raw?.data || unlockRes.raw?.result?.video_info || unlockRes.raw?.result || {}
  const origDash = origBox.dash || null
  const mergedDash = mergeDash(origDash, unlockRes.dash, unlockRes.isBackup)
  const out = { ...origBox, dash: mergedDash }

  // 合并清晰度描述列表（避免 UI 里选不到 4K / 1080P60 / 杜比）
  const qSet = new Set([...(Array.isArray(origBox.accept_quality) ? origBox.accept_quality : []), ...(Array.isArray(unlockBox.accept_quality) ? unlockBox.accept_quality : [])])
  for (const v of mergedDash.video || []) {
    if (Number(v.id) > 0) qSet.add(Number(v.id))
  }
  const acceptQuality = [...qSet].sort((a, b) => b - a)
  if (acceptQuality.length) {
    out.accept_quality = acceptQuality
    out.accept_description = acceptQuality.map(q => formatQuality(q))
  }
  if (Array.isArray(unlockBox.support_formats) && unlockBox.support_formats.length) {
    const fmap = new Map()
    for (const f of origBox.support_formats || []) fmap.set(Number(f.quality), f)
    for (const f of unlockBox.support_formats) fmap.set(Number(f.quality), f)
    out.support_formats = [...fmap.values()].sort((a, b) => (Number(b.quality) || 0) - (Number(a.quality) || 0))
  }
  if (unlockRes.quality > (Number(origBox.quality) || 0)) {
    out.quality = unlockRes.quality
  }
  return stripRestrictions(out)
}

function needUnlock(origDash, isPgc) {
  if (!s.onlyWhenLocked) return true
  const maxOrig = maxQualityInDash(origDash)
  if (maxOrig <= 0) return true
  if (s.preference === 'hd60') return maxOrig < 112
  return isPgc ? maxOrig < 120 : maxOrig < 116
}

// ---------------- 拦截 App 的 playurl / playview 响应（先画质解锁，后转 HDR） ----------------

lilite.api.response(/^\/x\/player\/(wbi\/)?playurl/, async (json, req) => {
  if (!s.enabled || !json || json.code !== 0 || !json.data) return json
  const q = req?.query || {}
  const bvid = String(q.bvid || '')
  const aid = Number(q.avid || q.aid || 0)
  const cid = String(q.cid || '')
  const origDash = json.data.dash || null
  const origMax = maxQualityInDash(origDash)

  if (!cid || (!bvid && !aid)) return json
  if (!needUnlock(origDash, false)) {
    lastVideoStatus = {
      at: Date.now(),
      isPgc: false,
      title: idCache.get(bvid || String(aid))?.title || bvid,
      bvid: bvid || String(aid),
      cid,
      origMax,
      skipped: true,
      result: { success: true, quality: origMax, server: '原画质已足够' },
    }
    finishUnlockOrder(origMax, true, '原画质已达标').catch(() => {})
    return json
  }

  // 仅在缺失 bvid 或 aid 时同步查 view，避免浪费 3 秒窗口
  let meta = idCache.get(bvid) || idCache.get(String(aid)) || null
  if (!meta && (!bvid || !aid)) {
    meta = await resolveVideoMeta(bvid || String(aid))
  } else if (!meta && bvid) {
    resolveVideoMeta(bvid).catch(() => {})
  }
  const useBvid = meta?.bvid || bvid
  const useAid = meta?.aid || aid
  const useTitle = meta?.title || useBvid || String(useAid)

  // 步骤 ①：严格先解锁画质（先暂关 SDR 转 HDR）
  beginUnlockOrder('正在解锁画质，完成后开启 SDR 转 HDR')

  const unlockPromise = resolveWithLadder({
    isPgc: false,
    bvid: useBvid,
    aid: useAid,
    cid,
    currentQn: Number(q.qn) || origMax || 80,
    title: useTitle,
    author: meta?.author || '',
    cover: meta?.cover || '',
    iic: false,
    force: false,
  })

  // 避开轻哩 api.response 3 秒硬超时
  const race = await waitWithTimeout(unlockPromise, API_RESPONSE_WAIT_MS)
  if (race.timedOut) {
    log(`解锁超过 ${API_RESPONSE_WAIT_MS}ms，先放行起播并在后台完成`)
    lastVideoStatus = {
      at: Date.now(),
      isPgc: false,
      title: useTitle,
      bvid: useBvid,
      cid,
      origMax,
      pending: true,
      result: { success: false, message: '后台解锁中…' },
    }
    unlockPromise.then(async res => {
      lastVideoStatus = {
        at: Date.now(),
        isPgc: false,
        title: idCache.get(useBvid)?.title || useTitle,
        bvid: useBvid,
        cid,
        origMax,
        result: res,
      }
      if (res.success && res.quality > origMax) {
        await maybeReloadAfterSlowUnlock({ isPgc: false, id: useBvid || String(useAid), bvid: useBvid, cid }, res)
        await finishUnlockOrder(res.quality, true, '后台画质解锁完成')
      } else {
        await finishUnlockOrder(origMax, false, res.message || '解锁未提升画质')
      }
    }).catch(() => {})
    return json
  }

  const res = race.value
  if (!res) return json

  lastVideoStatus = {
    at: Date.now(),
    isPgc: false,
    title: idCache.get(useBvid)?.title || useTitle,
    bvid: useBvid,
    cid,
    origMax,
    result: res,
  }

  if (!res.success || res.quality <= origMax) {
    const reached = res.success && res.quality === origMax
    finishUnlockOrder(origMax, reached, reached ? '画质已达标' : (res.message || '解锁失败')).catch(() => {})
    return json
  }

  const next = { ...json, data: mergeContainer(json.data, res) }
  // 步骤 ②：画质解锁成功 → 再联动开启 SDR 转 HDR（原生 HDR/杜比会自动跳过）
  finishUnlockOrder(res.quality, true, '画质解锁成功').catch(() => {})
  return next
})

lilite.api.response(/^\/(ogv\/player\/playview|pgc\/player\/web\/(v2\/)?playurl)/, async (json, req) => {
  if (!s.enabled || !s.unlockPgc || !json) return json
  const q = req?.query || {}
  const epId = String(q.ep_id || q.epId || '')
  const seasonId = String(q.season_id || q.seasonId || '')
  const cid = String(q.cid || '')
  if (!cid || (!epId && !seasonId)) return json

  const rawText = (() => { try { return JSON.stringify(json) } catch { return '' } })()
  const iic = rawText.includes('AreaLimitPanel')

  const origBox = json.result?.video_info || json.result || json.data || null
  const origDash = origBox?.dash || null
  const origMax = maxQualityInDash(origDash)
  if (!iic && !needUnlock(origDash, true)) {
    finishUnlockOrder(origMax, true, '番剧原画质已达标').catch(() => {})
    return json
  }

  beginUnlockOrder('正在解锁番剧画质，完成后开启 SDR 转 HDR')

  const unlockPromise = resolveWithLadder({
    isPgc: true,
    epId,
    seasonId,
    cid,
    currentQn: Number(q.qn) || origMax || 127,
    title: `番剧 ep${epId || seasonId}`,
    author: '番剧/影视',
    cover: '',
    iic,
    force: false,
  })

  const race = await waitWithTimeout(unlockPromise, API_RESPONSE_WAIT_MS)
  if (race.timedOut) {
    log(`番剧解锁超过 ${API_RESPONSE_WAIT_MS}ms，先放行并在后台完成`)
    unlockPromise.then(async res => {
      lastVideoStatus = {
        at: Date.now(),
        isPgc: true,
        title: `番剧 ep${epId || seasonId}`,
        bvid: `ep${epId || seasonId}`,
        cid,
        origMax,
        result: res,
      }
      if (res.success && (iic || res.quality > origMax)) {
        await maybeReloadAfterSlowUnlock({ isPgc: true, id: epId || seasonId, epId, cid }, res)
        await finishUnlockOrder(res.quality, true, '番剧后台解锁完成')
      } else {
        await finishUnlockOrder(origMax, false, res.message || '番剧解锁未提升')
      }
    }).catch(() => {})
    return json
  }

  const res = race.value
  if (!res) return json

  lastVideoStatus = {
    at: Date.now(),
    isPgc: true,
    title: `番剧 ep${epId || seasonId}`,
    bvid: `ep${epId || seasonId}`,
    cid,
    origMax,
    result: res,
  }

  if (!res.success || (!iic && res.quality <= origMax)) {
    const reached = res.success && res.quality === origMax
    finishUnlockOrder(origMax, reached, reached ? '番剧画质已达标' : (res.message || '番剧解锁失败')).catch(() => {})
    return json
  }
  const next = { ...json }
  if (next.result?.video_info) {
    next.result = { ...next.result, video_info: mergeContainer(next.result.video_info, res) }
  } else if (next.result) {
    next.result = mergeContainer(next.result, res)
  } else if (next.data) {
    next.data = mergeContainer(next.data, res)
  }
  stripRestrictions(next)
  finishUnlockOrder(res.quality, true, '番剧画质解锁成功').catch(() => {})
  return next
})

// 播放事件兜底：切到已缓存或原生高画质视频时也按实际画质校对 SDR 转 HDR 与插帧
lilite.player.on('quality', (video, state) => {
  if (!s.enabled) return
  if (hdrState.stage === 'waiting') return
  const qn = Number(state?.quality) || 0
  if (s.autoSdrToHdr && qn > 0 && s.skipHdrOnNative && NATIVE_HDR_QUALITIES.has(qn)) {
    setAppHdr(false, `当前播放原生 ${formatQuality(qn)}，跳过 SDR 转 HDR`, 'skipped_native').catch(() => {})
  }
  if (s.autoFillFrames && qn > 0) {
    applyFillFramesPolicy(qn, true, '播放画质变更').catch(() => {})
  }
})

// ---------------- 调试工具：视频菜单 / 播放器按钮 ----------------

async function runDiagnosticForVideo(video, state) {
  const bvid = video?.bvid || state?.bvid || ''
  const epId = state?.epId || 0
  const seasonId = state?.seasonId || 0
  let cid = Number(video?.cid || state?.cid || 0)
  let aid = Number(video?.aid || state?.aid || 0)
  let title = video?.title || bvid
  let author = video?.owner?.name || ''
  let cover = video?.cover || ''

  if (!epId && bvid && (!cid || !aid)) {
    const meta = await resolveVideoMeta(bvid)
    cid = cid || meta.cid || 0
    aid = aid || meta.aid || 0
    title = title || meta.title
    author = author || meta.author
    cover = cover || meta.cover
  }

  if (!cid) {
    lilite.toast('未能获取分 P cid')
    return
  }

  lilite.toast('正在测试画质解锁…')
  const res = await resolveWithLadder({
    isPgc: epId > 0,
    bvid,
    aid,
    cid: String(cid),
    epId: String(epId || ''),
    seasonId: String(seasonId || ''),
    currentQn: 120,
    title,
    author,
    cover,
    iic: false,
    force: true,
  })

  lastVideoStatus = {
    at: Date.now(),
    isPgc: epId > 0,
    title,
    bvid: epId > 0 ? `ep${epId}` : bvid,
    cid: String(cid),
    origMax: Number(state?.quality || 0),
    result: res,
  }
  await finishUnlockOrder(res.quality || state?.quality || 0, !!res.success, '手动测试')

  await lilite.sheet('画质解锁测试', () => {
    if (!res.success) {
      return [
        { stats: [{ title: '结果', value: '失败', symbol: 'xmark.circle.fill', color: 'red' }, { title: '耗时', value: `${res.ms || 0} ms`, symbol: 'clock' }] },
        { header: '失败详情' },
        { title: '解析源', value: res.server || '无', symbol: 'server.rack' },
        { title: '原因', subtitle: res.message || '未知', symbol: 'exclamationmark.triangle.fill', color: 'orange' },
        res.diagnostic ? { code: res.diagnostic } : null,
      ]
    }
    return [
      {
        stats: [
          { title: '实际画质', value: formatQuality(res.quality), symbol: 'sparkles', color: 'pink' },
          { title: '目标画质', value: formatQuality(res.requestedQn), symbol: 'target' },
          { title: '耗时', value: `${res.ms || 0} ms`, symbol: 'clock' },
        ],
      },
      { header: '轨道参数' },
      { title: '分辨率', value: res.width && res.height ? `${res.width} × ${res.height}` : '未知', symbol: 'aspectratio' },
      { title: '视频编码', value: describeCodec(res.codecs), symbol: 'film' },
      { title: '视频码率', value: res.bandwidth ? `${Math.round(res.bandwidth / 1000)} Kbps` : '未知', symbol: 'speedometer' },
      { title: '视频节点', value: parseHost(res.videoUrl) || '无', symbol: 'network' },
      { title: '最佳音轨', value: res.audio ? `${formatAudio(res.audio.id)} · ${describeCodec(res.audio.codecs)}` : '无', symbol: 'waveform' },
      { title: '解析源', value: res.server || '未知', symbol: 'server.rack' },
      res.downgraded ? { text: `**提示**：请求 ${formatQuality(res.requestedQn)}，实际拿到 ${formatQuality(res.quality)}（片源上限或解析账号权限限制）。` } : null,
    ]
  })
}

lilite.menu.video('测试画质解锁', video => runDiagnosticForVideo(video, null), { symbol: 'sparkles' })

lilite.player.button('解锁详情', async (video, state) => {
  await Promise.all([readAppHdrValue(true), readAppFillValue(true), readAppForce120()])
  await lilite.sheet('画质解锁 · HDR · 插帧', () => {
    const info = lastVideoStatus
    const matched = info && ((video?.bvid && info.bvid === video.bvid) || (state?.epId && info.bvid === `ep${state.epId}`))
    return [
      {
        stats: [
          { title: '① 解锁', value: matched ? (info.pending ? '解锁中' : (info.result.success ? formatQuality(info.result.quality) : '失败')) : '未触发', symbol: 'sparkles', color: matched && info.result.success ? 'green' : 'gray' },
          { title: '② 转HDR', value: formatHdrStageLabel(), symbol: 'sun.max.fill', color: hdrState.stage === 'enabled' ? 'orange' : 'gray' },
          { title: '③ 插帧', value: formatFillStageLabel(), symbol: 'waveform.path.ecg', color: fillState.appValue ? 'teal' : 'gray' },
        ],
      },
      matched && [
        { header: '① 画质解锁' },
        { title: '原最高画质', value: formatQuality(info.origMax), symbol: 'film' },
        { title: '解锁结果', value: info.result.success ? formatQuality(info.result.quality) : (info.result.message || '失败'), symbol: info.result.success ? 'checkmark.circle.fill' : 'xmark.circle.fill', color: info.result.success ? 'green' : 'red' },
        { title: '解析源', value: info.result.server || '无', symbol: 'server.rack' },
        info.result.audio ? { title: '音轨', value: formatAudio(info.result.audio.id), symbol: 'waveform' } : null,
      ],
      { header: '②③ 应用原生画质增强' },
      { title: 'SDR 转 HDR', value: hdrState.appValue === true ? '已开启' : (hdrState.appValue === false ? '已关闭' : '未知'), subtitle: hdrState.reason || '尚未执行', symbol: 'sun.max.fill', color: hdrState.appValue ? 'orange' : 'gray' },
      { title: '补帧 / 插帧', value: fillState.appValue === true ? '已开启' : (fillState.appValue === false ? '已关闭' : '未知'), subtitle: `${s.fillFramesOnHighQuality ? '高画质依旧允许' : '高画质自动关闭'}${fillState.force120 ? ' · 120Hz' : ''} · ${fillState.reason}`, symbol: 'waveform.path.ecg', color: fillState.appValue ? 'teal' : 'gray' },
      { header: '操作' },
      {
        button: '按顺序执行：解锁 → HDR · 插帧',
        primary: true,
        symbol: 'arrow.clockwise',
        action: async () => {
          beginUnlockOrder('手动重新执行：等待画质解锁')
          await runDiagnosticForVideo(video, state)
        },
      },
      {
        buttons: [
          {
            title: hdrState.appValue ? '关 HDR' : '开 HDR',
            symbol: 'sun.max.fill',
            action: async () => {
              await setAppHdr(!hdrState.appValue, '手动切换', !hdrState.appValue ? 'enabled' : 'disabled')
            },
          },
          {
            title: fillState.appValue ? '关插帧' : '开插帧',
            symbol: 'waveform.path.ecg',
            action: async () => {
              await setAppFill(!fillState.appValue, '手动切换', !fillState.appValue ? 'enabled' : 'disabled')
            },
          },
          { title: '重载', symbol: 'play.circle', action: () => lilite.player.reload() },
        ],
      },
    ]
  })
}, { symbol: 'sparkles' })

// ---------------- 纯 JS 二维码生成（ISO/IEC 18004, Byte, ECC M, V1-V10） ----------------

const QR_ALIGN = [
  null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
]
const QR_BLOCKS_M = [
  null,
  [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44],
]
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
;(function initGf() {
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
})()

function gfMul(a, b) {
  return a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0
}

function rsEncode(data, ecLen) {
  let gen = [1]
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0)
    const root = GF_EXP[i]
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j]
      next[j + 1] ^= gfMul(gen[j], root)
    }
    gen = next
  }
  const buf = new Uint8Array(data.length + ecLen)
  buf.set(data, 0)
  for (let i = 0; i < data.length; i++) {
    const coef = buf[i]
    if (!coef) continue
    for (let j = 1; j < gen.length; j++) buf[i + j] ^= gfMul(gen[j], coef)
  }
  return Array.from(buf.slice(data.length))
}

function utf8Bytes(str) {
  const out = []
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i)
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f))
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i)
      c = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff))
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
    }
  }
  return out
}

function bchFormatBits(eccBits, maskId) {
  const data = (eccBits << 3) | maskId
  let d = data << 10
  for (let i = 14; i >= 10; i--) if ((d >> i) & 1) d ^= 0x537 << (i - 10)
  return ((data << 10) | d) ^ 0x5412
}

function bchVersionBits(ver) {
  let d = ver << 12
  for (let i = 17; i >= 12; i--) if ((d >> i) & 1) d ^= 0x1f25 << (i - 12)
  return (ver << 12) | d
}

function makeQrData(text, px = 220) {
  const bytes = utf8Bytes(String(text))
  let ver = 0
  for (let v = 1; v <= 10; v++) {
    const [, g1, d1, g2, d2] = QR_BLOCKS_M[v]
    const dataCw = g1 * d1 + g2 * d2
    const headerBits = 4 + (v <= 9 ? 8 : 16)
    if (headerBits + bytes.length * 8 <= dataCw * 8) { ver = v; break }
  }
  if (!ver) return ''
  const [ecLen, g1, d1, g2, d2] = QR_BLOCKS_M[ver]
  const dataCw = g1 * d1 + g2 * d2
  const bits = []
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1) }
  push(0b0100, 4)
  push(bytes.length, ver <= 9 ? 8 : 16)
  for (const b of bytes) push(b, 8)
  push(0, Math.min(4, dataCw * 8 - bits.length))
  while (bits.length % 8) bits.push(0)
  const cw = []
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]; cw.push(v)
  }
  for (let i = 0; cw.length < dataCw; i++) cw.push((i & 1) ? 0x11 : 0xec)
  const dataBlocks = [], ecBlocks = []
  let offset = 0
  for (let i = 0; i < g1; i++) { const b = cw.slice(offset, offset + d1); offset += d1; dataBlocks.push(b); ecBlocks.push(rsEncode(b, ecLen)) }
  for (let i = 0; i < g2; i++) { const b = cw.slice(offset, offset + d2); offset += d2; dataBlocks.push(b); ecBlocks.push(rsEncode(b, ecLen)) }
  const finalCw = []
  const maxData = Math.max(d1, d2)
  for (let i = 0; i < maxData; i++) for (const b of dataBlocks) if (i < b.length) finalCw.push(b[i])
  for (let i = 0; i < ecLen; i++) for (const b of ecBlocks) finalCw.push(b[i])

  const size = ver * 4 + 17
  const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1))
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size))
  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) { grid[r][c] = val ? 1 : 0; isFunc[r][c] = 1 }
  }
  const drawFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6
        const border = r === 0 || r === 6 || c === 0 || c === 6
        const center = r >= 2 && r <= 4 && c >= 2 && c <= 4
        setFunc(r0 + r, c0 + c, inside && (border || center))
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)
  const centers = QR_ALIGN[ver]
  for (const ar of centers) {
    for (const ac of centers) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setFunc(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1)
    }
  }
  for (let i = 8; i < size - 8; i++) { setFunc(6, i, (i & 1) === 0); setFunc(i, 6, (i & 1) === 0) }
  setFunc(size - 8, 8, 1)
  for (let i = 0; i <= 8; i++) { if (!isFunc[8][i]) setFunc(8, i, 0); if (!isFunc[i][8]) setFunc(i, 8, 0) }
  for (let i = 0; i < 8; i++) if (!isFunc[8][size - 1 - i]) setFunc(8, size - 1 - i, 0)
  for (let i = 0; i < 7; i++) if (!isFunc[size - 1 - i][8]) setFunc(size - 1 - i, 8, 0)
  if (ver >= 7) {
    const vb = bchVersionBits(ver)
    for (let i = 0; i < 18; i++) {
      const bit = (vb >> i) & 1
      const a = size - 11 + (i % 3), b = Math.floor(i / 3)
      setFunc(a, b, bit); setFunc(b, a, bit)
    }
  }
  const stream = []
  for (const b of finalCw) for (let i = 7; i >= 0; i--) stream.push((b >> i) & 1)
  let idx = 0, up = true
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5
    for (let step = 0; step < size; step++) {
      const row = up ? size - 1 - step : step
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc
        if (!isFunc[row][c]) grid[row][c] = idx < stream.length ? stream[idx++] : 0
      }
    }
    up = !up
  }
  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ]
  const applyFormat = (m, maskId) => {
    const f = bchFormatBits(0b00, maskId)
    for (let i = 0; i <= 5; i++) m[8][i] = (f >> (14 - i)) & 1
    m[8][7] = (f >> 8) & 1
    m[8][8] = (f >> 7) & 1
    m[7][8] = (f >> 6) & 1
    for (let i = 0; i <= 5; i++) m[5 - i][8] = (f >> (5 - i)) & 1
    for (let i = 0; i <= 6; i++) m[size - 1 - i][8] = (f >> (14 - i)) & 1
    for (let i = 0; i <= 7; i++) m[8][size - 8 + i] = (f >> (7 - i)) & 1
  }
  const penalty = m => {
    let sc = 0, dark = 0
    for (let r = 0; r < size; r++) {
      let run = 1
      for (let c = 1; c < size; c++) { if (m[r][c] === m[r][c - 1]) run++; else { if (run >= 5) sc += 3 + (run - 5); run = 1 } }
      if (run >= 5) sc += 3 + (run - 5)
    }
    for (let c = 0; c < size; c++) {
      let run = 1
      for (let r = 1; r < size; r++) { if (m[r][c] === m[r - 1][c]) run++; else { if (run >= 5) sc += 3 + (run - 5); run = 1 } }
      if (run >= 5) sc += 3 + (run - 5)
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = m[r][c]
        if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) sc += 3
      }
    }
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += m[r][c]
    sc += Math.floor(Math.abs(dark * 100 / (size * size) - 50) / 5) * 10
    return sc
  }
  let best = null, bestSc = Infinity
  for (let mk = 0; mk < 8; mk++) {
    const m = grid.map(row => new Int8Array(row))
    const fn = maskFns[mk]
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!isFunc[r][c] && fn(r, c)) m[r][c] ^= 1
    applyFormat(m, mk)
    const sc = penalty(m)
    if (sc < bestSc) { bestSc = sc; best = m }
  }
  const paths = []
  const rows = []
  for (let r = 0; r < size; r++) {
    let row = ''
    for (let c = 0; c < size; c++) {
      if (best[r][c]) {
        paths.push(`M${c},${r}h1v1h-1z`)
        row += '1'
      } else {
        row += '0'
      }
    }
    rows.push(row)
  }
  const vb = size + 8
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${vb} ${vb}" width="${px}" height="${px}" shape-rendering="crispEdges" style="background:#fff;border-radius:12px;display:block;pointer-events:none"><path d="${paths.join('')}" fill="#000"/></svg>`
  return { size, svg, rows }
}

// ---------------- B站 网页扫码登录（独立获取 Cookie） ----------------

const AUTH_COOKIE_KEYS = ['DedeUserID', 'DedeUserID__ckMd5', 'SESSDATA', 'bili_jct', 'sid', 'buvid3', 'buvid4']

function readSetCookieValues(headers, targetMap) {
  if (!headers) return
  const rawList = []
  try {
    if (typeof headers.getSetCookie === 'function') {
      const arr = headers.getSetCookie()
      if (Array.isArray(arr)) rawList.push(...arr)
    }
  } catch {}
  try {
    if (typeof headers.get === 'function') {
      const sc = headers.get('set-cookie')
      if (sc) rawList.push(sc)
    } else if (typeof headers === 'object') {
      for (const k of Object.keys(headers)) {
        if (k.toLowerCase() === 'set-cookie') {
          const v = headers[k]
          if (Array.isArray(v)) rawList.push(...v)
          else if (v) rawList.push(String(v))
        }
      }
    }
  } catch {}
  for (const line of rawList) {
    // 兼容逗号拼接的多条 Set-Cookie（避开 Expires=Tue, 29 Dec ... 中的逗号）
    for (const part of String(line).split(/,(?=\s*[A-Za-z0-9_.-]+=)/)) {
      const first = part.split(';')[0] || ''
      const eq = first.indexOf('=')
      if (eq <= 0) continue
      const k = first.slice(0, eq).trim()
      const v = first.slice(eq + 1).trim()
      if (k && v && !/^deleted$/i.test(v)) targetMap.set(k, v)
    }
  }
}

function readUrlCookies(url, targetMap) {
  if (!url) return
  try {
    const u = new URL(url)
    for (const k of AUTH_COOKIE_KEYS) {
      const v = u.searchParams.get(k)
      if (v) targetMap.set(k, v)
    }
  } catch {}
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function buildQrHtml(qrData) {
  const rowsJson = JSON.stringify(qrData.rows)
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no"><style>
  *{box-sizing:border-box;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;padding:0;background:transparent;font-family:-apple-system,system-ui,sans-serif;color:var(--lilite-text)}
  .wrap{display:flex;flex-direction:column;align-items:center;padding:8px 0 4px;gap:10px}
  .qr-card{position:relative;padding:6px;background:#fff;border-radius:16px;box-shadow:0 3px 14px rgba(0,0,0,.12);transition:transform .18s ease,box-shadow .18s ease;overflow:hidden;touch-action:none}
  .qr-card.holding{transform:scale(.95);box-shadow:0 1px 6px rgba(0,0,0,.18)}
  .qr-bar{position:absolute;left:0;bottom:0;height:4px;width:0;background:var(--lilite-accent,#fb7299);transition:width 0s linear}
  .qr-card.holding .qr-bar{width:100%;transition:width .5s linear}
  .hint{font-size:12px;color:var(--lilite-secondary,#8e8e93);text-align:center;line-height:1.4}
  .save-btn{border:1px solid var(--lilite-separator,rgba(128,128,128,.28));background:var(--lilite-card,rgba(128,128,128,.1));color:var(--lilite-text);font-size:13px;font-weight:500;padding:8px 16px;border-radius:999px;min-height:36px}
  .save-btn:active{opacity:.65}
  </style></head><body><div class="wrap">
  <div id="qr" class="qr-card">${qrData.svg}<div class="qr-bar"></div></div>
  <div id="hint" class="hint">长按二维码 0.5 秒 · 交给 App 内确认登录</div>
  <button id="save" class="save-btn" type="button">保存二维码到相册</button>
  </div><script>
  const qr = document.getElementById('qr');
  const hint = document.getElementById('hint');
  const save = document.getElementById('save');
  const rows = ${rowsJson};
  const sz = ${qrData.size};
  let timer = null, startX = 0, startY = 0, fired = false;
  function cancelHold(){
    if (timer) { clearTimeout(timer); timer = null; }
    qr.classList.remove('holding');
    if (!fired) hint.textContent = '长按二维码 0.5 秒 · 交给 App 内确认登录';
  }
  function beginHold(x, y){
    fired = false;
    startX = x; startY = y;
    qr.classList.add('holding');
    hint.textContent = '继续按住，即将打开确认登录…';
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      fired = true;
      timer = null;
      qr.classList.remove('holding');
      hint.textContent = '已交给 App 打开确认登录';
      try { await window.lilite.post({ action: 'longPressQr' }); } catch {}
    }, 500);
  }
  qr.addEventListener('contextmenu', e => e.preventDefault());
  qr.addEventListener('touchstart', e => {
    const t = e.touches && e.touches[0];
    if (t) beginHold(t.clientX, t.clientY);
  }, { passive: true });
  qr.addEventListener('touchmove', e => {
    const t = e.touches && e.touches[0];
    if (t && (Math.abs(t.clientX - startX) > 12 || Math.abs(t.clientY - startY) > 12)) cancelHold();
  }, { passive: true });
  qr.addEventListener('touchend', cancelHold, { passive: true });
  qr.addEventListener('touchcancel', cancelHold, { passive: true });
  qr.addEventListener('mousedown', e => beginHold(e.clientX, e.clientY));
  qr.addEventListener('mouseup', cancelHold);
  qr.addEventListener('mouseleave', cancelHold);
  save.addEventListener('click', async () => {
    try {
      const pad = 4, total = sz + pad * 2, scale = Math.max(8, Math.floor(640 / total));
      const cv = document.createElement('canvas');
      cv.width = total * scale; cv.height = total * scale;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.fillStyle = '#000000';
      for (let r = 0; r < sz; r++) {
        const row = rows[r];
        for (let c = 0; c < sz; c++) {
          if (row.charCodeAt(c) === 49) ctx.fillRect((c + pad) * scale, (r + pad) * scale, scale, scale);
        }
      }
      const b64 = cv.toDataURL('image/png').split(',')[1];
      await window.lilite.post({ action: 'saveQr', b64 });
    } catch (err) {
      window.lilite.toast('生成图片失败');
    }
  });
  </script></body></html>`
}

let activeQrPollToken = 0

async function openQrLoginSheet() {
  let qrUrl = ''
  let qrKey = ''
  let qrData = null
  let statusText = '正在申请二维码…'
  let statusColor = 'gray'
  let expired = false
  let done = false
  let closed = false
  let handedOff = false
  let round = 0
  let startedAt = Date.now()
  const myPollToken = ++activeQrPollToken

  const loadQr = async () => {
    round += 1
    const myRound = round
    expired = false
    done = false
    handedOff = false
    startedAt = Date.now()
    statusText = '正在申请二维码…'
    statusColor = 'gray'
    qrData = null
    qrUrl = ''
    qrKey = ''
    try {
      const r = await fetch('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', {
        headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://passport.bilibili.com/' },
        timeout: 12000,
      })
      const json = JSON.parse(await r.text())
      if (myRound !== round) return
      if (json?.code !== 0 || !json?.data?.url || !json?.data?.qrcode_key) {
        statusText = `申请失败：${json?.message || '未知错误'}`
        statusColor = 'red'
        return
      }
      qrUrl = String(json.data.url)
      qrKey = String(json.data.qrcode_key)
      qrData = makeQrData(qrUrl, 210)
      statusText = '等待扫码（有效期约 3 分钟）…'
      statusColor = 'blue'
      log('扫码登录：已生成二维码')
    } catch (e) {
      if (myRound !== round) return
      statusText = `申请失败：${e.message || '网络异常'}`
      statusColor = 'red'
    }
  }

  let sheetHandle = null
  const refreshSheet = () => {
    if (closed) return
    try { sheetHandle?.refresh?.() } catch {}
  }

  const handoffToInApp = (target) => {
    if (!qrUrl) return
    handedOff = true
    try { lilite.device.haptic('medium') } catch {}
    lilite.copy(qrUrl)
    if (target === 'bili') {
      const deep = `bilibili://browser?url=${encodeURIComponent(qrUrl)}`
      lilite.toast('正在打开 B站 App 确认登录…')
      lilite.open(deep)
      log('扫码登录：长按/按钮交给 B站 App 打开')
    } else {
      lilite.toast('已交给轻哩 App 内打开确认登录')
      lilite.open(qrUrl)
      log('扫码登录：长按/按钮交给轻哩 App 内打开')
    }
  }

  const startPollLoop = async () => {
    while (myPollToken === activeQrPollToken && !done) {
      // 如果只是关闭弹窗且未交给 App 打开确认，立刻停止轮询
      if (closed && !handedOff) break
      // 交接给 App/B站 后最多后台轮询 3 分钟，避免无限后台请求
      if (handedOff && Date.now() - startedAt > 180 * 1000) {
        log('扫码登录：后台等待超时（3 分钟），停止轮询')
        break
      }
      const myRound = round
      const myKey = qrKey
      if (!myKey || expired) {
        if (closed) break
        await sleep(800)
        continue
      }
      await sleep(2000)
      if (myPollToken !== activeQrPollToken || done || myRound !== round || !qrKey) continue
      if (closed && !handedOff) break
      try {
        const resp = await fetch(
          `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(myKey)}`,
          {
            headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://passport.bilibili.com/' },
            timeout: 10000,
          }
        )
        const json = JSON.parse(await resp.text())
        if (myPollToken !== activeQrPollToken || myRound !== round) continue
        const data = json?.data || {}
        const code = Number(data.code)
        if (code === 86101) {
          if (statusText !== '等待扫码（有效期约 3 分钟）…') {
            statusText = '等待扫码（有效期约 3 分钟）…'
            statusColor = 'blue'
            refreshSheet()
          }
        } else if (code === 86090) {
          if (statusText !== '已扫码，请在 B站 App 上点击确认登录') {
            statusText = '已扫码，请在 B站 App 上点击确认登录'
            statusColor = 'orange'
            refreshSheet()
          }
        } else if (code === 86038) {
          expired = true
          statusText = '二维码已过期，请点下方「刷新」'
          statusColor = 'red'
          refreshSheet()
        } else if (code === 0) {
          const map = new Map()
          readSetCookieValues(resp.headers, map)
          readUrlCookies(data.url, map)
          if ((!map.has('SESSDATA') || !map.has('bili_jct')) && /^https:\/\//i.test(String(data.url || ''))) {
            try {
              const cdResp = await fetch(String(data.url), {
                headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://www.bilibili.com/' },
                timeout: 10000,
              })
              readSetCookieValues(cdResp.headers, map)
            } catch (e) {
              log(`扫码登录跟随 crossDomain 失败：${e.message}`)
            }
          }
          if (!map.has('buvid3')) {
            const b3 = await getBuvid3()
            if (b3) map.set('buvid3', b3)
          }
          if (!map.has('SESSDATA') || !map.has('bili_jct')) {
            const got = [...map.keys()]
            statusText = `扫码已确认，但未取到 SESSDATA/bili_jct（当前仅拿到：${got.join(', ') || '空'}；可能是 fetch 屏蔽了 Set-Cookie，请改用「导入」）`
            statusColor = 'red'
            expired = true
            log(`扫码登录未提取到完整凭证，字段：${got.join(',') || '空'}`)
            refreshSheet()
            continue
          }
          const cookieStr = [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
          s.cookie = cookieStr
          unlockCache.clear()
          profileCache = null
          wbiCache = null
          done = true
          const keysText = [...map.keys()].join(', ')
          statusText = `登录成功！已保存 Cookie（${keysText}）`
          statusColor = 'green'
          log(`扫码登录成功，保存字段：${keysText}`)
          lilite.toast('扫码登录成功，已保存 Cookie')
          refreshSheet()
          dashPage.refresh()
        } else {
          statusText = `状态异常：${data.message || code}`
          statusColor = 'orange'
          refreshSheet()
        }
      } catch (e) {
        log(`扫码轮询异常：${e.message}`)
      }
    }
  }

  await loadQr()
  sheetHandle = lilite.sheet('扫码登录获取 Cookie', () => [
    qrData
      ? {
          html: buildQrHtml(qrData),
          height: 312,
          onMessage: async msg => {
            if (msg?.action === 'longPressQr') {
              handoffToInApp('inapp')
              return { ok: true }
            }
            if (msg?.action === 'saveQr' && msg.b64) {
              try {
                await lilite.photos.save(base64ToBytes(msg.b64), { name: 'bilibili-login-qr.png' })
                lilite.toast('二维码已存进相册，可在 B站 扫一扫选择')
                return { ok: true }
              } catch (e) {
                lilite.toast('保存失败：' + (e.message || '无相册权限'))
                return { ok: false }
              }
            }
            return { ok: false }
          },
        }
      : { empty: expired ? '二维码已过期' : statusText, symbol: 'qrcode' },
    {
      title: '状态',
      subtitle: statusText,
      symbol: done ? 'checkmark.circle.fill' : (expired ? 'exclamationmark.triangle.fill' : 'qrcode.viewfinder'),
      color: statusColor,
    },
    {
      buttons: [
        qrUrl
          ? { title: 'App 确认', primary: !done, symbol: 'arrow.up.right.square', action: () => handoffToInApp('inapp') }
          : null,
        qrUrl
          ? { title: 'B站打开', symbol: 'qrcode.viewfinder', action: () => handoffToInApp('bili') }
          : null,
        qrUrl
          ? { title: '复制', symbol: 'doc.on.doc', action: () => { lilite.copy(qrUrl); lilite.toast('已复制登录链接') } }
          : null,
        {
          title: '刷新',
          symbol: 'arrow.clockwise',
          action: async () => {
            await loadQr()
            refreshSheet()
          },
        },
      ].filter(Boolean),
    },
    {
      text: '长按二维码会震动提示并把登录地址交给轻哩 App 打开确认（同时复制到剪贴板，且后台会继续轮询 3 分钟）；也可点「保存二维码到相册」后去 B站 App 扫一扫相册识别。轻哩暂未开放把二维码图片直接喂给内置相机扫码器的插件接口。',
    },
  ])
  sheetHandle.finally(() => {
    closed = true
    dashPage.refresh()
  })
  startPollLoop()
  await sheetHandle
}

// ---------------- 管理页：额度 / 同步 / 历史 / 诊断 ----------------

function formatTime(unixSec) {
  if (!unixSec) return '-'
  const d = new Date(unixSec * 1000)
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function buildQuotaText(q) {
  if (!q) return '未查询'
  if (q.unlimited) return '不限次'
  return `${q.used} / ${q.total}`
}

function buildReportText() {
  const list = loadHistory()
  const lines = [
    '=== 轻哩画质解锁诊断报告 ===',
    `导出时间：${new Date().toLocaleString()}`,
    `主服务器：${getPrimaryServer()}`,
    `备用服务器：${s.useBackup ? getBackupServer() : '已关闭'}`,
    `画质偏好：${s.preference === 'hd60' ? '1080P 60帧优先' : '自动最高'}`,
    `记录条数：${list.length}`,
    '',
    '--- 最近解锁记录 ---',
  ]
  for (const it of list.slice(0, 60)) {
    lines.push(`[${formatTime(it.ts)}] [${it.pgc ? '番剧' : '视频'}·${it.ok ? '成功' : '失败'}] ${it.bvid} ${it.title} | 目标:${formatQuality(it.rq)} 实际:${it.uq ? formatQuality(it.uq) : '-'} | ${it.srv || '-'} | ${it.ms || 0}ms`)
    if (it.err) lines.push(`  原因：${it.err}`)
    if (it.diag) lines.push(`  诊断：${it.diag}`)
  }
  if (debugLogs.length) {
    lines.push('', '--- 近期调试日志 ---', ...debugLogs.slice(0, 40))
  }
  return redact(lines.join('\n'))
}

function buildQuotaCardHtml(title, host, q, tag) {
  const r = 28
  const circ = 2 * Math.PI * r
  let remainText = '--'
  let subText = '点此查询'
  let ratio = 0
  let ringColor = '#8e8e93'
  if (q) {
    const updated = q.updatedAt ? formatTime(Math.floor(q.updatedAt / 1000)).slice(6) : ''
    if (q.unlimited) {
      remainText = '∞'
      ratio = 1
      ringColor = '#34c759'
      subText = `不限次${updated ? ' · ' + updated : ''}`
    } else {
      const total = Math.max(1, Number(q.total) || DEFAULT_DAILY_QUOTA)
      const used = Math.min(total, Math.max(0, Number(q.used) || 0))
      const rem = Math.max(0, total - used)
      ratio = rem / total
      remainText = String(rem)
      ringColor = ratio <= 0.15 ? '#ff3b30' : (ratio <= 0.4 ? '#ff9f0a' : '#34c759')
      subText = `已用 ${used}/${total}${updated ? ' · ' + updated : ''}`
    }
  }
  const dash = (circ * ratio).toFixed(2)
  return `<div class="qcard" data-refresh="1">
    <div class="qhead"><span class="qtitle">${title}</span><span class="qtag">${tag}</span></div>
    <div class="qbody">
      <svg viewBox="0 0 72 72" width="66" height="66" class="qring">
        <circle cx="36" cy="36" r="${r}" fill="none" stroke="var(--lilite-separator,rgba(128,128,128,.22))" stroke-width="6.5"/>
        <circle cx="36" cy="36" r="${r}" fill="none" stroke="${ringColor}" stroke-width="6.5" stroke-linecap="round"
          stroke-dasharray="${dash} ${circ.toFixed(2)}" transform="rotate(-90 36 36)"/>
        <text x="36" y="39" text-anchor="middle" font-size="${remainText.length >= 3 ? 16 : 19}" font-weight="700" fill="var(--lilite-text)">${remainText}</text>
        <text x="36" y="51" text-anchor="middle" font-size="8.5" fill="var(--lilite-secondary,#8e8e93)">剩余</text>
      </svg>
      <div class="qmeta">
        <div class="qhost">${host}</div>
        <div class="qsub">${subText}</div>
        <div class="qbar"><div class="qfill" style="width:${Math.round(ratio * 100)}%;background:${ringColor}"></div></div>
      </div>
    </div>
  </div>`
}

function buildDualQuotaHtml(qp, qb) {
  const primaryHost = parseHost(getPrimaryServer()) || 'primary'
  const backupHost = parseHost(getBackupServer()) || 'backup'
  const backupTag = !s.useBackup ? '已关闭' : (s.shareToBackup ? '带Cookie' : '匿名')
  const primaryTag = s.enabled ? '主源' : '已停用'
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no"><style>
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;padding:0;background:transparent;font-family:-apple-system,system-ui,sans-serif;color:var(--lilite-text)}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:2px 0}
  .qcard{background:var(--lilite-card,rgba(128,128,128,.1));border-radius:16px;padding:12px 11px;display:flex;flex-direction:column;gap:8px;min-height:112px;transition:transform .12s ease,opacity .12s ease;cursor:pointer;border:1px solid var(--lilite-separator,rgba(128,128,128,.14))}
  .qcard:active{transform:scale(.97);opacity:.78}
  .qhead{display:flex;align-items:center;justify-content:space-between;gap:4px}
  .qtitle{font-size:13px;font-weight:700;white-space:nowrap}
  .qtag{font-size:10px;font-weight:600;color:var(--lilite-accent,#fb7299);background:rgba(251,114,153,.14);padding:2px 6px;border-radius:999px;white-space:nowrap}
  .qbody{display:flex;align-items:center;gap:8px}
  .qring{flex:0 0 66px}
  .qmeta{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px}
  .qhost{font-size:11px;font-weight:600;color:var(--lilite-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .qsub{font-size:10.5px;color:var(--lilite-secondary,#8e8e93);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .qbar{height:5px;border-radius:999px;background:var(--lilite-separator,rgba(128,128,128,.22));overflow:hidden}
  .qfill{height:100%;border-radius:999px;transition:width .3s ease}
  .tip{font-size:11px;color:var(--lilite-secondary,#8e8e93);text-align:center;margin-top:6px}
  </style></head><body>
  <div class="grid">
    ${buildQuotaCardHtml('MXD 主源', primaryHost, qp, primaryTag)}
    ${buildQuotaCardHtml('备用源', backupHost, s.useBackup ? qb : null, backupTag)}
  </div>
  <div class="tip">${busy ? '正在刷新双源额度…' : '轻点任一额度卡片即可实时刷新'}</div>
  <script>
  document.querySelectorAll('.qcard').forEach(el => {
    el.addEventListener('click', () => {
      try { window.lilite.post({ action: 'refreshQuota' }); } catch {}
    });
  });
  </script></body></html>`
}

const dashPage = lilite.page('画质解锁', async () => {
  await Promise.all([readAppHdrValue(true), readAppFillValue(true), readAppForce120()])
  const list = loadHistory()
  const okCount = list.filter(i => i.ok).length
  const failCount = list.length - okCount
  const qp = store.get(KEYS.quotaPrimary, null)
  const qb = store.get(KEYS.quotaBackup, null)
  const lastSync = store.get(KEYS.lastSync, 0)
  const shown = list.filter(i => historyFilter === 'all' || (historyFilter === 'ok' ? i.ok : !i.ok))

  return [
    {
      html: buildDualQuotaHtml(qp, qb),
      height: 146,
      onMessage: async msg => {
        if (msg?.action === 'refreshQuota' && !busy) {
          busy = true
          dashPage.refresh()
          try {
            const r = await refreshAllQuotas()
            const okAny = r.primary?.ok || r.backup?.ok
            lilite.toast(okAny ? '双源额度已更新' : '未能获取额度（见日志）')
          } finally {
            busy = false
            dashPage.refresh()
          }
        }
        return { ok: true }
      },
    },
    {
      stats: [
        { title: '解锁', value: s.enabled ? '开启' : '关闭', symbol: 'sparkles', color: s.enabled ? 'green' : 'gray' },
        { title: '转HDR', value: formatHdrStageLabel(), symbol: 'sun.max.fill', color: hdrState.appValue ? 'orange' : 'gray' },
        { title: '插帧', value: formatFillStageLabel(), symbol: 'waveform.path.ecg', color: fillState.appValue ? 'teal' : 'gray' },
        { title: '成功', value: `${okCount}/${list.length}`, symbol: 'checkmark.circle.fill', color: 'green' },
      ],
    },
    { header: '画质流水线：解锁 → 转 HDR · 插帧' },
    {
      title: 'SDR 转 HDR',
      value: hdrState.appValue === true ? '已开启' : (hdrState.appValue === false ? '已关闭' : '未读取'),
      subtitle: `${s.autoSdrToHdr ? '自动联动' : '未联动'} · ${s.skipHdrOnNative ? '原生HDR跳过' : '全部开启'} · ${hdrState.reason}`,
      symbol: 'sun.max.fill',
      color: hdrState.appValue ? 'orange' : 'gray',
      action: async () => {
        const next = !hdrState.appValue
        const ok = await setAppHdr(next, '用户手动切换', next ? 'enabled' : 'disabled')
        lilite.toast(ok ? `已${next ? '开启' : '关闭'} SDR 转 HDR` : '切换失败，请确认授权修改 App 设置')
      },
    },
    {
      title: '补帧 / 插帧',
      value: fillState.appValue === true ? '已开启' : (fillState.appValue === false ? '已关闭' : '未读取'),
      subtitle: `${s.fillFramesOnHighQuality ? '高画质依旧允许' : '高画质自动关闭'}${fillState.force120 ? ' · 120Hz' : ''} · ${fillState.reason}`,
      symbol: 'waveform.path.ecg',
      color: fillState.appValue ? 'teal' : 'gray',
      action: async () => {
        const next = !fillState.appValue
        const ok = await setAppFill(next, '用户手动切换', next ? 'enabled' : 'disabled')
        lilite.toast(ok ? `已${next ? '开启' : '关闭'}补帧/插帧` : '切换失败，请确认授权修改 App 设置')
      },
    },
    { header: '解析源配置' },
    { title: '主服务器', value: lastSync ? '已同步' : '默认', subtitle: `${getPrimaryServer()} · ${lastSync ? `上次同步：${formatTime(Math.floor(lastSync / 1000))}` : '尚未同步'}`, symbol: 'server.rack' },
    { title: '备用服务器', value: s.useBackup ? (s.shareToBackup ? '带 Cookie' : '匿名') : '已关闭', subtitle: `${getBackupServer()} · ${qb ? `额度：${buildQuotaText(qb)}` : '未查询'}`, symbol: 'shield.lefthalf.filled' },
    {
      title: 'Cookie 状态',
      value: hasAuthCookie() ? '已配置' : '未配置',
      subtitle: (() => {
        const ks = listCookieKeys(getRawCookie())
        return ks.length ? `包含字段：${ks.join(', ')}` : '轻哩插件无法自动读取 App Cookie，请点下方导入'
      })(),
      symbol: hasAuthCookie() ? 'key.fill' : 'key',
      color: hasAuthCookie() ? 'green' : 'orange',
    },
    {
      buttons: [
        {
          title: '扫码登录',
          primary: !hasAuthCookie(),
          symbol: 'qrcode.viewfinder',
          action: () => openQrLoginSheet(),
        },
        {
          title: '导入',
          symbol: 'doc.on.clipboard',
          action: async () => {
            const pasted = await lilite.device.paste()
            const text = String(pasted || '').replace(/\r?\n/g, ' ').replace(/^\s*cookie\s*:\s*/i, '').trim()
            if (!text || !text.includes('=')) {
              lilite.toast('剪贴板里没有 Cookie')
              return
            }
            s.cookie = text
            unlockCache.clear()
            lilite.toast(hasAuthCookie() ? '已导入 Cookie' : '已写入，但缺少 SESSDATA 或 bili_jct')
            dashPage.refresh()
          },
        },
        {
          title: '清空',
          destructive: true,
          symbol: 'key.slash',
          action: () => {
            s.cookie = ''
            unlockCache.clear()
            lilite.toast('已清空 Cookie')
            dashPage.refresh()
          },
        },
      ],
    },
    {
      buttons: [
        {
          title: busy ? '处理中…' : '刷新额度',
          symbol: 'gauge.with.dots.needle.67percent',
          action: async () => {
            if (busy) return
            busy = true
            dashPage.refresh()
            try {
              const r = await refreshAllQuotas()
              const okAny = r.primary?.ok || r.backup?.ok
              lilite.toast(okAny ? '额度已更新' : '未能获取额度（见日志）')
            } finally {
              busy = false
              dashPage.refresh()
            }
          },
        },
        {
          title: '同步地址',
          symbol: 'arrow.clockwise',
          action: async () => {
            if (busy) return
            busy = true
            dashPage.refresh()
            try {
              const r = await syncUpstreamServer()
              lilite.toast(r.ok ? `已同步：${r.server}` : '同步失败，保留原地址')
            } finally {
              busy = false
              dashPage.refresh()
            }
          },
        },
        {
          title: '插件设置',
          symbol: 'slider.horizontal.3',
          action: () => s.open(),
        },
      ],
    },
    { text: '**提示**：主源 `mxd.indevs.in` 走明文 `http://`；填入 Cookie 后将发往你配置的解析服务器。日志与诊断报告均自动脱敏，仅记录字段名。' },
    { header: '解锁记录', note: `共 ${list.length} 条（最多保留 ${MAX_HISTORY} 条）` },
    {
      segments: [
        { title: `全部 ${list.length}`, value: 'all' },
        { title: `成功 ${okCount}`, value: 'ok' },
        { title: `失败 ${failCount}`, value: 'fail' },
      ],
      value: historyFilter,
      onChange: v => { historyFilter = v },
    },
    shown.length === 0
      ? { empty: '暂无解锁记录', symbol: 'sparkles' }
      : shown.slice(0, 50).map(item => ({
          title: item.title,
          subtitle: `${formatTime(item.ts)} · ${item.srv || '-'} · ${item.ok ? `${formatQuality(item.rq)} → ${formatQuality(item.uq)}` : (item.err || '失败')}`,
          value: item.ok ? formatQuality(item.uq) : '失败',
          symbol: item.ok ? 'checkmark.circle.fill' : 'xmark.circle.fill',
          color: item.ok ? 'green' : 'red',
          action: () => lilite.sheet('记录详情', () => [
            { title: '视频', subtitle: item.title, symbol: 'play.rectangle.fill' },
            { title: '标识', value: item.bvid, symbol: 'link' },
            { title: '目标 → 实际', value: `${formatQuality(item.rq)} → ${item.uq ? formatQuality(item.uq) : '无'}`, symbol: 'sparkles' },
            { title: '服务器', value: item.srv || '无', symbol: 'server.rack' },
            { title: '耗时', value: `${item.ms || 0} ms`, symbol: 'clock' },
            item.err ? { title: '失败原因', subtitle: item.err, symbol: 'exclamationmark.triangle.fill', color: 'orange' } : null,
            item.diag ? { code: item.diag } : null,
            item.url ? { button: '打开视频', primary: true, symbol: 'play.fill', action: () => lilite.open(item.url) } : null,
          ]),
        })),
    debugLogs.length ? { header: '调试日志（最近 10 条）' } : null,
    debugLogs.length ? { code: debugLogs.slice(0, 10).join('\n') } : null,
    { header: '维护' },
    {
      buttons: [
        {
          title: '复制报告',
          symbol: 'doc.on.doc',
          action: () => {
            lilite.copy(buildReportText())
            lilite.toast('已复制脱敏诊断报告')
          },
        },
        {
          title: '清缓存',
          symbol: 'arrow.triangle.2.circlepath',
          action: () => {
            unlockCache.clear()
            serverBudget.clear()
            idCache.clear()
            profileCache = null
            wbiCache = null
            lilite.toast('已清空缓存')
          },
        },
        {
          title: '清空记录',
          destructive: true,
          symbol: 'trash',
          action: () => {
            store.set(KEYS.history, [])
            debugLogs.length = 0
            lilite.toast('已清空解锁记录')
          },
        },
      ],
    },
  ]
}, { entry: 'mine', symbol: 'sparkles', color: 'pink' })

// 启动预热：不阻塞启动，提前拉取账号资料、buvid3 与 App 的画质增强状态
readProfile().catch(() => {})
getBuvid3().catch(() => {})
readAppHdrValue(true).catch(() => {})
readAppFillValue(true).catch(() => {})
readAppForce120().catch(() => {})

// 启动时按需自动同步一次（默认关闭，用户可在设置开启）
if (s.autoSync && Date.now() - Number(store.get(KEYS.lastSync, 0) || 0) > 24 * 60 * 60 * 1000) {
  syncUpstreamServer().catch(() => {})
}

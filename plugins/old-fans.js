// ==LiLite==
// @name        成为老粉
// @id          old-fans
// @version     1.9
// @versionCode 19
// @description 作用：在 UP 主页菜单或插件页输入 UID/空间/视频链接，确认后投 3 枚硬币加入老粉计划并自动特别关注。权限：biliRead 查 UP 信息、粉丝数和视频作者；biliWrite 调用投币加入接口。风险：成功会消耗 3 枚硬币并改关注关系，取关后身份失效、硬币不退，最多加入 100 个 UP；加入失败不消耗硬币；不导出 Cookie、不上传数据。不保证成为老粉，以B站官方为准
// @author      诺兰Nolan
// @icon        heart.fill pink
// @permission  biliRead, biliWrite
// @changelog   1.9 说明补充：加入老粉失败时不消耗硬币
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

async function upInfo(mid, fallbackName) {
  const info = { mid: Number(mid) || 0, name: fallbackName || '', face: '', fans: 0 }
  if (!info.mid) return info
  try {
    const r = await lilite.bili.get('/x/web-interface/card', { mid: info.mid })
    const d = r?.data
    info.name = d?.card?.name || info.name
    info.face = d?.card?.face || ''
    info.fans = Number(d?.follower ?? d?.card?.fans ?? 0) || 0
  } catch (e) {}
  return info
}

function openMessage(mid, name, data) {
  return lilite.sheet('给 UP 留言', () => [
    { header: name, note: data?.input_title || '感谢你对UP主的特别支持，“老粉”可期！' },
    {
      input: '发送',
      placeholder: data?.input_text || 'UP主加油！看好你噢~',
      onSubmit: async text => {
        const content = String(text || '').trim()
        if (!content) {
          lilite.toast('留言不能为空')
          return
        }
        try {
          await lilite.bili.post('/x/v1/contract/add_message', {
            aid: '',
            up_mid: String(mid),
            source: '4',
            scene: '105',
            content,
          })
          lilite.toast('留言已发送')
        } catch (e) {
          lilite.toast('发送失败：' + (e?.message || e))
        }
      },
    },
    { button: '不发留言', action: () => {} },
  ])
}

async function doJoin(mid, name) {
  try {
    lilite.toast('正在投币加入老粉计划…')
    const res = await lilite.bili.post('/x/v1/contract/add_contract', {
      aid: '',
      up_mid: String(mid),
      source: '4',
      scene: '105',
      platform: 'web',
      mobi_app: 'pc',
    })
    lilite.toast(`已投 3 枚硬币，成为 ${name} 的原始粉丝`)
    if (res?.data?.allow_message !== false) {
      lilite.sheet('加入成功', () => [
        { header: name, note: '已加入老粉计划，UP 粉丝破 1000 后会变成「老粉」铭牌' },
        { button: '给 UP 留个言', primary: true, action: () => openMessage(mid, name, res?.data) },
        { button: '完成', action: () => {} },
      ])
    }
  } catch (e) {
    const msg = e?.message || String(e)
    if (e?.code === 158001) lilite.toast('不满足老粉计划条件：' + msg)
    else lilite.toast('加入失败：' + msg)
  }
}

async function startJoin(mid, name) {
  const info = await upInfo(mid, name)
  if (!info.mid) {
    lilite.toast('没找到这个 UP')
    return
  }
  const display = info.name || `UID ${info.mid}`
  await lilite.sheet('成为老粉', () => [
    {
      header: display,
      note: `UID ${info.mid}${info.fans ? ` · ${info.fans} 粉丝` : ''}`,
    },
    {
      text: '参与「老粉计划」需要**投 3 枚硬币**支持 TA：\n\n- UP 粉丝破 1000 前，你在 TA 的评论区和粉丝列表显示「原始粉丝」铭牌；破 1000 后变成「老粉」\n- 会自动特别关注 TA；之后取关身份失效，硬币不退\n- 每个用户最多成为 100 个 UP 的原始粉丝\n- 加入失败不消耗硬币',
    },
    { button: '确认投 3 枚硬币，成为老粉', primary: true, action: () => doJoin(info.mid, display) },
    { button: '取消', action: () => {} },
  ])
}

function parseTarget(text) {
  const s = String(text || '').trim()
  if (!s) return null
  if (/^\d{3,}$/.test(s)) return { mid: Number(s) }
  let m = s.match(/space\.bilibili\.com\/(\d+)/)
  if (m) return { mid: Number(m[1]) }
  m = s.match(/(BV[0-9A-Za-z]{10,})/)
  if (m) return { bvid: m[1] }
  m = s.match(/av(\d+)/i)
  if (m) return { aid: Number(m[1]) }
  return null
}

async function handleInput(text) {
  const t = parseTarget(text)
  if (!t) {
    lilite.toast('没认出 UID / 空间链接 / 视频链接（b23.tv 短链请先展开）')
    return
  }
  try {
    let mid = t.mid || 0
    let name = ''
    if (!mid && (t.bvid || t.aid)) {
      const params = t.bvid ? { bvid: t.bvid } : { aid: t.aid }
      const v = await lilite.bili.get('/x/web-interface/view', params)
      mid = Number(v?.data?.owner?.mid) || 0
      name = v?.data?.owner?.name || ''
    }
    if (!mid) {
      lilite.toast('没找到对应的 UP')
      return
    }
    await startJoin(mid, name)
  } catch (e) {
    lilite.toast('查询失败：' + (e?.message || e))
  }
}

lilite.page('成为老粉', () => [
  {
    input: '查找 UP',
    placeholder: '输入 UP 的 UID、空间链接或视频链接',
    onSubmit: handleInput,
  },
  {
    text: '在 UP 主页右上角菜单可以直接「成为老粉」。\n参与老粉计划成功会**投 3 枚硬币**，取关后身份失效、硬币不退；加入失败不消耗硬币。',
  },
], { symbol: 'heart.fill', color: 'pink' })


// UP 主页右上角菜单
lilite.menu.user('成为 TA 的老粉', user => startJoin(user?.mid, user?.name), { symbol: 'heart.fill' })

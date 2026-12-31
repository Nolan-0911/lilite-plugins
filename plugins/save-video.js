// ==LiLite==
// @name 保存视频
// @id          save-video
// @description 作用：在播放器「更多」增加按钮，把当前视频保存为 MP4 到相册（通常 720P/1080P 单文件），方便快速分享。权限：player 解析当前视频播放地址并添加按钮；network 从 B站 CDN 下载视频；photos 将视频写入相册。风险：会访问 B站 CDN 等其他域名（发布确认页会提示“访问 B站以外的网站”），下载会消耗流量和相册空间；仅保存当前视频的 MP4 单文件（试看片段会拒绝保存），不导出 Cookie、不上传账号数据。
// @version     1.0.8
// @versionCode 108
// @author 诺兰Nolan
// @permission  player, network, photos
// @changelog   补充插件作用、权限用途与风险说明
// @source      https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json
// ==/LiLite==

(() => {
  let busy = false

  function friendlyError(err) {
    const raw = String((err && (err.message || err.error || err)) || '未知错误')
    if (/cancel|取消/i.test(raw)) return '已取消'
    if (/403|Forbidden/i.test(raw)) return '下载被拒绝（403）'
    if (/404|Not Found/i.test(raw)) return '视频地址已失效'
    if (/network|timeout|timed out|offline|网络/i.test(raw)) return '网络异常'
    if (/space|storage|disk|空间/i.test(raw)) return '存储空间不足'
    return raw.slice(0, 80) || '未知错误'
  }

  function safeName(title, page) {
    const map = { '\\': '＼', '/': '／', ':': '：', '*': '＊', '?': '？', '"': '＂', '<': '＜', '>': '＞', '|': '｜' }
    let base = String(title || '视频')
      .replace(/[\\/:*?"<>|]/g, c => map[c])
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || '视频'
    if (page && page > 1) base += ' - P' + page
    return base + '.mp4'
  }

  async function toastAfterSheet(text) {
    try {
      for (let i = 0; i < 12; i++) {
        const page = await lilite.app.page()
        if (!page || !page.sheet) break
        await new Promise(r => setTimeout(r, 120))
      }
    } catch (e) {}
    lilite.toast(text)
  }

  const saveButton = lilite.player.button('保存视频', async (video, state) => {
    if (busy) {
      await toastAfterSheet('正在保存中，请稍候…')
      return
    }
    busy = true
    let savedOk = false
    saveButton.update({ active: true, badge: '准备中' })
    try {
      const page = state && state.page ? state.page : undefined
      const source = await lilite.player.resolve(video, { mp4: true, page })
      if (!source || !source.files || !source.files.length) {
        await toastAfterSheet('没有可保存的 MP4 视频')
        return
      }
      if (source.preview) {
        await toastAfterSheet('当前只有试看片段，未保存')
        return
      }

      const name = safeName(video && video.title, page)
      const onProgress = p => {
        const percent = Math.max(0, Math.min(100, Math.round((p && p.progress || 0) * 100)))
        saveButton.update({ badge: percent + '%' })
      }

      await toastAfterSheet('开始保存到相册…')
      try {
        await lilite.download(source.files[0], {
          name,
          headers: source.headers,
          to: 'photos',
          onProgress,
        })
      } catch (firstError) {
        // 少数 CDN 带 Referer 会 403，去掉 Referer 再试一次
        const headers = Object.assign({}, source.headers || {})
        let hadReferer = false
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === 'referer') {
            delete headers[key]
            hadReferer = true
          }
        }
        if (!hadReferer) throw firstError
        await lilite.download(source.files[0], {
          name,
          headers,
          to: 'photos',
          onProgress,
        })
      }
      savedOk = true
      lilite.toast('已保存到相册')
    } catch (e) {
      await toastAfterSheet('保存失败：' + friendlyError(e))
    } finally {
      busy = false
      if (savedOk) {
        saveButton.update({ active: false, badge: '已保存' })
        setTimeout(() => {
          if (!busy) saveButton.update({ badge: '' })
        }, 3000)
      } else {
        saveButton.update({ active: false, badge: '' })
      }
    }
  }, { symbol: 'square.and.arrow.down' })
})()

# 诺兰的轻哩插件源

轻哩 LiLite 自用插件合集，由诺兰Nolan维护，支持添加源检查更新

**插件源地址**：`https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json`

| 插件 | 版本 | 说明 | 直链 |
| --- | --- | --- | --- |
| 存评论图 | 4.32 | 作用：评论区保存全部原图到相册，可按「UP主 - oid - 编号 - 序号」命名，也可拷图到剪贴板。权限：comments 读评论配图；photos 写相册；clipboard 写剪贴板；actions 改原生保存的相簿和文件名。风险：仅本机处理，不联网、不上传、不读 Cookie；会写相册/剪贴板，发布确认可能提示接管按钮，实际不操作点赞收藏分享。 | [comment-images.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/comment-images.js) |
| 只看图评 | 1.11 | 作用：播放页「更多」一键开关，评论区只显示带图评论，隐藏全部纯文字评论（含置顶）。权限：comments 读取评论是否带图并隐藏纯文字评论；player 在播放页注册开关按钮。风险：仅影响本机显示，不删除、不发评论、不联网、不上传数据。 | [hide-text-comments.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/hide-text-comments.js) |
| 主题助手 | 4.25 | 作用：导出全部或单个已安装主题包并分享，不再提供插件内导入。权限：app 读取已安装主题并导出主题文件；files 读写、分享导出的文件。风险：仅读取并导出主题，不修改/删除主题、不导入、不联网、不读剪贴板、不导出 Cookie、不上传数据。导入请走 App 自带渠道批量导入压缩包。 | [theme-import.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/theme-import.js) |
| 成为老粉 | 1.9 | 作用：在 UP 主页菜单或插件页输入 UID/空间/视频链接，确认后投 3 枚硬币加入老粉计划并自动特别关注。权限：biliRead 查 UP 信息、粉丝数和视频作者；biliWrite 调用投币加入接口。风险：成功会消耗 3 枚硬币并改关注关系，取关后身份失效、硬币不退，最多加入 100 个 UP；加入失败不消耗硬币；不导出 Cookie、不上传数据。不保证成为老粉，以B站官方为准 | [old-fans.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/old-fans.js) |
| 保存视频 | 1.0.9 | 作用：播放页「更多」一键保存当前视频为 MP4 到相册（通常 720P/1080P，单文件），方便快速分享。权限：player 解析播放地址并加按钮；network 从 B站 CDN 下载；photos 写入相册。风险：会访问 B站 CDN 等域名（确认页提示访问 B站以外网站），消耗流量和相册空间；试看片段拒绝保存，不导出 Cookie、不上传数据。 | [save-video.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/save-video.js) |
| 取流 | 3.17 | 作用：播放页「更多」一键复制当前视频流、音频流地址（含 UP 主、标题、BV 号，支持自定义格式）。权限：player 读取当前流并解析地址；clipboard 写入剪贴板。风险：只写剪贴板，不改账号、不上传数据；地址约两小时失效且可能带账号参数，请谨慎分享。 | [stream-copy.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/stream-copy.js) |
| 快速收藏夹 | 1.1 | 作用：点收藏时直接把视频收藏到设定的收藏夹，再点取消；长按收藏按钮可直接更换快捷收藏夹。权限：actions 接管收藏按钮和长按收藏；biliRead 读取账号与收藏夹列表；biliWrite 添加或移除收藏。风险：会接管原生收藏按钮，只按你的选择操作该收藏夹；不导出 Cookie、不上传数据。 | [quick-fav-folder.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/quick-fav-folder.js) |

## 更新方式

在轻哩「设置 › 插件」添加上面的插件源地址；以后更新仓库里的 `plugins/*.js`，版本号递增后即可在源里检查更新。

# 诺兰的轻哩插件源

轻哩 LiLite 自用插件合集，由诺兰Nolan维护，支持添加源检查更新

**插件源地址**：`https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json`

| 插件 | 版本 | 说明 | 直链 |
| --- | --- | --- | --- |
| 存评论图 | 4.31 | 作用：评论区长按「保存所有原图」，按「UP主 - oid - 评论编号 - 序号」批量保存评论配图到相册，也可拷贝图片到剪贴板。权限：comments 读取当前评论及配图地址；photos 将图片写入相册；clipboard 将图片写入剪贴板；actions 接管 App 原生「保存原图」的相簿与文件名。风险：仅在本机处理，不联网、不上传、不读取账号 Cookie；会写入相册和剪贴板，发布确认页可能显示“接管点赞、收藏、分享等按钮”，但实际只处理保存原图，不操作点赞收藏分享。 | [comment-images.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/comment-images.js) |
| 只看图评 | 1.10 | 作用：播放页「更多」一键开关，开启后评论区只显示带图评论，隐藏全部纯文字评论（含置顶）。权限：comments 读取评论是否带图并隐藏纯文字评论；player 在播放页「更多」注册开关按钮。风险：仅影响本机显示，不删除评论、不发评论、不联网、不上传任何数据。 | [hide-text-comments.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/hide-text-comments.js) |
| 主题助手 | 4.22 | 作用：批量导入主题包（每批最多 5 个）、粘贴链接/文本导入、读剪贴板导入、导出全部已安装主题、对照清单查漏，以及切换/删除主题。权限：app 读取、安装、切换、删除和导出 App 主题；files 读写插件文件夹及选择主题文件；network 下载你粘贴的/指定的外部主题链接；clipboard 复制主题链接或分享文本；device 震动反馈及读取剪贴板。风险：会修改或删除 App 主题（删除前确认）、读取剪贴板文本并访问你提供的外部链接；不读取或上传 B站登录 Cookie，不修改账号数据；请只安装可信来源的主题包。 | [theme-import.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/theme-import.js) |
| 成为老粉 | 1.6 | 作用：在 UP 主页右上角菜单或插件页输入 UID/空间链接/视频链接，确认后投 3 枚硬币加入老粉计划并自动特别关注。权限：biliRead 查询 UP 主信息、粉丝数和视频作者；biliWrite 调用投币加入老粉接口。风险：会真实消耗账号 3 枚硬币并修改关注关系，取关后身份失效、硬币不退，每个账号最多加入 100 个 UP；不读取或导出 Cookie，不上传账号数据。 | [old-fans.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/old-fans.js) |
| 保存视频 | 1.0.8 | 作用：在播放器「更多」增加按钮，把当前视频保存为 MP4 到相册（通常 720P/1080P 单文件），方便快速分享。权限：player 解析当前视频播放地址并添加按钮；network 从 B站 CDN 下载视频；photos 将视频写入相册。风险：会访问 B站 CDN 等其他域名（发布确认页会提示“访问 B站以外的网站”），下载会消耗流量和相册空间；仅保存当前视频的 MP4 单文件（试看片段会拒绝保存），不导出 Cookie、不上传账号数据。 | [save-video.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/save-video.js) |
| 取流 | 3.16 | 作用：在播放页「更多」增加「取流」，一键复制当前播放的视频流、音频流地址（含 UP 主、标题和 BV 号，支持自定义格式）。权限：player 读取当前播放流并解析视频地址；clipboard 将地址复制到剪贴板。风险：只写入剪贴板，不修改账号、不上传数据；播放地址约两小时失效且可能带账号相关参数，请谨慎分享。 | [stream-copy.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/stream-copy.js) |

## 更新方式

在轻哩「设置 › 插件」添加上面的插件源地址；以后更新仓库里的 `plugins/*.js`，版本号递增后即可在源里检查更新。

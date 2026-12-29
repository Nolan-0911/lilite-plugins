# 诺兰的轻哩插件源

轻哩 LiLite 自用插件合集，由诺兰Nolan维护，支持添加源检查更新

**插件源地址**：`https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins.json`

| 插件 | 版本 | 说明 | 直链 |
| --- | --- | --- | --- |
| 评论图保存 | 4.24 | 评论长按按固定格式「UP主 - oid - 评论编号 - 序号」保存全部原图到「哔哩哔哩」相簿 | [comment-images.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/comment-images.js) |
| 屏蔽纯文字评论 | 1.3 | 播放页「更多」工具格里一键开关：评论区的纯文字评论全部隐藏，只留带图评论 | [hide-text-comments.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/hide-text-comments.js) |
| 批量导入主题 | 4.16 | 批量导入主题包（每批最多 5 个，逐个选完自动接着弹选择器）或粘贴链接/文本，防内存溢出；支持导出主题包、对照清单查漏 | [theme-import.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/theme-import.js) |
| 复制音视频地址 | 3.9 | 一键复制当前播放的视频流和音频流地址（带标题和 BV 号）；播放器按钮（竖屏/小窗/全屏）和视频长按菜单都能点 | [copy-media-urls.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/copy-media-urls.js) |
| 画质解锁 | 1.5 | 移植自 Bili.Copilot：顶部双源额度可视化、画质解锁后联动 SDR 转 HDR 与补帧插帧（高画质依旧允许插帧） | [quality-unlock.js](https://raw.githubusercontent.com/Nolan-0911/lilite-plugins/main/plugins/quality-unlock.js) |

## 更新方式

在轻哩「设置 › 插件」添加上面的插件源地址；以后更新仓库里的 `plugins/*.js`，版本号递增后即可在源里检查更新。

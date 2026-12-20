# MeloX QQ音乐

QQ音乐目录试用插件，支持歌曲搜索、公开歌单、专辑和歌手的搜索与分页详情、公开歌曲榜单、歌曲音质信息、专辑封面、QRC 逐字歌词、译文与罗马音，并支持 LRC 回退。当前实现沿用 MeloX Android 的桌面搜索和公开歌词接口。开发分支增加访客播放解析，只接受 QQ 音乐授权后返回的媒体地址，按实际返回档位报告音质；登录、个人库、旧入口及真实服务验收尚待迁移。

使用 Node.js 执行 `node build.mjs` 生成 `dist/melox-qqmusic-0.2.0.0.melox-plugin`，在 MeloX 的音乐源插件页面导入。执行 `node --test` 验证模拟响应。

插件源码使用 GPL-3.0-only。zlib 解压使用 MIT 许可的 fflate 0.8.2，许可随源码和插件入口分发。打包脚本的许可见 `BUILD-SCRIPT-LICENSE`。

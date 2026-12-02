# MeloX QQ音乐

QQ音乐目录试用插件，支持歌曲搜索、专辑封面和行同步歌词。当前实现沿用 MeloX Android 的桌面搜索和公开歌词接口。播放、扫码登录、逐字歌词、收藏和旧数据迁移待完成。

使用 Node.js 执行 `node build.mjs` 生成 `dist/melox-qqmusic-0.1.0.0.melox-plugin`，在 MeloX 的音乐源插件页面导入。执行 `node --test` 验证模拟响应。

插件源码使用 GPL-3.0-only。打包脚本的许可见 `BUILD-SCRIPT-LICENSE`。

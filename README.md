# MeloX QQ音乐

QQ 音乐试用插件支持歌曲搜索、专辑封面、行同步歌词和实验性访客播放解析。播放按目标音质依次尝试 QQ 音乐返回的地址，并报告实际音质。真实 CDN 播放、扫码登录、账号播放、逐字歌词、收藏和旧数据迁移待完成。

访客接口抽查返回了地址，但 CDN 返回 HTTP 403，待实机验证。

使用 Node.js 执行 `node build.mjs` 生成 `dist/melox-qqmusic-0.1.1.0.melox-plugin`，在 MeloX 的音乐源插件页面导入。执行 `node --test` 验证模拟响应。

插件源码使用 GPL-3.0-only。打包脚本的许可见 `BUILD-SCRIPT-LICENSE`。

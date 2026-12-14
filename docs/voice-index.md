# 语音索引与播放

剧情、电话、HomeTalk 和换装语音共用游戏原包。索引器核对包大小和 MD5，按 AudioClip 名称记录压缩块、偏移、时长及解码所需的 Vorbis 配置。一个包只发布一次。缺少语音、匹配有歧义或格式无法验证时，更新器停止发布并保留当前版本。

## 浏览器播放

- 编辑页首次点播时只读取所选语音需要的字节范围。同一时间只保留当前行的试听播放器。
- 剧情加载页预取本话所有可达分支的语音，合并相邻或重叠区间，开播前完成解码。跳转或改选分支复用本话缓存。
- 浏览器从原包提取压缩音频并封装为 Ogg。没有原生 Vorbis 支持时使用本地加载的解码器。音频地址中以 `#ip1.` 开头的定位信息由页面解析，不会发给 CDN。
- 歌曲、配乐和音效按各自的资源索引处理。独立歌曲使用 FLAC。

线上对象使用 `media/<sha256>/voice.bin`。超过 8 MiB 的包使用 `voice-large.bin`，经 Worker 读取时直接按范围取数据。浏览器对整包响应和分段响应都校验长度。自定义资源域的跨域配置见[部署教程](cloudflare-deployment.md)。

## 本地开发

安装 `requirements-assets.txt`、`flac` 和带 libvorbis 的 FFmpeg。开发服务可通过 `.env.development.local` 中的 `IDOLY_PYTHON` 指定 Python 3.12+。

将清单放在 `.local/OctoManifest.json`，原始文件放在 `.local/media/<md5>/source.bundle`。运行 `python -m index.local_resources` 检查本地文件。加上 `--fetch` 将下载整个清单中的缺失项，包含非语音素材。校验失败的已有文件会保留并报错。

准备好[本地数据](indexer.md)后，可为开发服务生成按句索引。只处理剧情时保留第一个输入即可。可用 `--ffmpeg` 指定可执行文件。

```sh
python -m index.voice_bank prepare public/data/media-plan.json .local/replay/plan.json .local/replay/fitting-voices.json
```

开发服务从本地包提取并封装语音。缺少索引或遇到不兼容的包时，开发服务保留按需读取单句音频的回退路径。缓存、原包和索引都不进入 Git 或镜像。

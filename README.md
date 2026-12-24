# 星见事务所 · IDOLY PRIDE 剧情索引

非官方剧情索引与翻译协作网站，基于 [Campus Viewer](https://github.com/DreamGallery/Campus-Viewer) 改造。支持剧情检索、逐句试听、脚本重放、HomeTalk、消息和电话、角色换装、LIVE、音乐播放及 GitHub 翻译校对。

## 部署结构

- **Cloudflare Worker** 提供网页、资源读取、GitHub OAuth 与协作接口。
- **R2** 保存版本化索引、原文、图片、原始语音包、音乐、影片、WebGL 重放资源及最近五个游戏增量包。
- **D1** 保存加密登录会话。译文和草稿保存在浏览器或 GitHub 工作仓库。
- **Docker（linux/amd64）** 同步数据，转换场景、模型、贴图和动作，生成索引及增量包并上传 R2。

MasterDB 使用 [ipr-master-diff](https://github.com/MalitsPlus/ipr-master-diff)。优先读取匹配提交的完整 Actions 附件，附件不可用时读取同一提交下所需的数据表。

3D 功能默认关闭。在侧边栏的 **SETTINGS** 中开启后，可使用角色模型预览、剧情重放、HomeTalk 和 LIVE，并设置默认画质。

实时重放需要支持 WebGL 2 的浏览器和完整资源版本。播放前会加载当前话及其可达分支、脚本引用的影片和演出。高分辨率、超采样和长视频会增加设备内存需求。

## 安装与配置

准备 Node.js 22.12+、Docker Compose、Cloudflare 账号、R2 桶及可信的 [WebGL 输入目录](docs/indexer.md#webgl-输入)。

1. 运行 `npm ci` 安装网页依赖。
2. 将 `wrangler.jsonc` 复制为 `wrangler.local.jsonc`，填写账号、桶名、D1 ID、站点地址。
3. 将 `.dev.vars.example` 复制为 `.dev.vars`，填写 GitHub OAuth 配置及随机会话密钥。
4. 将 `deploy/.env.r2.example` 复制为 `deploy/.env.r2.local`，填写更新器的 R2、GitHub 与 Octo 资源配置。
5. 将 `replay-inputs/` 放在所用 Compose 文件旁。按[部署教程](docs/cloudflare-deployment.md)部署 Worker 并启动更新器。首次索引发布完成后，网页即可读取剧情和播放资源。

密钥只放在本地配置或 Cloudflare Secrets 中，不使用 `VITE_` 前缀。WebGL 剧情首播会集中读取素材，建议使用[独立的 R2 资源域名和缓存规则](docs/cloudflare-deployment.md#资源域名与防滥用)。

## Docker 启动

从项目根目录构建并预检。预检会同步 GitHub 与游戏资源，不访问 R2。

```sh
docker compose -f deploy/compose.r2.yaml build
docker compose -f deploy/compose.r2.yaml run --rm updater python -m index.runtime --prepare-only
```

确认发布时执行 `docker compose -f deploy/compose.r2.yaml up -d updater`，也可使用[预编译镜像](deploy/docker/README.md)。首次发布建立增量基线，后续资源更新保留最近五包。没有历史清单时不能恢复过去的增量。

更新器按内容去重，校验完成后才切换线上版本。剧情和电话直接读取[原包中的语音片段](docs/voice-index.md)。

保留 `/runtime` 持久卷。只允许一个更新器向同一 R2 前缀发布。

## 本地开发

```sh
npm run dev:api:github
npm run dev -- --host 127.0.0.1 --port 5173
```

音乐播放器与本地曲库配置见 [音乐说明](docs/local-music.md)。本地数据准备见 [索引生成说明](docs/indexer.md)，语音解码见 [语音说明](docs/voice-index.md)。本地 GitHub 登录使用 `.env.oauth.local`，回调为 `http://127.0.0.1:5173/api/auth/callback`。`npm run dev:api` 可使用本地演示协作模式。本地资源路径和构建参数见 `python scripts/build-idoly-data.py --help` 与 `python -m index.build --help`。

```sh
npm run build
npm run test:api
npm run test:workbench
npm run test:cloudflare
```

## 翻译协作

编辑内容自动保存在当前浏览器。手动保存草稿或完成翻译、校对时，才提交到 GitHub 工作仓库的 `collaboration` 分支，内容未变则不提交。每日发布前，将已完成并通过校验的内容汇总为一条提交进入 `main`，再发布文本。任务使用该仓库的 Issue。CSV 保留 `id,name,text,trans` 四列，末尾依次为 `info` 与 `译者` 行。

- 完成翻译：署名为 `翻译：XXXX`。
- 完成校对：追加 `；校对：XXXX`。
- 重新校对替换旧校对署名。修改译者保留已有校对署名。

原文含字面量 `\n` 时，译文每行最多 21 字（标点计入，格式标签与注音内容不计入）。超限会提示位置并阻止 CSV／TXT 导出及正式提交。仍可载入修改和保存草稿。原文无 `\n` 时不限制单行字数，换行数量仍须与原文一致。

`_short.csv` 不进入索引。缺少明确 MasterDB 归属的文本进入“待补全资料”。可唯一归入已有活动或主线章节的补充文本保留在对应分组。

素材版权归原权利人所有。基础代码与许可见 [UPSTREAM.md](UPSTREAM.md)，字体许可见 `public/fonts/`。

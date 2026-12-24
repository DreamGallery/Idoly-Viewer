# 使用 Docker 运行资源更新器

镜像 `dreamgallery/hoshimi-r2-updater:cf2` 适用于 `linux/amd64`。容器无需开放端口。

1. 将本目录的 `docker-compose.yaml` 放入部署目录。将[配置模板](../.env.r2.example)复制为同目录的 `.env.r2.local`，按[部署教程](../../docs/cloudflare-deployment.md)填写。
2. 在部署目录解压可信的 [WebGL 输入包](../../docs/indexer.md#webgl-输入)，确认 `replay-inputs/kit.json` 可读。Compose 会以只读方式挂载此目录。
3. 在部署目录拉取镜像，校验输入包，再执行预检。预检从上游同步资源，生成网站文件和索引，不连接 R2。

```sh
chmod 600 .env.r2.local
docker compose pull updater
docker compose run --rm updater python -m index.replay_kit --verify /runtime/replay-inputs
docker compose run --rm updater python -m index.runtime --prepare-only
```

预检成功且可以发布时启动常驻服务。

```sh
docker compose up -d updater
docker compose logs -f --tail=100 updater
```

首次发布建立资源基线，之后默认每六小时检查更新。`runtime` 卷保存游戏原包、文本仓库、转换结果和发布基线。请保留该卷，同一 R2 前缀只运行一个更新器。

在 `.env` 中设置 `IDOLY_UPDATER_IMAGE` 可指定其他标签或摘要，示例见 `.env.example`。修改配置后，用 `docker compose up -d --force-recreate updater` 重新创建容器。

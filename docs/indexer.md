# 剧情和演出索引

Docker 更新器同步原文、译文、MasterDB 和 Octo 资源，在同一个发布版本中生成目录、媒体引用和 WebGL 重放资源。部署步骤见[部署教程](cloudflare-deployment.md)。

## 输入与归属

- 原文仓库提供 `CSV/`、`Resource/`、`revision` 及 CSV 的提交历史。
- 翻译仓库提供名称、标题、文本完成度及电话字幕。公开剧情仅导出原文，协作草稿不进入资源快照。
- [ipr-master-diff](https://github.com/MalitsPlus/ipr-master-diff) 提供同一提交的主数据表。优先使用完整的 Actions 附件。
- Octo 清单记录资源名、依赖、大小及校验值。首次构建会核对完整清单，需为原包、转换文件和保留版本预留足够磁盘空间。

主线按章节、组合按组合、卡牌按卡牌、活动按活动分组，羁绊和生日按角色分组。优先采用 MasterDB 归属。脚本明确引用的影片和演出按脚本顺序播放，能唯一确认归属的补充影片放入对应活动。未确认的文本归入“待补全资料”。`_short.csv` 和明确重复的脚本不重复收录。

## WebGL 输入

更新器需要单独挂载可信的 `replay-inputs/`，其中包含 `kit.json`、WebGL 播放器、已构建的粒子特效、界面图像、字体及基础动作模板。此目录含可执行脚本，只使用来源可信且有权使用的文件。目录不进入 Git 或更新器镜像。已有输入包时，将它解压到所用 Compose 文件旁，使 `replay-inputs/kit.json` 可读。

维护播放器时，在装有 Unity Editor 和 WebGL 模块的构建机上使用 `unity/Replay` 工程，版本见 `ProjectSettings/ProjectVersion.txt`。已备齐本地界面素材、字体、动作模板、剧情数据和原包时，可以从仓库根目录运行以下命令。将 `UNITY` 设为已授权的 Editor 可执行文件路径，输出目录必须是新目录。

```sh
"$UNITY" -batchmode -nographics -quit -buildTarget WebGL \
  -projectPath "$PWD/unity/Replay" -executeMethod ReplayBuild.Build
python -m index.replay_effects --unity "$UNITY" \
  --out .local/effect-build --destination .local/replay/effects
python -m index.replay_kit .local/replay-inputs
```

输入目录的校验清单覆盖每个文件及特效对应的原始资源。某个特效新增或来源发生变化时，需要重新导出匹配的特效包。其他资源由索引器从原包转换，包括人物、服装、发型、饰品、动作、场景、舞台、电影和音效。角色与场景贴图保留原始分辨率及已有的多级纹理。纯译文或翻译进度变化可以复用已有的重放资源。

## 预检和发布

从源码构建时，放置好 `deploy/replay-inputs/` 并完成[更新器配置](cloudflare-deployment.md#docker-更新器)，再执行本地预检。

```sh
docker compose -f deploy/compose.r2.yaml run --rm updater python -m index.runtime --prepare-only
```

预检同步来源，生成本地网站文件和发布映射，不连接 R2。运行常驻更新器或 `--once` 才会按线上基线准备游戏增量包、上传资源和切换版本。使用相同的持久卷以复用原包和已完成的转换。

如果本机可访问完整的本地发布目录，可在安装网页依赖后运行演出检查。该命令校验脚本路径及依赖，视觉对照另见[重放验收](adr/0001-story-replay-scope-and-acceptance.md)。

```sh
IDOLY_VERIFY_RELEASE=/path/to/runtime/releases/RELEASE node scripts/verify-replay.mjs --full
```

## 本地文本与媒体目录

以下命令只生成文本及媒体引用，需要 Python 3.12+ 和 `requirements-r2.txt` 中的依赖。将占位路径替换为本地输入。

```sh
python scripts/build-idoly-data.py \
  --master /path/to/master-tables \
  --toolkit /path/to/HoshimiToolkit \
  --source /path/to/source-repository \
  --translations /path/to/translation-repository \
  --original-only \
  --output public/data

python -m index.build \
  --master /path/to/master-tables \
  --toolkit /path/to/HoshimiToolkit \
  --source /path/to/source-repository \
  --translations /path/to/translation-repository \
  --output public/data
```

工具目录需提供 `src/adv_csv.py` 和 `cache/OctoManifest.json`。使用默认工具目录时优先读取 `.local/OctoManifest.json`。本地播放器从 `.local/replay/` 读取已转换的资源。原包和本地语音索引见[语音说明](voice-index.md)。

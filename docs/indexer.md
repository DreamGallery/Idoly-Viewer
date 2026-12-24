# 剧情和演出索引

Docker 更新器同步原文、译文、MasterDB 和 Octo 资源，在同一个发布版本中生成目录、媒体引用和 WebGL 重放资源。部署步骤见[部署教程](cloudflare-deployment.md)。

## 输入与归属

- 原文仓库提供 `CSV/`、`Resource/`、`revision` 及 CSV 的提交历史。
- 翻译仓库提供名称、标题、文本完成度及电话字幕。公开剧情仅导出原文，协作草稿不进入资源快照。
- [ipr-master-diff](https://github.com/MalitsPlus/ipr-master-diff) 提供同一提交的主数据表。优先使用完整的 Actions 附件。
- Octo 清单记录资源名、依赖、大小及校验值。首次构建会核对完整清单，需为原包、转换文件和保留版本预留足够磁盘空间。

目录优先采用 MasterDB 的归属。主线按章节分组，组合与卡牌剧情按对应的组合或卡牌分组。交流剧情分为「交流」和「外出」，活动剧情分为「通常」「特殊」和「合宿惊喜」。交流、外出、合宿惊喜及生日剧情均可按角色查看。

脚本明确引用的影片和演出按脚本顺序播放，能唯一确认归属的补充影片放入对应活动。未确认的文本归入“待补全资料”。`_short.csv` 和明确重复的脚本不重复收录。

## WebGL 输入

更新器从 `/runtime/replay-inputs` 读取播放器、粒子包、界面、字体和基础动作。这个目录含可执行脚本及游戏素材，需要自行构建，或向有分发权限的维护者获取可信输入包。仓库和更新器镜像均不附带输入包。只使用有权处理和发布的资源。

### 已有输入包

解压后将整个 `replay-inputs/` 放在实际使用的 Compose 文件旁边。仓库示例对应 `deploy/replay-inputs/kit.json`，不要多嵌套一级。更新器运行用户需要能进入各层目录并读取文件，Compose 以只读方式挂载。使用下列命令检查目录和文件校验值，再进行[预检](#预检和发布)。

```sh
docker compose -f deploy/compose.r2.yaml run --rm updater \
  python -m index.replay_kit --verify /runtime/replay-inputs
```

校验清单可发现文件缺失或损坏。输入包的来源和完整包的校验值应通过可信渠道核对。

### 从素材构建

在构建机上从仓库根目录运行以下命令。运行更新器的主机无需安装 Unity。

| 输入 | 准备方式 |
| --- | --- |
| Unity | 安装 `unity/Replay/ProjectSettings/ProjectVersion.txt` 指定的已授权 Editor、WebGL Build Support 和随附的 TextMeshPro 3.0.7。关闭已打开的同一工程。 |
| Python | 使用 Python 3.12 环境，运行 `python -m pip install -r requirements-r2.txt`。 |
| 脚本与原包 | 按[本地文本与媒体目录](#本地文本与媒体目录)生成 `public/data/stories/*.json`，放好 `.local/OctoManifest.json` 和 `.local/media/<md5>/source.bundle`。下方命令只校验本地原包。 |
| 基础素材 | 使用与导出器匹配的日服 6.1.1 基础 APK。资源引用指向其中的图集、加载图、待机、口型和眨眼数据。 |
| 字体与语料 | 字体目录含 `resource-han-rounded.bundle` 和 `love-rounded.bundle`，分别提供 Localify Noto Sans CJK SC 与 Resource Han Rounded。汉字图集使用翻译仓库或包含所需汉字的 UTF-8 文本。 |
| 若恋结局 | 可选。准备含 `love-*.json` 的本地路线目录。每份表以 `endings[].id/name` 定义结局，用 `episodes[剧情集 ID].outcomes[]` 的 `ending` 和 `all[].group/choice` 指定条件，组号和选项从 1 开始。仅导入结局名和条件。 |

将路径替换为本机路径。先生成界面和动作模板，再以同一套字体生成汉字图集。

```sh
UNITY=/path/to/Unity
APK=/path/to/base.apk
FONTS=/path/to/font-bundles
CORPUS=/path/to/translation-repository

python -m index.local_resources
python -m index.replay_ui "$APK" --templates --localify "$FONTS"
python -m index.replay_translation_glyphs --editor "$UNITY" \
  --corpus "$CORPUS" --font .local/replay/ui/wide.otf --output .local/replay/ui
```

构建播放器和剧情引用的粒子。两个 Unity 进程按顺序执行。播放器输出至 `.local/replay/Build/`，其中应有 `Replay.loader.js`、`Replay.framework.js`、`Replay.data` 和 `Replay.wasm`。粒子导出使用单独的临时工程，构建日志在 `.agent-local/effect-build/build.log`。

```sh
"$UNITY" -batchmode -nographics -quit -buildTarget WebGL \
  -projectPath "$PWD/unity/Replay" -executeMethod ReplayBuild.Build
python -m index.replay_effects --unity "$UNITY" --stories public/data/stories \
  --out .agent-local/effect-build --destination .local/replay/effects
```

最后从 `.local/replay/` 收集输入。输出必须是新目录。若没有若恋路线表，省略 `--love-routes` 参数，未匹配的分支在最后一幕结束，不显示推测的结局名。

```sh
python -m index.replay_kit .local/replay-inputs --stories public/data/stories \
  --love-routes /path/to/love-routes
python -m index.replay_kit --verify .local/replay-inputs
tar -czf .local/replay-inputs.tar.gz -C .local replay-inputs
```

`kit.json` 记录文件校验值和粒子的原始资源版本。播放器或着色器变化时重建 WebGL，新增或更新剧情粒子时重新导出特效。更新字库、基础素材或结局表后也要重新收集输入。人物、服装、发型、饰品、动作、场景、舞台、影片和音效由更新器从原包转换。角色与场景贴图保留原始分辨率和已有的多级纹理。纯译文或翻译进度变化可复用已有的重放资源。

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

在命令末尾加上 `--packed`，可直接读取同一发布目录下 `public-export/replay/` 中的模型、动作和 MV 压缩数据。校验程序会比对清单中的 SHA-256，并在内存中解压所读取的 JSON。仍需保留本地剧情、贴图、语音索引和其他演出文件。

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

# 1024｜DEV｜阶段 3 教材阅读器审核第 1 轮

本轮按 `docs/tasks/phase3-review-1.md` 修改，基于 `aa01f30`。没有提交、合并、打包，没有写阶段 2 缓存或试用档案的 content/。下面先列本轮结果；后面的第一版交接是历史记录，不表示本轮已实测。

## 本轮改动

- `src/v3/textbook/model.ts`：侧边媒体先列 `locations[].page` 属于当前单／双页的媒体（包括有热点坐标的），再列当前页所属单元中没有页码的媒体；不重复列跨双页的同一媒体。无单元且无页码的媒体仅留在书的目录页。
- `src/v3/textbook/Textbooks.tsx`、`Reader.tsx`、`PageSurface.tsx`：书架、目录、阅读栏及 iframe 标题统一用 `sourceRef.label`；单页栏目显示 `p.22`。B1/B2 开放与扫描书相同的整页 2 倍缩放，文字层和热点共用画布变换，按钮或 Esc 还原；测量不受放大后出现的滚动条影响。未编号页不再通过 `null === null` 挂上未知页码媒体的热点。
- `scripts/content/textbooks/layout.mjs`：计算变换后的图片框，面积大于页面一半的不导出为图片热点；恰好一半保留。原版 HTML 的底图及资源保持完整。
- `scripts/phase3/reimport.mjs`：重导后逐页校验图片面积；全书只有大底图时允许零个图片热点。
- 测试：更新 `src/v3/textbook/model.test.ts`、`PageSurface.test.tsx`，新增 `Textbooks.test.tsx`；更新 `server/textbooks/images.test.js`、`import.test.js`。覆盖媒体归属、单双页、短名、页码区间、图片边界、背景资源保留、放大坐标与还原操作。
- `scripts/phase3/create-fixture.mjs`、`tests/e2e/phase3-textbook.spec.ts`：自编夹具增加 B2 HTML 书、长短名差异、单页栏目和各种媒体归属。共 9 个场景，包括 B1/B2 在 1040×700、1440×960 放大后的文字／图片／音视频坐标、划选、点击热点、Esc 和按钮还原、axe。

## B1 的 Piste 42、43 为什么每页都出现

本轮只读检查了试用档案的 `textbooks/latelier-b1/manifest.json`：

- 两条媒体的顶层 `page`、`unit` 以及 `locations[0].page` 都是 `null`。
- `locations[0]` 仍有图标 `bbox`，`publisherPage: 67`、`order: 67`。
- 对应页面记录为 `key: "front-67"`、`page: null`、`pageEvidence: "unnumbered"`，源文件是 `page67.xhtml`。
- 导入器只有识别到印刷页脚，或页面本身在出版方导航中时，才确认印刷页码；该页在现有导出中没有确认页码，媒体因此也没有确认的页码和单元。出版方页序 67 不等于已确认印刷页码。
- 旧 `sideMedia()` 允许无页码且 `unit == null` 的媒体出现在任意阅读页。本轮去掉该分支，并阻止空页码热点匹配；42、43 保留在目录的「未标页码和单元的媒体」。未修改阶段 2 页码／单元导入规则，也未猜配到第 4 单元。

同时只读核对了 B1 p.171：唯一图片框为 1245.106×2048.21，页面为 1509×2048，约占 82.5%，新规则将其排除。阅读器整页放大会保留原版页面、文字层和媒体热点。

## 本轮已执行的检查

- `pnpm lint`、`pnpm typecheck`：通过。
- 相关 Vitest：11 个文件、65 项通过。Node 输出了现有 `localStorage` 实验性环境提示，不影响结果。
- 用当前筛选函数只读回放真实 manifest：A1 p.30 仅保留第 2 单元视频；A2 p.18–19 保留 Piste 4、5、6 和第 1 单元视频；B1 p.170–171 保留 Piste 123、124；B1 全书没有一页再列 42／43。对现有 p.171 HTML 运行新的图片坐标提取，得到 0 个图片热点。这些是数据／函数检查，不是窗口实测，也没有写回教材库。
- `bash scripts/phase3/run-e2e.sh --list`：成功生成自编夹具并收集 9 个场景；未启动 Chromium，未执行 e2e／axe，未生成本轮浏览器截图。
- `reimport.mjs --check`：只读预检 B1 144 段、B2 162 段缓存通过，均返回 `imported: false`。
- `git diff --check`：通过。
- 本轮交接的 6 个 Bash 命令块均通过 `bash -n`；没有执行其中的重导、浏览器、复制或原生启动步骤。

没有实际运行真实 B1/B2 重导、Chromium/Vision/Whisper、原生窗口截图或七书验收；没有构建本轮安装包。源码与单元测试通过不代表上述实测通过。

复跑本轮相关测试：

```bash
pnpm test src/v3/textbook src/v3/reading/selection.test.tsx src/v3/reading/SelectionTranslate.test.tsx src/v3/examples/Examples.test.tsx server/textbook-progress.test.js server/textbooks/images.test.js server/textbooks/import.test.js server/textbooks/phase3-runner.test.js
```

## Claude 在沙盒外执行本轮

从本工作目录执行。使用本轮独立的 `tmp/phase3/review-1/content` 输出目录；阶段 2 缓存只读，试用档案 content/ 只读。

### 1. 重导 B1、B2

```bash
(
  set -e
  for book in latelier-b1 latelier-b2; do
    node scripts/phase3/reimport.mjs \
      --book "$book" \
      --cache-root ../codex-phase2b/tmp/phase2 \
      --private-root "$HOME/Documents/法语学习/private-data" \
      --to tmp/phase3/review-1/content
  done
)
```

脚本只使用既有的渲染、Vision、chunked-v2 转写缓存；不启动 Chromium/Vision/Whisper，没有缺缓存回退。缺缓存会明确失败。成功后报告写到 `tmp/phase3/review-1/content/<id>-phase3-report.json`，并回读页文件、图片面积和资源。需要再次只读预检时，在命令末尾加 `--check`。

### 2. e2e、axe 与浏览器截图

```bash
bash scripts/phase3/run-e2e.sh
```

等价于先生成 `tmp/phase3/e2e-content` 自编教材库，再以 `PARCOURS_CONTENT_DIR="$PWD/tmp/phase3/e2e-content" pnpm test:e2e --grep 教材` 运行。学习记录由 Playwright 配置隔离。新增放大截图写到 `tmp/phase3/screenshots/b1-zoom-1040x700.png`、`b1-zoom-1440x960.png` 以及对应 `b2-zoom-*.png`；原有 reader 和 scan-audio 截图也会生成。

### 3. 合并、重建后的原生验收

合并和打包由 Claude 按 `docs/macos-distribution.md` 执行。本轮不新增产品决定；七书验收仍使用临时副本，不回写原试用 content/。先将另外五本复制到本轮临时库，目标已存在即报错：

```bash
(
  set -e
  trial_content="$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content"
  target_content="$PWD/tmp/phase3/review-1/content"
  for book in latelier-a1 latelier-a2 latelier-a1-cahier latelier-b1-cahier latelier-b2-cahier; do
    if [ -e "$target_content/textbooks/$book" ]; then
      echo "目标已存在，请先检查，不自动覆盖：$book" >&2
      exit 1
    fi
    cp -R "$trial_content/textbooks/$book" "$target_content/textbooks/$book"
  done
)
```

确认七本书齐全，退出旧试用窗口，再以新的独立档案启动**已重建**的试用 App（如果产物位于其他目录，只改 `trial_app`）：

```bash
(
  set -e
  trial_app="$PWD/build/Parcours.app"
  [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$trial_app/Contents/Info.plist")" = 'com.xiu.parcours.trial' ] || { echo '必须使用已重建的试用版' >&2; exit 1; }
  trial_profile="$PWD/tmp/phase3/review-1/native-profile"
  mkdir -p "$trial_profile/home" "$trial_profile/data" "$trial_profile/learn" "$trial_profile/tmp"
  open -n "$trial_app" \
    --env HOME="$trial_profile/home" \
    --env TMPDIR="$trial_profile/tmp/" \
    --env PARCOURS_DATA_DIR="$trial_profile/data" \
    --env PARCOURS_LEARN_DIR="$trial_profile/learn" \
    --env PARCOURS_CONTENT_DIR="$PWD/tmp/phase3/review-1/content" \
    --env PARCOURS_WEB_STORE_ID="F5C4C046-C539-4D75-B883-EADFA9785D84"
)
```

在试用版停到本轮验收页面后截图（更换文件名可保留各书、普通／放大状态）：

```bash
swift scripts/phase3/capture-trial.swift 1040 700 tmp/phase3/review-1/screenshots/trial-1040x700.png
swift scripts/phase3/capture-trial.swift 1440 960 tmp/phase3/review-1/screenshots/trial-1440x960.png
```

重点回查 A2 p.18–19、A1 p.30 的媒体列表，B1 全书 42／43 不再误挂、p.171 大底图没有图片热点，B1/B2 整页放大后的划选、音视频热点和还原；书架、目录、阅读栏短书名，以及单页栏目页码。七书键盘验收和两本练习册的已知单元映射缺口仍按第一版边界处理。

---

## 第一版交接（aa01f30，历史记录）

代码和脚本已写好；尚未把源码验证当作七本书的实际验收。没有提交 Git，没有修改阶段 2 缓存或试用档案的 content/。

### 文件改动

- `src/v3/textbook/`：`types.ts`、`model.ts`、`api.ts`、`context.ts`、`BookLayout.tsx`、`Textbooks.tsx`、`Reader.tsx`、`PageSurface.tsx`、`AudioBar.tsx`、`MediaOverlay.tsx`、`textbook.css`，以及 `model.test.ts`、`PageSurface.test.tsx`、`AudioBar.test.tsx`。
  - 课本列表、目录、上次阅读页与单元已看页数；练习册音频分组。
  - 原版 iframe / 扫描图、段落内透明文字层、印刷页码跳转、奇偶配对的单／双页、预加载下一页。预加载不记进度。
  - 跨翻页保留音频；播放、暂停、跳 10 秒、进度、语速；视频字幕默认关闭；图片放大／扫描页 2 倍放大；键盘和焦点恢复。
- `src/v3/App.tsx`、`src/v3/pages/Library.tsx`：新增书架入口和教材路由。
- `src/v3/reading/SelectionTranslate.tsx`、`selection.ts`、`src/v3/examples/anchors.ts`：出处使用 `sourceLabel()`；按导入段落映射选区，处理断行连字符且拒绝跨段；例句返回教材页。
- `server/textbook-progress.mjs`、`server/index.mjs`、`docs/architecture-v4.md`：追加 `textbook.jsonl` 及 GET/POST 路由，10 分钟去重、按事件计算进度；服务端从教材目录确定单元归属。
- `scripts/content/textbooks/layout.mjs`、`epub.mjs`、`display.mjs`：只补 `images: [{ src, bbox }]`；从 CSS 类取得坐标，排除小装饰图，原图走同源 assets 路径。
- `server/textbooks/index.mjs`：明确禁止脚本和连接，限制同源嵌入；页面 CSP 保留本地 CSS、字体、图片。
- `server/textbook-progress.test.js`、`server/textbooks/images.test.js`、`import.test.js`、`phase3-runner.test.js`：进度持久化、并发去重、图片导出、CSP、重导脚本的缓存和输出边界。
- `tests/e2e/phase3-textbook.spec.ts`、`tests/fixtures/textbook-invented-video.webm`、`playwright.config.ts`：自编教材的键盘全流程，包含翻页、划选、收藏、音频、视频字幕、图片、缩放、进度和 axe；Playwright 明确隔离 content 和 learn 目录。
- 本目录：`reimport.mjs`、`create-fixture.mjs`、`run-e2e.sh`、`capture-trial.swift` 及本说明。视频夹具是生成的测试图案，不含教材内容或录音；运行夹具生成器不需要 ffmpeg。

### Claude 在沙盒外运行

从本工作目录运行以下命令。重导脚本与第 6 轮 import 使用相同的字形映射、渲染图、Vision 和 chunked-v2 转写缓存，校验原文指纹；缺缓存即失败，没有 Chromium/Vision/Whisper 回退。

#### 1. 重导 B1、B2

```bash
for book in latelier-b1 latelier-b2; do
  node scripts/phase3/reimport.mjs \
    --book "$book" \
    --cache-root ../codex-phase2b/tmp/phase2 \
    --private-root "$HOME/Documents/法语学习/private-data" \
    --to tmp/phase3/content
done
```

`--check` 可只读预检。默认执行真正重导，再回读所有页的 images、原图文件和 manifest，报告写到 `tmp/phase3/content/<id>-phase3-report.json`。它不覆盖试用库，不能把 `--to` 改到当前工作目录 tmp/ 之外。

#### 2. e2e、axe 与浏览器截图

```bash
bash scripts/phase3/run-e2e.sh
```

脚本实际执行：

```bash
node scripts/phase3/create-fixture.mjs --to tmp/phase3/e2e-content
PARCOURS_CONTENT_DIR="$PWD/tmp/phase3/e2e-content" pnpm test:e2e --grep 教材
```

这会构建开发测试页面，使用两本各 3 页的自编教材和一本自编音频册；只有翻译服务被 mock，其余教材／进度／修改记录接口使用真实的本地服务。截图写到：

- `tmp/phase3/screenshots/reader-1040x700.png`
- `tmp/phase3/screenshots/reader-1440x960.png`
- `tmp/phase3/screenshots/scan-audio-1040x700.png`
- `tmp/phase3/screenshots/scan-audio-1440x960.png`

这些是浏览器夹具截图，不能替代试用版截图。

#### 3. 合并、重建后，在试用版做七书验收

合并、打包仍由 Claude 按任务单和 `docs/macos-distribution.md` 处理。本阶段没有执行这两步。

试用档案 content/ 保持只读。要使用新导出的 B1/B2 并验收七书，先把其余五本复制到工作目录的临时内容库（以下命令拒绝覆盖已有目标）：

```bash
trial_content="$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content"
for book in latelier-a1 latelier-a2 latelier-a1-cahier latelier-b1-cahier latelier-b2-cahier; do
  if [ -e "tmp/phase3/content/textbooks/$book" ]; then
    echo "目标已存在，请先检查，不自动覆盖：$book" >&2
    break
  fi
  cp -R "$trial_content/textbooks/$book" "tmp/phase3/content/textbooks/$book" || break
done
```

确认七本书齐全后，退出旧试用窗口，打开**已重建且 bundle ID 为 `com.xiu.parcours.trial`** 的应用。可用独立临时档案启动；不要打开正式版，也不要将重导内容拷回原试用档案：

```bash
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' build/Parcours.app/Contents/Info.plist
# 上一步必须是 com.xiu.parcours.trial，之后才运行：
mkdir -p tmp/phase3/native-profile/home tmp/phase3/native-profile/data tmp/phase3/native-profile/learn tmp/phase3/native-profile/tmp
open -n "$PWD/build/Parcours.app" \
  --env HOME="$PWD/tmp/phase3/native-profile/home" \
  --env TMPDIR="$PWD/tmp/phase3/native-profile/tmp/" \
  --env PARCOURS_DATA_DIR="$PWD/tmp/phase3/native-profile/data" \
  --env PARCOURS_LEARN_DIR="$PWD/tmp/phase3/native-profile/learn" \
  --env PARCOURS_CONTENT_DIR="$PWD/tmp/phase3/content" \
  --env PARCOURS_WEB_STORE_ID="D1B84A38-650D-46F0-A48D-7B4566D86F42"
```

原生 FeatureServer 会继承上述目录变量。所有新阅读记录和划选修改写到 tmp 副本。若新 App 是从另一个合并目录构建，将 `build/Parcours.app` 替换为该产物的绝对路径；内容库仍指向本工作目录的 tmp/phase3/content。

在试用版停到要验收的教材页，分别运行：

```bash
swift scripts/phase3/capture-trial.swift 1040 700 tmp/phase3/screenshots/trial-1040x700.png
swift scripts/phase3/capture-trial.swift 1440 960 tmp/phase3/screenshots/trial-1440x960.png
```

截图脚本只操作 `com.xiu.parcours.trial`，先回读窗口尺寸再截图；不会自动授予辅助功能／屏幕录制权限。缺权限或尺寸受屏幕限制会明确失败。

按 `docs/qa-protocol.md` 用键盘走通每本书一个单元，检查原版布局、媒体位置、页码、选区与进度；两本音频练习册的数据缺口见下面。

### 本次已执行的验证

- `pnpm typecheck`：通过。
- `pnpm lint`：通过。
- 相关 Vitest：累计 10 个文件、53 项通过。覆盖新增逻辑和现有划选／例句回归。
- `pnpm build`：通过；Vite 报当前主包约 598.81 kB，超过其 500 kB 提示阈值。未扩大范围做拆包。
- `bash scripts/phase3/run-e2e.sh --list` 测试收集：5 个教材场景可收集。未启动 Chromium，未执行 axe，也未生成浏览器截图。
- `capture-trial.swift`：`swiftc -typecheck` 通过；没有启动截图或操作原生窗口。
- `reimport.mjs --check`：B1 的 144 段、B2 的 162 段缓存预检通过；没有重导真实书。
- `git diff --check`：通过；没有提交。

可重跑相关测试：

```bash
pnpm test src/v3/textbook src/v3/reading/selection.test.tsx src/v3/reading/SelectionTranslate.test.tsx src/v3/examples/Examples.test.tsx server/textbook-progress.test.js server/textbooks/images.test.js server/textbooks/import.test.js server/textbooks/phase3-runner.test.js
```

### 需要 Claude 决定

实际只读检查试用 manifest：B1 练习册 148 段音频、B2 练习册 80 段，均 `pageCount: 0`、`units: []`、全部 `media[].unit: null`。阶段 2 的音频导入也明确保留这一缺口。

因此当前实现按已有单元分组，未知的显示「未标单元」，不会根据音轨编号猜单元。需要 Claude 提供／安排核对「音轨 → 单元」映射，或者将这两本本轮验收明确为音频播放；本阶段遵守“不改阶段 2 导入逻辑（images 除外）”，没有擅自补配对。

真实 B1/B2 的图片框与原书版面、原生 WebKit 下的媒体／划选、七本书的单元流程，均仍待沙盒外实际验证。

# 阶段 5：Claude 沙盒外验收

## 审核第 3 轮：题目之间不互相泄露答案（2026-10-29）

本轮按 `docs/tasks/phase5-review-3.md` 实现，未提交 Git。下方第 1、2 轮及原阶段 5 的说明保留作历史交接；本轮以本节为准。保留 Claude 在第 2 轮合并后修改的 `requireEnough`：等级最低数只用于目录和候选要求，核对、盲猜和最终选题后有一道合格题就返回，全部为 0 才报错。不改目录门槛、作答顺序或等待提示，不加依赖。

改动文件：

- `server/listeningQuestions.mjs`：按词唯一性、最终选题、起草提示词和缓存版本。
- `server/listeningUniqueness.test.js`、新增 `server/listeningSelection.test.js`、`server/listeningMaterials.test.js`：自编夹具测试与服务端缓存验证。
- `scripts/phase5/fixture.mjs`：自编大意题改用不包含听写答案的题干和选项；现有 A1 1 道大意 + 5 空、B1 2 道大意 + 8 空的交互场景不变。
- 新增 `scripts/phase5/run-review3-e2e.sh`、本文件：本轮浏览器验收命令与结果边界。

三条规则都在 `server/listeningQuestions.mjs`：

1. `uniqueGap` / `gapContext`：按 NFC、小写、统一撇号后的法语词序列比较，忽略词间标点、换行和多余空格；数字、含撇号或连字符的词仍按现有分词规则算一个词。`___` 只匹配一个完整词，包含重叠位置；替回答案和通配都只能匹配同一唯一位置。先尝试原题面，再依次补前一句、后一句，仍有歧义就丢弃。输出始终按原文偏移逐字切取，不把规范化文本当成题面。
2. `selectListeningQuestions`：听写按原文位置排序，以 NFC、小写、统一撇号后的答案去重，保留第一个合格空；重音区别保留，遵循现有答案规范化。
3. 同一最终选题函数先选大意题，再检查所有入选大意题的题干和全部选项。按忽略大小写、统一撇号、去重音后的完整词匹配听写答案；法语省音和连字符旁的词也检查，避免把 `an` 当成 `dans` 的命中。泄露就丢该听写空，大意题优先；未入选的大意题、作答后才显示的原句依据和解释不参与泄题判断。`levelPrompt` 同时要求起草时避开这些词、不要重复挖同一答案。

等级出题顺序为：核对原文与词的可用性、听写唯一性（必要时补上下文）→ 把核对后的候选全集交给盲猜（最多 4 道大意、16 个听写候选）→ 去掉猜中的题 → 最终选大意、答案去重和泄题 → 按目标数截取。不会为了凑数补回猜中的题；筛选后不足目标就按实际返回。唯一性补上下文放在盲猜之前（Claude 合并时改），盲猜看到的就是学习者看到的句子。等级缓存版本从 `listening-level-v3` 升为 `listening-level-v4`，旧文件保留但不再命中；新缓存重读复用最终选题校验，含歧义、重复或泄题的缓存重新生成，只剩大意题的合格缓存正常复用。

Codex 已执行：

- `pnpm lint`、`pnpm typecheck` 通过。
- `pnpm test`：3104/3106 通过，248 个测试文件通过、2 个失败。本轮相关测试全部通过，包含标点/大小写/空白歧义、补上下文、一个词通配与重叠位置、规范化答案去重、题干/正确选项/干扰项泄题、去重音/省音比较、盲猜先于最终选题、不足目标仍返回、只剩大意题的落盘与复用，以及三种不合格缓存重新生成。
- 全量两项失败与第 2 轮交接一致，两个模块均未修改：`server/cahiersIndex.test.js:93` 的 macOS 法语拼写服务返回空 `fixes`；`server/shutdownDeadline.test.js:10` 超过 3000 ms。本轮未扩大范围修复。
- `bash -n scripts/phase5/run-review3-e2e.sh`、`git diff --check` 通过。新脚本以 `--workers=1 --list` 实际生成临时自编内容库并列举现有 4 个阶段 5 场景；没有启动 Chromium，不能据此认定 e2e 通过。
- 检查日志：`/tmp/parcours-phase5-review3-{lint,typecheck,test,e2e-list}.log`。首批相关测试另存于 `/tmp/parcours-phase5-review3-targeted.log`（102 条通过；之后追加的 4 条缓存用例已包含在全量测试中）。

Claude 在沙盒外运行 Chromium 验收：

```bash
bash scripts/phase5/run-review3-e2e.sh --workers=1
```

如需连同既有主线、单元测验、RFI 和阶段 3 回归一起运行，沿用分夹具的脚本：

```bash
bash scripts/phase5/run-e2e.sh --workers=1
```

新脚本每次建立新的自编内容库；Playwright 另建隔离 learn 目录，不复用运行中的服务。音频为合成 WAV，模型响应由替身提供。浏览器日志及报告预定输出到 `tmp/phase5/review3/`，两种窗口尺寸/左栏状态截图沿用 `tmp/phase5/screenshots/`。当前只完成列举，没有本轮运行截图或 axe 结果。

未实际运行：Chromium/e2e、截图/axe、原生 App、打包、Whisper 和真实模型。试用档案及 `private-data/` 未写入；测试只用自编夹具、临时目录和模型替身。本轮未改变转写，不需要新增真实 Whisper 验证；下方历史的私有教材、Whisper、真实出题命令不属于本轮测试范围。

## 审核第 2 轮：唯一听写空、A1–A2 题量与等待进度（2026-10-29）

本轮实现按 `docs/tasks/phase5-review-2.md`，未提交。仅使用自编夹具、合成 WAV 和模型替身；未调用真实 Codex、DeepSeek 或 Whisper，未写试用档案或 `private-data/`。以下第 1 轮及原阶段 5 的记录作为历史交接保留；本轮规则与执行范围以本节为准，历史真实模型命令不属于本轮测试。

改动文件：

- 服务端：`server/listeningQuestions.mjs`、`server/listeningRules.mjs`、`server/listeningMaterials.mjs`、`server/index.mjs`；新增 `server/listeningResponse.mjs`。
- 界面与请求：`src/v3/api.ts`、`src/v3/pages/Listening.tsx`；新增 `src/v3/listening/preparation.ts`、`ListeningPreparation.tsx`、`questionsStream.ts`。
- 单元测试：`server/listeningMaterials.test.js`、`src/v3/pages/Listening.test.tsx`；新增 `server/listeningUniqueness.test.js`、`server/listeningResponse.test.js`、`src/v3/listening/ListeningPreparation.test.tsx`、`questionsStream.test.ts`。
- 浏览器夹具及交接：`scripts/phase5/fixture.mjs`、`tests/e2e/phase5-listening.spec.ts`、`tests/e2e/listening.spec.ts`、本文件；新增 `scripts/phase5/run-review2-e2e.sh`。

听写唯一性由 `server/listeningQuestions.mjs` 的 `uniqueGap` / `gapContext` 实施。沿用空白和撇号规范化，但输出始终从原文偏移逐字切取。替回答案的引文必须只有一个位置，`___` 作为一个完整法语词的通配符（含数字、撇号、连字符）也必须只匹配一个位置；匹配计数包含重叠位置。有歧义时依次尝试原文前一句、后一句，各自重新做两项检查；两种上下文都不唯一就丢弃。相同挖空词位置去重，保留原文顺序。等级题目缓存版本升为 `listening-level-v3`，旧缓存不再命中，保留旧文件；新缓存重读也核对唯一性及上下文，不能直接放回有歧义的旧题面。

题量阈值在 `server/listeningRules.mjs`。A1/A2 的目标为：12–39 个可用词 1 道大意，≥40 个可用词 2 道大意；听写目标 5 空，候选不足可保留 3–5 空。最低大意仍为 1 道；目录判定该题型不可用时相应最低数为 0。低于最低数则明确报错，不能用盲猜答中的题补足。B1/B2 仍是 2 道大意、8 空。`MIN_GIST_WORDS = 12`、`WORDS_PER_GAP = 4` 保留，因此 A1/A2 听写至少 12 个可用词，B1/B2 至少 32 个，还须达到原有可挖空词数；高频词规则不变。可用词统计复用 `usableListeningWords`，未核对的词不计入 40 词门槛。

预计时间统一在 `src/v3/listening/preparation.ts`：low 60 秒、medium 120 秒、high 180 秒、xhigh 300 秒、max 420 秒、ultra 600 秒。high 依据 Claude 的约 3 分钟实测，其余是待实测校准的粗略估计，不是超时上限，不改变请求强度。服务端回报实际采用的已保存强度，优先于请求携带的值。沿用项目现有 POST/NDJSON 方式，回报「读取原文 → 起草题目 → 核对原文 → 盲猜过滤 → 保存题目」，兼容原 JSON 客户端；没有新增依赖。等待区每秒显示已等待时间，第一遍播放不受出题阻塞；超过预计时间两倍显示「比平常慢」和「先只听」。选择只听会取消待完成请求，保留当前播放位置，不写答题成绩；重试重新计时。

Codex 已执行：

- `pnpm lint`、`pnpm typecheck` 通过。
- `pnpm test`：3077/3079 通过，247 个测试文件通过、2 个失败。本轮相关 7 个文件共 111 条用例均通过；覆盖唯一性、39/40/41 词、过滤后最低题数及缓存、六档预计时间、服务端步骤回报、流式错误/取消，以及等待时播放和超时后只听的 DOM 模拟。
- 全量仍失败于历史交接中的两个未改动模块：`server/cahiersIndex.test.js` 的 macOS 法语拼写服务返回空 `fixes`；`server/shutdownDeadline.test.js` 的同一场景超过 3000 ms。没有扩大本轮范围修复。
- `bash -n scripts/phase5/run-review2-e2e.sh`、`git diff --check` 通过；脚本以 `--workers=1 --list` 实际生成临时自编内容库并发现 4 个阶段 5 场景。`--list` 没有启动 Chromium，不等于 e2e 通过。
- 最终检查日志：`/tmp/parcours-phase5-review2-{lint,typecheck,test,e2e-list}.log`。两份修改过的 e2e 文件合并列举共 9 个场景（阶段 5 为 4 个，旧 RFI 为 5 个）；没有启动浏览器。

Claude 在沙盒外运行本轮 4 个阶段 5 场景（既有 A1、B1、短音轨，加等待可播放）：

```bash
bash scripts/phase5/run-review2-e2e.sh --workers=1
```

只检查新增等待场景：

```bash
bash scripts/phase5/run-review2-e2e.sh --workers=1 --grep '等待显示秒数'
```

需要连同既有主线、单元测验、RFI 和阶段 3 回归一起验收时，沿用按夹具分组的原脚本：

```bash
bash scripts/phase5/run-e2e.sh --workers=1
```

本轮脚本每次创建自编教材临时目录，Playwright 另建隔离 learn 目录，不复用运行中的服务。新增用例把题目响应挂起到主动放行，检查 high 约 3 分钟、秒数增长、键盘播放第一遍、等待时两种窗口大小/左栏状态截图及 axe，题目返回后答题焦点与播放次数保留。A1 夹具更新为 1 道大意 + 5 空；旧 RFI 等待断言同步更新。报告与日志输出到 `tmp/phase5/review2/`，等待截图预定输出到 `tmp/phase5/screenshots/waiting-*.png`。当前只有列举输出，没有运行截图或浏览器验收结果。

未实际运行：Chromium、截图/axe、原生 App、打包、Whisper 和真实模型。此次没有更改转写流程；已有 `server/listeningMaterials.test.js` 用转写替身验证无原文及短转写缓存，不需要真实 Whisper 验证本轮规则。历史第 3 节的 Whisper 脚本保留，但不纳入本轮自编夹具验收。

## 审核第 1 轮：短音轨（2026-10-29）

本轮只用自编夹具和模型替身；不调用真实 Codex、DeepSeek 或 Whisper。下方原阶段 5 的真实模型验收步骤是历史交接，不属于本轮执行范围。试用档案及 `private-data/` 保持只读。

最低词数和题数统一在 `server/listeningRules.mjs`：大意题至少 12 个可用词；A1/A2 保留 1 道大意题、目标 4 空、最低 3 空；B1/B2 保留 2 道大意题、目标及最低 8 空。大意和听写分别判断，两者都不足就只听。A1/A2 的高频词规则仍是可靠课本原文中同一词形至少出现 3 次。

目录读取已有原文、完整识别草稿和 learn 下的转写缓存，不启动转写。没有原文的音轨首次进入才沿用本机转写；短转写在 `learn/listening-transcripts/` 保存 `listenOnly` 结论，后续目录和入口复用缓存文字判断。音频内容更换会使缓存失效，导入可靠原文后重新判断。只听不会写 `listening.jsonl` 答题成绩，实际播放覆盖 ≥80% 仍由唯一播放器写 `mainline.jsonl` 的 `listened`。

Claude 在沙盒外运行本轮的三个 Chromium 场景（A1、B1、短音轨）：

```bash
bash scripts/phase5/run-review1-e2e.sh --workers=1
```

只跑新增短音轨场景：

```bash
bash scripts/phase5/run-review1-e2e.sh --workers=1 --grep '短音轨只听'
```

脚本创建全新的自编教材目录；Playwright 配置另建 learn 目录，不复用运行中的服务。短音轨为 4 词自编原文及合成 WAV，验证今天页无「先盲听」、目录标「只听（太短，不出题）」、普通播放后 `listened` 落盘、重开仍不出题；同时断言没有出题请求或答题成绩写入。包含键盘操作、两种窗口尺寸/左栏状态截图和 axe；日志及报告在 `tmp/phase5/review1/`，截图在 `tmp/phase5/screenshots/listen-only-*.png`。这些由 Claude 执行后生成，Codex 未运行浏览器。

本轮无原文 → 短转写 → 缓存 → 再进入的路径已用 `server/listeningMaterials.test.js` 中的转写替身覆盖；不需要真实 Whisper 验证门槛。既有 `transcribe.mjs` 已兼容只听返回值，若后续另行验收真实 Whisper，仍按下方第 3 节命令在沙盒外运行，不调用云模型、不下载、不写内容库。

Codex 本轮检查：`pnpm lint`、`pnpm typecheck` 通过；5 个相关测试文件 87/87 通过。全量 `pnpm test` 为 3040/3042 通过，仍失败于下方列出的 `cahiersIndex.test.js` 拼写服务断言和 `shutdownDeadline.test.js` 3000 ms 超时，两个模块均未修改。日志在 `/tmp/parcours-phase5-review1-{lint,typecheck,targeted,test}.log`。另已实际生成自编夹具并读回目录和 WAV，确认 A1 两条音轨中只有长音轨可盲听；Playwright 仅执行 `--list`，发现本文件 3 个场景，不代表浏览器验收通过。未打包、启动或实测 App。

本阶段不提交、不写现有试用档案、不写 `private-data/`。以下 Chromium、Whisper 和真实出题步骤由 Claude 在沙盒外执行；Codex 没有执行它们。

## 1. 静态检查和单元测试

在 `.worktrees/codex-phase5`：

```bash
pnpm lint
pnpm typecheck
pnpm test
```

Codex 最后一轮为 3027 / 3029 通过。未改动模块的两项失败在单独复跑中仍存在，需要沙盒外核实：

```bash
pnpm test server/cahiersIndex.test.js server/shutdownDeadline.test.js
```

- `cahiersIndex.test.js`：macOS 法语拼写服务的 `fixes` 返回 `{}`，未返回三个预期的连字修正。
- `shutdownDeadline.test.js`：`terminates only its still-parent server when graceful cleanup is blocked` 超过 3000 ms。

## 2. Chromium、键盘、截图、axe 和原有 e2e

```bash
bash scripts/phase5/run-e2e.sh --workers=1
```

如果缺少 Playwright 对应的 Chromium，先在沙盒外执行 `pnpm exec playwright install chromium`。

脚本分别创建阶段 5、阶段 4 主线、大小两种单元测验、阶段 3 旧回归所需的自编内容库；Playwright 每次创建新的 learn 目录。音频是合成 WAV，模型响应由测试替身提供。脚本不会使用真实教材或试用记录。

阶段 5 的两条场景覆盖：

1. 今天页「先盲听」→ A1 答题 → 交卷时保存 → 显示原文 → 重听不改变统计 → 回今天页看到 `listened`；页面阅读仍未完成。重开目录保留上次成绩，「我的」显示三项指标。
2. B1 主线上限 3 遍，暂停继续不增加次数，第 4 遍停用；交卷后可继续播放，结果为 2 道大意题和 8 个听写空。

`tmp/phase5/screenshots/` 保存目录、A1 结果、B1 结果在 1040×700 和 1440×960、左栏展开和收起时的截图；各状态执行 axe 严重/致命问题检查。日志和 HTML 报告也在 `tmp/phase5/`。这些是脚本将生成的产物，当前尚未生成或目视验收。既有 `listening.spec.ts` 的失败保存用例已调整为交卷立即保存。

## 3. 本机 Whisper

只需对无可靠原文的练习册音轨检查。`--media` 使用其 manifest 内的 `media[].id`，不是 Piste 数字；命令只读内容库，自动建立临时转写结果目录：

```bash
node scripts/phase5/transcribe.mjs \
  --content "$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content" \
  --book latelier-b1-cahier --media '填写 manifest 中的音轨 id' --force
```

`--force` 确实调用已安装的本机 Whisper，结果写到新建的 `parcours-phase5-whisper-*` 临时目录；不下载模型，不调用云模型，不输出原文。缺少模型、解码失败、空转写或截断均非成功。去掉 `--force` 则检查 App 使用的选择路径：可靠原文 → 已导入完整 `chunked-v2` 转写 → learn 下的本机转写缓存 → 本机 Whisper。已有转写可读时不会再次运行 Whisper。

## 4. 在试用 App 实际生成一套 A1 题

先按项目已有的本机打包流程生成包含本改动的 `com.xiu.parcours.trial`；不要用旧试用包替代。当前工作区没有打包、安装或启动 App。

只读现有教材和设置，学习记录落到新的临时档案，不写原试用档案：

```bash
phase5_content="$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content"
phase5_settings="$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/learn/settings.json"
bash scripts/phase5/launch-trial.sh "$PWD/build/Parcours.app" "$phase5_content" "$phase5_settings"
```

如果实际重建产物不在 `build/Parcours.app`，第一个参数改为其绝对路径。若原档案没有 `settings.json`，省略第三个参数，在隔离试用的设置页确认用户选择的推理强度。脚本打印新的 learn 目录，只接受试用 bundle ID，并分配独立 WebKit 存储编号。

手动验收：

1. 在隔离试用的设置页确认 Codex 状态和原推理强度。起草仍用 `gpt-6-astra`，盲猜仍用 `deepseek-flash`，不切换或提高强度。
2. 进入「练习 → 课本和练习册盲听 → 选择音频」，展开 A1 当前单元，选标记「大意 + 听写」的音轨。进入会话才发出题请求。这一步会真实调用两个模型，由 Claude 执行。
3. 听完、答题、交卷。核对听写答案与原文、未核对词未挖空、原句依据来自该音轨；核对 A1 的题干与选项为简单法语。返回今天页确认实际播放覆盖 ≥80% 已记为听过，未读页仍未完成。
4. 在脚本打印的临时 learn 目录核对 `listening.jsonl` 的 `sourceRef.media`、`unitRef`、`level`、`playCount` 和题数/对数；查看 `listening-questions/` 的缓存、再次进入同音轨不重新出题。不要把私有题目或原文复制进仓库或截图测试夹具。
5. 在原生窗口检查两种尺寸与左栏状态，走一次键盘操作；浏览器测试不能替代这里的 WKWebView 音频与窗口验收。

如果 A1 当前单元没有可用听写音轨，从同书其他单元挑可靠音轨；不改真实教材的准确度字段。如果过滤后合格题不够，界面显示重试，不会补入猜中的题或不可靠的听写空。

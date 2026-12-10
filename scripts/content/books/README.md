> 两本 DELF B2 备考书的阶段 6c 听读流程见 [prep/README.md](prep/README.md)，它们入考试内容库，不走下文的单元练习题库。

# 阶段 3b · 第 7 轮「第三本书、两栏和横线对齐」（2026-10-29）

本节为当前交接，前六轮保留为历史。完整文件清单、按原因／逐章对比、沙盒外命令见 [第 7 轮中文报告](../../../docs/tasks/phase3b-review-7-report.md)。

- **已改**：坐标分栏、同栏续文、按栏区分重复编号的题答对应、明确边缘空位恢复与重复横线去重；不猜字宽、不按答案数补空。`RECOVERY_VERSION=2` 保留第 6 轮已对齐快照，并继续回算版本 1。未改盲做比对规则或入库门槛。
- **已实际运行**：GP closed、非图片已对齐 **139 → 159 道／632 → 707 小题**；VP A2-B1 **152 → 166 道／1030 → 1119 小题**。本轮新增 **34 道／164 小题**，不是新增入库数。GP 第 18 章新增 3 小题；第 17、41、50 章本轮新增 0。
- **fourth 已预检**：GP **20 道／75 小题**、VP **14 道／89 小题**；排除 first / second / third 全部 ID，每书上限 100 道。按保存的第二批用量和当批费率估计两书 **US$0.004233–0.008467**，真实请求 0。
- **VP B2-C1 待沙盒外导入**：已核对两册 **209 / 33 页**，抽查页没有文字层；`run-review7.mjs render|recognize|detect|digits|import` 已备好。页脚规则必须由实际识别证据确认并写 manifest；未知偏移与题数不预填。章表仍由 Claude 整理，units 可空；新书已接入题库 ID／等级／接口，空映射不进单元。没有导入 DELF。
- **针对未解页补坐标**：`geometry.mjs` / `geometry.swift` 按报告范围运行 Vision，只接收同位置、逐字相同的文字词框；当前两书范围为 GP 47 题页 + 22 答案页、VP 29 题页 + 7 答案页。尚未编译 Swift 或执行真实 Vision；补坐标不是已确认恢复。
- **上下文已去重**：新建题库与旧库适配器都把当前小题替换成 `→ 本题`，其他空为 `…`、顺序不变。仅消费前三批的临时库已回读 **527 + 392 = 919 题**，全部各有一个当前题标记，无上下文 `___`；54 条人工指令改正保留。未写试用档案。
- **最终产物**：`tmp/phase3b/review7-content-path.txt` 指向系统临时根的 **aligned-final/**；`review7-output-path.txt` 指向根目录，含 `fourth-plan.json`、`bank-preview/`、统计与输入哈希证明。21 个输入前后哈希一致；不要使用中间 `aligned/`。
- **验证**：lint、typecheck 通过；最后全量 **2961 通过 / 2 失败**（241 文件），失败仍是法语词典和退出看门狗，证据见报告。测试只用自编夹具。未运行 Chromium／截图、原生 App、三书合并对齐、B2-C1 fourth 预检、真实第四批、试用建库、Whisper、打包或提交。

Claude 的顺序：导入 B2-C1 → 对照原页整理章表 → 三书 realign → 必要时针对未解页 geometry 并在新目录 realign → fourth dry-run → `report-review7.mjs` 自动汇总实际统计 → 真实 fourth → bank → `bash scripts/content/books/run-review7-e2e.sh`。参数和输出路径见报告第 5 节；所有导入／对齐步骤自带回读，无需我再跑一次。

---

# 阶段 3b · 第 6 轮「提高小题对齐率、清理题面显示」（2026-10-29）

本节为当前交接，前五轮保留为历史。完整分类表（每类三例）、逐章对比、文件清单与沙盒外命令见 [第 6 轮中文报告](../../../docs/tasks/phase3b-review-6-report.md)。

- **已改**：`recovery.mjs` 使用已有线段与文字缓存恢复版面／范例／编号／逗号答案；`realign.mjs` 写新目录，`aligned-input.mjs` 回算并核验源哈希；旧已对齐题保持原快照。没有改第 4 轮比对或第 5 轮入库条件。
- **已实际运行**：GP 已对齐 closed 非图片练习 **103 → 139**、小题 **441 → 632**；VP **140 → 152**、小题 **951 → 1030**。重点 GP 第 16 / 30 / 50 章分别新增 **13 / 4 / 5** 小题；第 17 / 18 / 41 章新增为 0，仍需页面结构核对。
- **third 已预检**：只取新对齐且不在 first / second 的题；GP **36 道／191 小题**、VP **12 道／79 小题**，使用新格式 v3。按第二批保存的费率和用量合计估计 **US$0.005894–0.011787**，本轮真实请求为 0。
- **显示已清理**：建库时接回普通折行，保留对话／编号和转换箭头；其他空为 `…`；指令按“人工改正 → 规则清理 → 章节标题”处理。`books/instruction-review.json` 共 **54 条**（GP 52、VP 2）；Claude 另存并填写私有内容库 `books/instruction-corrections.json`，建库默认读取，也可显式指定。今天页区分“本次练习”和“本单元练习”。
- **临时题库已回读**：仅消费 first / second，仍 **383 + 346 = 729 题**；third 未盲做，新增候选未入库。12 个只读输入前后哈希一致。未写试用或真实档案。
- **最终产物**：`tmp/phase3b/review6-content-path.txt` 指向系统临时根的 **aligned-v2**；`review6-output-path.txt` 指向该临时根，含 `third-plan.json`、`content-preview/books/`、哈希证明。不要使用中间试算 `aligned/`。
- **检查**：lint、typecheck 通过；全量 **2946 通过／2 失败**（239 文件），失败仍是法语词典、退出看门狗，见报告。相关 14 文件 177 项通过，最后默认改正读取补充后 bank 11 项通过。
- **未运行**：third 请求、Chromium／截图、原生 App、试用建库、Vision、Whisper、打包或 Git 提交。未加依赖；测试只用自编夹具。

Claude 沙盒外执行 `bash scripts/content/books/run-review6-e2e.sh`，核对今天页 → 语言聚焦 → 加练练习书题与记录回读；临时学习档案和内容均为自编。third 真请求、三批重建试用题库、指令改正及从零重建离线产物的完整命令见报告第 6 节。

---

# 阶段 3b · 第 5 轮「盲做收尾、建题库、接进单元」（2026-10-29）

本节为当前交接，以下第 1–4 轮内容保留为历史。完整文件清单、逐章练习数／入库数、单元对应数、未入库原因、临时产物和 Claude 的命令见 [第 5 轮中文报告](../../../docs/tasks/phase3b-review-5-report.md)。

- **已改**：`rest` 全量剩余批次、多结果目录、章节归属和 `bank.mjs`；只读 `/api/books/exercises`（已挂到 `server/index.mjs`）；前后端 books 题源、稳定短 ID、上下文／范例显示、ac-fle 判分；题源按 ac-fle → 语法 → 变位 → 练习书，语言聚焦上限 `min(全部, 60)`，其余进入加练。
- **已实际运行**：GP 593 / 593、VP 355 / 355 道练习归章，无未归章页。前两批覆盖所有符合抽样条件的练习，rest 两书均 0 题、0 请求、0 美元，已保存完整空批次。临时题库 GP **383**、VP **346**，共 **729** 道；回读及 10 个只读输入的前后 SHA-256 一致。临时根记录在 `tmp/phase3b/review5-output-path.txt`。
- **已通过**：lint、typecheck；18 个相关测试文件 217 项；额外的建库统计修改后 bank 10 项复跑通过；JS/MJS 补充 lint、diff 和 shell 语法检查通过。
- **全量未全过**：最后 `pnpm test` 为 2933 通过 / 2 失败（236 文件）。失败是未改模块的 macOS 法语词典空结果、退出看门狗超时，单独复跑一致；看门狗需要的 `/bin/ps` 被沙盒拒绝。详情和外部复查命令见报告。
- **未实际运行**：Chromium／截图、原生 App、试用档案建库、打包；没有 DeepSeek、Vision、Whisper 调用、依赖增加或 Git 提交。测试全部使用自编夹具。`private-data`、原整书及前两批结果只读。

建库命令 `node scripts/content/books/bank.mjs --from-content <整书目录> --results <第一批目录> <第二批目录> <rest目录> --toc <章节表目录> --to <内容库根>`。题库禁止写进仓库（连 tmp 也不行），可写临时内容库或本轮授权的试用内容库；导入后会复制章节表原字节供运行时哈希核验。第一次批次仍必须使用 `review4-rescore`，不重新请求或改比对规则。

Claude 在沙盒外运行 Chromium：

```sh
bash scripts/content/books/run-review5-e2e.sh
```

这个脚本只创建自编阶段 4 内容夹具，Playwright 自行创建临时学习档案；含练习书作答、保存回读、两种窗口大小和展开／收起截图。rest dry-run、真实请求及试用建库的可直接复制命令在报告里；当前 rest 为空，执行真实请求入口也不会调用模型。

---

# 阶段 3b · 第 4 轮「答题格式与上下文比对」（2026-10-29）

本节是当前交接；下文前三轮保留历史依据。只修改 `scripts/content/books/`、`server/books/`，私有产物写在本工作树 `tmp/phase3b/`。没有提交 Git、发新的 DeepSeek 请求、改接口/界面、建题库或加依赖；第 2、3 轮结果、试用档案、`private-data/` 保持只读。

## 已改文件

- `answer-rules.mjs`：`ANSWER_RULES_VERSION` 1 → 2。集中定义六种 `answerFormat`、open 与 needsImage 分类、答案册清理、可选性数括注、只用本小题文字的双向完整词锚定、非冠词题的开头冠词差异、多空有序比对、多选全部必选与全抄选项检测。保留重音单列和判断/字母格式；不做同义词或语义判分。
- `blind-check.mjs`：payload 每个 `items` / `responses` 都有 `answerFormat`，只从题面推导；提示明确选择题不抄整句、图片信息不足标 unclear。抽样排除 open、needsImage、未对齐及指定旧批次。支持 rescore 专用的 `--from-results`，让整书与上一轮重算来自不同的只读目录。
- `blind-results.mjs`：`BLIND_VERSION` 2 → 3；比对收到本小题题面，图片依赖整题记 unclear 且不成为候选。报告新增 needsImage 指令清单，closed 小题分母排除 needsImage。旧请求题面、modelText、fingerprint 保留；新版本只影响之后的盲做请求，旧批次仍用 rescore。
- `rescore.mjs`：输出来源轮次原口径与按本轮分类的同口径两组比较；另存全书 open / needsImage 侧表。仍无模型或凭据调用，回读新 JSON、复核只读来源。
- `import.mjs`：以后导入保存并核对 needsImage；验证旧规则版本的书库时按旧分类版本核对，不要求重导或修改旧文件。
- `server/books/answer-rules.test.js`（新）：60 项自编夹具测试，覆盖请求格式、上下文两个方向、冠词及限定词反例、断词、四类括注、分隔符顺序、多选漏选、全抄选项、开放题、图片排除及指纹保留。
- `server/books/rescore.test.js`：独立只读结果目录、旧指纹/modelText 保留、禁止 complete/fetch、禁止覆盖任一来源目录。
- 本 `README.md`：本轮交接、实际数字与第二批命令。

## 已实际运行：第 3 轮 → 第 4 轮离线重算

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase3b3
books_previous="$PWD/../codex-phase3b2/tmp/phase3b/full-content"
books_review3="$PWD/tmp/phase3b/review3-rescore"
books_review4="$PWD/tmp/phase3b/review4-rescore"

node scripts/content/books/blind-check.mjs rescore \
  --from-content "$books_previous" --from-results "$books_review3" \
  --to "$books_review4" --batch first
```

本轮已经以同样参数调用 `runRescore`，并注入一旦调用就失败的 complete / fetch。结果已回读；对两书的原 exercises、answers、第一批模型结果和第 3 轮重算结果共 8 个输入文件核对 SHA-256，字节均未变。请求题面、modelText、fingerprint 均保留。新增请求、费用均为 0；JSON 中 `usage` 是首批历史用量。

| 口径 | GP 中级 | VP A2-B1 |
| --- | ---: | ---: |
| 第 3 轮原口径 closed 小题 agree | 95 / 142（66.9%） | 173 / 308（56.2%） |
| 第 4 轮 closed 小题 agree | 106 / 135（78.5%） | 208 / 275（75.6%） |
| 同口径比较：均用第 4 轮分类及图片排除 | 93 → 106 / 135（68.9% → 78.5%） | 166 → 208 / 275（60.4% → 75.6%） |
| 第 4 轮 close-accent / disagree / unclear | 1 / 17 / 11 | 0 / 35 / 32 |
| 首批 open 练习 | 18 / 50 | 10 / 50 |
| 首批 needsImage 练习 | 0 / 50 | 0 / 50 |
| 全书 open 练习（含未对齐、未盲做） | 158 / 593 | 67 / 355 |
| 全书 needsImage 练习（可与 open 重叠） | 21 / 593 | 22 / 355 |
| 全书 open 与 needsImage 重叠 | 13 | 5 |

open / needsImage 是练习数，agree 是小题数；一小题多空必须全部通过。每道图片依赖练习整题退出文字盲做和候选统计。首批 needsImage 为 0 是当前文字规则的检测结果，不是人工确认整批均无需图片。

完整可复查产物（含私有原指令，仅在忽略的 tmp 中）：

- [GP summary.md](../../../tmp/phase3b/review4-rescore/books/.blind-check/gp-intermediaire/first/summary.md)、[VP summary.md](../../../tmp/phase3b/review4-rescore/books/.blind-check/vp-a2b1/first/summary.md)：本批及全书**全部** open / needsImage 原指令、题号、理由、缺文字小题号和统计。
- [GP disagreements.md](../../../tmp/phase3b/review4-rescore/books/.blind-check/gp-intermediaire/first/disagreements.md)、[VP disagreements.md](../../../tmp/phase3b/review4-rescore/books/.blind-check/vp-a2b1/first/disagreements.md)：仅本轮 closed / disagree，分别 17、35 小题，每条保留整题上下文及页面图路径。
- 同目录 `blind-check.json`、`answer-types.json`：完整逐小题结果、模型原文、全书类型侧表。
- [comparison.json](../../../tmp/phase3b/review4-rescore/comparison.json)、[readback-proof.json](../../../tmp/phase3b/review4-rescore/readback-proof.json)、[second-plan.json](../../../tmp/phase3b/review4-rescore/second-plan.json)：前后统计、输入 SHA-256 / 请求指纹复核、第二批实际可抽 ID。

## 分类与比对边界

open 原规则继续保留：free / librement / Créez / Imaginez；答案册明确 Exemple(s) / Réponse(s) possible(s) / Suggestion(s)；selon le modèle 且有多种备选；Que pouvez-vous répondre / plusieurs solutions ou réponses possibles 且有备选；最长单小题备选超过 12 词。

新增 open 指令模式：`D'après vous`、`pourrait / pourraient / pourrai(en)t`、`Interrogez`、`Répondez par le contraire`、`Quelles caractéristiques`、`De quel(s)… auront-elles besoin`。全部规则在 `classifyAnswerType`，完整原指令清单见上面两书 summary。

needsImage 模式：指令含 photo(s)、dessin(s)、image(s)、illustration(s)、observez、regardez；或小题没有自己的文字（编号、空白、横线等），或没有可读小题。按任务单采用保守排除，所以“观察文字表格”也可能被排除，等待页面核对；不根据答案倒推图片题。

仍需 Claude 审核：同义改写、OCR 串题或漏字不会自动算 agree。任务单中的某些概括与当前小题快照不完全相符，例如 VP p133 e1 的职业题答案多出 `est`，但对应题面没有该词；p155 e1 的 `un article de journal` 多出题面没有的 `de`，因此仍留 disagree。VP p61 / p67 / p75 的本批题面都有可读文字且指令未命中图片词；p67、p75 已判 open，不能仅按页码把它们标成图片题。本轮未看图确认这些语义或版面问题。

多选按全部选项比对，因此漏选会从旧 agree 降为 disagree；整句里额外文字只有出现在**该小题**时才放行，不借用指令、范例或邻题。完整抄回选择题全部题面词时记 unclear。多空按顺序，多选按集合；斜线单选备选仍允许任一项。新格式尚未经过真实模型请求验证。

## 第二批命令：由 Claude 看过本轮结果后在沙盒外运行

预检已执行，不发请求：GP 从第 3 轮 72 道变为 **71 道**；VP 从 102 道变为 **100 道**，可全抽 100。排除 first 整批，不用 open、needsImage 或未对齐题补足 GP。

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase3b3
books_previous="$PWD/../codex-phase3b2/tmp/phase3b/full-content"
books_second="$PWD/tmp/phase3b/review4-second"

# 如审核时需要重新预检；这一条不发请求。
node scripts/content/books/blind-check.mjs \
  --from-content "$books_previous" --to "$books_second" \
  --batch second --batch-size 100 --exclude-batch first --dry-run

# Claude 看过 review4-rescore 后，在沙盒外运行；这里会真实发请求。
# 每书最多 100：实际 GP 71、VP 100，使用 BLIND_VERSION=3 的新格式。
node scripts/content/books/blind-check.mjs \
  --from-content "$books_previous" --to "$books_second" \
  --batch second --batch-size 100 --exclude-batch first
```

可按书附加 `--book gp-intermediaire` / `--book vp-a2b1`；同参数同目录重跑继续复用已保存回答。不要把 review3-second 或旧 first 目录改作新版续跑输出。第二批正式请求尚未运行。

## 检查结果与未运行

- `pnpm lint`、`pnpm typecheck`：通过。
- `pnpm test server/books`：8 个文件，147 项通过；全部自编/临时数据，模型调用用假实现。
- 额外以 ESLint recommended / Node globals 检查 books 的 JS/MJS：30 个文件，0 错误、0 警告；`git diff --check` 通过。
- 实际运行仅为离线重算、回读/只读指纹复核、第二批 dry-run；原全书和第一批无需重新导入。
- 没有运行第二批 DeepSeek、人工页面审核、Chromium、Vision、Whisper、App 验收、打包或 Git 提交。本轮无需这三个外部运行时；既有导入命令在下方历史交接，只有后续确需重导时再使用。

---

# 阶段 3b · 第 3 轮「按小题比对与离线重算」（2026-10-29）

本节是当前交接，后文是前两轮历史。本轮只改 `scripts/content/books/`、`server/books/`，没有提交 Git、改接口或界面、加依赖、建题库或发新模型请求。第 2 轮整书和首批结果、试用档案、`private-data/` 只读；新产物在本工作树 `tmp/phase3b/`。

## 修改的文件

- `answer-rules.mjs`（新）：集中纯函数规则，含省略号片段顺序/词边界匹配、选择题字母集合（允许附选项正文）、空白分隔的 `/` 和 `(ou : …)` 备选答案、规范化及 `close-accent`、题型判定、多空小题合并和统计。首批存在 F/V 对 Faux/Vrai，因此仅对明确 « Vrai ou faux » 指令统一这组写法。
- `blind-results.mjs`（新）：逐答题单元比对，再按原小题归并；缺项/重号只让相应小题 unclear。保留每题完整指令、背景、范例、选项、全部题面和页面路径。结果里的顶层 `items` 是小题清单；`results` 保留整题分组及模型原文。只有 closed 且小题 agree 的 `candidate` 为 true；多空小题须每空一致。整题状态仅为辅助统计。
- `blind-check.mjs`：复用新规则，只抽已对齐的 closed 练习；支持只读 `--from-content`、`--exclude-batch` 排除旧批次、`--dry-run` 预检。保留白名单题面、断点续跑、凭据读取和费用逻辑，不切换模型。旧 v1 批次不可直接当新批次续跑，请用 rescore。
- `rescore.mjs`（新）：只用旧 `modelText`、题面和答案快照重算，不调用 complete、fetch 或凭据接口；已有拒答、截断、失败保持 unclear。输出新 JSON/Markdown 并回读，核对源结果未变；另读全书 exercises/answers，写 `answer-types.json` 侧表，原书库不改。
- `import.mjs`：今后导入的每道练习保存 `answerType`、理由、最长小题答案词数；回读复算。旧书库仍可只读验证，`accuracy`、`gradingEligible: false` 不变。本轮没有重新导入整书。
- `server/books/rescore.test.js`（新）、`blind-check.test.js`、`import.test.js`：自编文本与临时目录测试；不把教材正文放进测试。

## 题型规则与审核边界

以下规则集中在 `classifyAnswerType`，输出理由而非语义判分：

1. `free`，或指令含 `librement`、`Créez`、`Imaginez`，判 open。
2. 答案册明确有 `Exemple(s):`、`Réponse(s) possible(s):`、`Suggestion(s):`，判 open。
3. `selon le modèle` 与答案册多个备选同时出现，判 open；仅有模型句不把唯一改写题变成 open。
4. `Que pouvez-vous répondre` 或明确 `plusieurs solutions/réponses … possibles` 与多个备选同时出现，判 open。
5. 一个小题的最长备选答案超过 12 词，判 open。撇号/连字符连起来的词算一个；同一小题多空合并计算；多个备选不相加；未拆分的整题 raw 不当作一个小题计词。

open 全部排除自动判分候选及下一批抽样。`summary.md` 列本批和全书每道 open 的原指令、理由及词数，供 Claude 核对；`answer-types.json` 保存全书逐题分类。

这些仍是规则分类：例如超过 12 词的封闭填空也会被保守排除（首批 GP p.47 e.2 在此列）；没有明确开放证据的同义改写仍会落在 disagree。OCR 点号残缺、答案拆分异常、`(e)` 性数写法及未列出的同义答案不自动放行。disagree 清单是规则仍不一致的待审项，不代表已经人工确认模型错误。

## 已执行：只读首批离线重算

在 **codex-phase3b3** 执行，不使用旧目录作输出：

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase3b3
books_previous="$PWD/../codex-phase3b2/tmp/phase3b/full-content"
books_rescore="$PWD/tmp/phase3b/review3-rescore"

node scripts/content/books/blind-check.mjs rescore \
  --from-content "$books_previous" --to "$books_rescore" --batch first
```

每书输出到 `<to>/books/.blind-check/<书号>/first/`：

- `blind-check.json`：全部小题的四种结果、候选标记、完整整题上下文、保留的模型原文、改前改后统计；`usage` 仍是历史用量，`rescore.newRequests` / `newCostUsd` 均为 0。
- `disagreements.md`：只列 closed / disagree 小题，每条附题目和答案页图路径；不夹入 open、重音接近或 unclear。
- `summary.md`：人读统计、前后比较、本批及全书 open 指令清单。
- `answer-types.json`：全书每道练习的类型侧表，不是题库，也不覆盖原 exercises.json。

两书均已实跑并完成 JSON 回读和旧结果指纹复核。没有新增请求或费用。

| 口径 | GP 中级 | VP A2-B1 |
| --- | ---: | ---: |
| 首批整题 agree（改前 → 改后） | 8 → 15 / 50 | 4 → 14 / 50 |
| 全部小题 agree（改前 → 改后） | 63 → 111 / 191 | 83 → 180 / 350 |
| closed 小题 agree（改前 → 改后） | 53 → 95 / 142 | 78 → 173 / 308 |
| closed 小题一致率（改前 → 改后） | 37.3% → 66.9% | 25.3% → 56.2% |
| closed 小题 close-accent / disagree / unclear（改后） | 3 / 33 / 11 | 0 / 104 / 31 |
| 本批 open 练习 | 17 | 5 |
| 全书 open 练习（含未对齐、未盲做） | 157 / 593 | 59 / 355 |
| 旧整题门槛可留下的 closed 小题 → 新候选 | 32 → 95 | 24 → 173 |

前后 closed 使用同一轮分类；分母包括 unclear、close-accent。旧 comparisons 中缺失的小题算 unclear。整题、小题和入库候选三种数量不混比。

## 第二批：等待 Claude 审核后再发请求

以下命令请求**每书最多 100 道新的 closed、items-aligned 练习**，排除 first 整批（包括 first 中不一致/unclear 的题），不重做首批。

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase3b3
books_previous="$PWD/../codex-phase3b2/tmp/phase3b/full-content"
books_second="$PWD/tmp/phase3b/review3-second"

# 此预检已在沙盒跑过：只读验证整书，计算抽样，不发请求。
node scripts/content/books/blind-check.mjs \
  --from-content "$books_previous" --to "$books_second" \
  --batch second --batch-size 100 --exclude-batch first --dry-run

# 仅在 Claude 看过重算、确认比对规则可用后，沙盒外运行这一条。
node scripts/content/books/blind-check.mjs \
  --from-content "$books_previous" --to "$books_second" \
  --batch second --batch-size 100 --exclude-batch first
```

实际预检：GP 剩 72 道符合条件，抽 72、缺 28；VP 剩 102 道，抽 100、缺 0。**当前数据无法在不放宽条件的前提下给 GP 再抽 100 道。** 未用 open、未对齐题或首批旧题补足。已交叉核对首批结果和全书分类一致，第二批预选中没有 open 或 first 旧题。预检记录在 `tmp/phase3b/review3-rescore/second-plan.json`。正式运行可按书加 `--book gp-intermediaire` / `--book vp-a2b1`；同参数同批次重跑仍复用已保存回答。

## 检查与未运行

`pnpm lint`、`pnpm typecheck`、`pnpm test server/books` 已通过；共 7 个测试文件、87 项。另对 books 范围的 30 个 JS/MJS 文件跑 ESLint recommended / Node globals，0 错误、0 警告（仓库默认 lint 主要覆盖 TypeScript）。离线测试使用一旦调用就失败的 complete/fetch，验证 rescore 不发请求、源文件字节不变、重跑幂等、拒绝输入输出目录重叠。

**未执行第二批模型请求、整书重新导入、人工页面审核、App 验收、打包或 Git 提交。** 本轮无需 Chromium、Vision、Whisper，也未启动它们；前两轮的相关脚本和沙盒外命令保留在下文。

---

# 阶段 3b · 第 2 轮「小题对齐 + 整书导入 + 盲做核对」（2026-10-29）

本节是当前交接；以下第 1 轮内容保留历史依据。本轮只改 `scripts/content/books/` 和 `server/books/` 的测试，没有提交 Git、改接口、改界面或新增依赖。旧工作树缓存、试用档案及 `private-data/` 均只读。

## 文件与数据

- `underlines.mjs`（新）：在 PNG 上找局部反差明显的细横线，排除粗块、短横、连到竖边的框线，重叠候选去重；只在可确定的 OCR 片段前后插入 `___`。与普通文字框重叠、无法确定字符位置时保留坐标并记待审，不按答案数量补空。两个相邻空用不换行空格分隔，以免旧解析器把它们合为一条横线。每页 `text/<页>.json` 新增 `blankDetection`（PNG 指纹、位置、插入依据及增强后的行）；原 `lines` 不改。
- `alignment.mjs`（新）：在 `exercise.itemAlignment` 内保存本轮小题、范例、逐空/小题答案映射、计数和 `items-aligned` / `items-partial`。答案从 2 开始且首题已完成（或有手写标记）时排除范例；旧启发式误把第 1 题当范例、但答案册包含 1 时恢复该题。省略号串只在空格数严格相等时按顺序对应。不确定范例、缺空、漏题号、重号、正文归属不清仍为 partial。选择题、配对题、自由表达沿用原题面，避免把表格线变成填空。
- `import.mjs`、`report.mjs`：接入上述增强、持久化后重新计算并核对；原 `items`、`pairing`、旧状态统计和路由行为保留。新增 `itemStatistics`：练习总数、找到答案的非自由表达题数、两种逐题状态计数；`problemSummary` 按原因统计、每类最多三例并附页面图（少于三例列全部）。旧 `sampleAcceptance` 仍衡量第 1 轮的 paired 门槛，不代表本轮对齐或盲做通过。
- `run-review2.mjs`（新）：只读校验、复制旧页缓存和圆底数字缓存；全书渲染/整页识别/圆底识别仅处理没有有效缓存的部分；锁保护、失败不发布半成品。整书页数固定核对 GP 270+65、VP 212+30；新内容库须先 `seed`。识别保留全书页，题目从 EXERCICES 页眉或答案册明确指向的印刷页中解析。
- `blind-check.mjs`（新）：固定 `deepseek-flash`、关闭 thinking，通过现有 `getDeepSeekCredential` 和 `deepSeekFetch` 请求；不输出凭据。每书默认 50 道，按章节均匀分配名额、在章内按页分散取样；章节多于名额时也均匀抽章节。只抽 aligned、非自由表达题，候选不足会报告 `shortfall`，不补凑未对齐题。发送字段白名单只含题面、背景、选项、印刷范例和作答 ID，不发送答案册或比对结果。
- 新测试：`server/books/alignment.test.js`、`blind-check.test.js`、`review2.test.js`；只用自绘 PNG、自编文本和假的 DeepSeek 实现，不包含私有教材。

所有导入题的 `accuracy`、`gradingEligible: false` 保留。盲做只生成审核文件；只有结果为 `agree` 的题才是以后入库的候选，本轮不建题库。

## Claude 在沙盒外运行：整书导入

以下命令在 **codex-phase3b2** 中执行；不要把 `--to` 改为旧缓存、试用档案或 `private-data/`。旧 `sample-content` 提供较多整页缓存，旧 `review1-content` 提供已完成的圆底数字缓存，两个都应传。目标为另一目录；重复运行复用有效缓存。

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase3b2
books_full="$PWD/tmp/phase3b/full-content"
books_previous="$PWD/../codex-phase3b/tmp/phase3b"
textbook_library="$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content/textbooks"

# render 使用本机 PDFKit；recognize / digits 的缺缓存部分需要 Vision。
# 子 shell 内任一步失败就停止，不影响当前 shell 的设置。
(
  set -e
  node scripts/content/books/run-review2.mjs seed --to "$books_full" \
    --from-content "$books_previous/sample-content" \
    --from-content "$books_previous/review1-content"
  for books_step in render recognize detect digits import; do
    node scripts/content/books/run-review2.mjs "$books_step" \
      --to "$books_full" --textbooks "$textbook_library"
  done
)

# import 已完成持久化回读。审核者需要独立复验时才执行：
node scripts/content/books/run-review2.mjs verify --to "$books_full"
```

原始 PDF 默认从 `~/Documents/法语学习/private-data/books/语法/` 只读取得，可给 render 传 `--from`。所有步骤可加 `--book gp-intermediaire` 或 `--book vp-a2b1`，单书运行时各步应一致。无需 Chromium 或 Whisper；本轮未运行新的 Vision。

产物：`<to>/books/<id>/report.json`、`report.md` 是各书全部统计、问题类别和页面图；`<to>/books/review2-full.json` 是两书汇总（单书带书号后缀）。缓存复制不改旧目录，重新导入只替换同范围的新书库。

## Claude 在沙盒外运行：只盲做首批

**整书 import 成功后**执行。CLI 会拒绝小样及旧轮产物，不会自动启动 Vision。

```sh
node scripts/content/books/blind-check.mjs --to "$books_full" --batch-size 50 --batch first
```

默认两本书各 50 道；`--batch-size` 控制每书数量（1–200），`--book` 可限定单书。这一轮只运行 `first`，不要轮流新建批次去跑完整本。

输出放在 `<to>/books/.blind-check/<id>/first/`，与可重导的书库分离：

- `blind-check.json`：逐题 agree / disagree / unclear、每小题两边答案、重音接近项、题目和答案页图路径、抽样分布、请求次数、输入/输出/命中缓存 token 和费用估算。
- `disagreements.md`：所有非 agree 项，包括题面、背景、范例、选项、答案册、模型原始返回和逐小题比较，供 Claude 看图审核。

大小写、空白、撇号及句末标点统一；仅重音差异是 `close-accent`，单独计数且整题仍为 disagree。`(ou : …)` 明确列出的备选答案，任一匹配即该小题 agree；斜线也可能列出多选题必须选出的全部内容，因此不会仅凭斜线放宽为任选。全部小题一致才整题 agree。自由表达、拒答、缺图、返回缺项/重号、截断等为 unclear。不会用模型语义二次判分来放宽结果。

费用按 [DeepSeek 官方价格](https://api-docs.deepseek.com/quick_start/pricing/) 2026-10-29 快照计算：每百万 token 高峰输入 $0.30、命中输入 $0.006、输出 $1.20，低峰半价；报告同时给两种费率下的估算。缺少 usage 的请求不伪装成 0 token；内部 HTTP 重试次数由现有封装隐藏，报告明确写为未知，因此估算不是账单。

每次请求前后保存进度；同内容、同参数、同批次重跑不会再次发送已有题。若进程在请求途中退出，该题恢复后记 unclear、费用未知，不自动重发。请求错误立即保存并停止，不切服务或模型；报告不保存任意异常文本。内容或批大小改变时拒绝覆盖原批次，需要审核者明确使用另一个批次名。

## 本轮实际验证及未运行部分

已复用第 1 轮缓存，在 `tmp/phase3b/review2-sample-content/` 完成两本各 10 页的真实 PNG 检测、增强导入和持久化回读；圆底识别函数注入了“缺缓存即抛错”的实现，验证未启动新的 Vision。源是只读旧缓存，输出为新临时内容库。

| 书 | 小样练习数 | 找到答案（非自由表达） | items-aligned | items-partial |
| --- | ---: | ---: | ---: | ---: |
| GP 中级 | 50 | 47 | 16 | 34 |
| VP A2-B1 | 32 | 29 | 18 | 14 |

这只是小样结果，不是整书或盲做结果。对齐覆盖仍有限：省略号串的切分数与图像空格数不符、题面缺项、未知范例、横线与文字重叠等仍保留为 partial，具体原因与图在各书报告。旧 paired 状态没有被改成新的对齐状态，旧 70% 门槛也没有放宽。

`pnpm lint`、`pnpm typecheck`、`pnpm test server/books` 均通过（6 个测试文件、78 项）。另用 ESLint recommended / Node globals 检查 25 个 JS/MJS 文件，0 错误、0 警告；仓库默认 lint 主要覆盖 TypeScript。`git diff --check` 通过。

**没有实际执行整书缺页渲染/识别、整书导入、真实 DeepSeek 首批或 App 验收。** 因此尚无整书总数、真实 agree/disagree/unclear 数量、token 或实际费用；上述命令供 Claude 在沙盒外继续。没有运行 Chromium、Vision、Whisper、App、打包或 Git 提交。

---

# 上一轮交接：审核第 1 轮「圆底编号」（2026-10-29）

本节是当前交接；后面的“上一轮交接”只保留历史依据。当前用 `run-review1.mjs`，不要用历史命令覆盖 `tmp/phase3b/sample-content/`。原小样、试用档案和 `private-data/` 均只读；输出是另一临时内容库。没有改界面、主路由、依赖或 Git。

## 本轮改动

- `circles.mjs`：用现有 `@napi-rs/canvas` 找深色实心圆/椭圆；多阈值连通区域、行高、位置、填充率、内部明暗对比过滤普通文字、横线与照片阴影，重叠候选去重。兼容同排左右两道练习。真实 GP 样页还存在空心椭圆编号，另以封闭边缘和内部数字笔画检测，记 `style: outline`。
- `circle-cache.mjs`：裁数字、按亮度反色、放大，空心编号保留深色字；通过阶段 2 的本机 Vision 读裁图。每个裁图结果独立续跑。数字读不出才记 `numberSource: order`；Vision 调用失败直接报错，不伪装成已完成的顺序回退。缓存绑定版本、原始 PNG、文字缓存及裁图哈希；导入不偷偷启动识别。
- `sample.mjs`、`run-review1.mjs`：从只读旧缓存复制已校验文件，按实际 `EXERCICES` 页眉选前 10 页，并选对应答案页及跨页续段。来源和目标不能互相包含。未经 `prepare` 创建的目录不能用审核 CLI 检测、识别或导入。
- `parsers.mjs`：圆对应练习起点；答案在下一圆、章节或 `Exercices p.` 处断开，跨连续 PDF 页保留上下文。缺圆但有新 `1.` 段落时按段编号；编号答案支持紧连的 `F-2.V`，连续省略号/短横列表可拆分，不能确定的保留 `raw`。修正翻拍倾斜行、同一题的同行碎片、同一识别行内多个小题编号、配对选项和前置上下文的归并。
- `import.mjs`、`pairing.mjs`、`report.mjs`：保留编号来源，输出每页圆数/数字读出比例；按答案目标页交叉核对练习数，差异记 `exercise-count-mismatch` 并附题目、答案图。报告包含所有未配对项目及原因（另保留每状态最多三例）。`paired` 仍仅代表结构计数对齐，所有题仍 `gradingEligible: false`。
- `server/books/circles.test.js`（新）、`server/books/parsers.test.js`：全用自绘图、自编文字，覆盖实心/灰色/空心编号、顺序、照片噪声、裁图、缓存复用与损坏、失败不覆盖、源只读、答案分段/跨页、交叉计数及验收门槛。

## Claude 在沙盒外运行

无需重渲染 PDF 或重新识别整页，不需要 Chromium、Whisper。`prepare` / `detect` 已在本沙盒的新临时目录运行过；以下命令可完整重跑，已有相同缓存会复用。

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase3b
books_source="$PWD/tmp/phase3b/sample-content"
books_review="$PWD/tmp/phase3b/review1-content"
textbook_library="$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content/textbooks"

node scripts/content/books/run-review1.mjs prepare --from-content "$books_source" --to "$books_review"
node scripts/content/books/run-review1.mjs detect --to "$books_review"
# 只有此步需要真实 Vision：仅识别裁出的编号，不重新识别整页。
node scripts/content/books/run-review1.mjs recognize --to "$books_review"
node scripts/content/books/run-review1.mjs import --to "$books_review" --textbooks "$textbook_library"

# 导入已回读；审核者需要独立复验时才运行：
node scripts/content/books/run-review1.mjs verify --to "$books_review"
```

各步支持 `--book gp-intermediaire` 或 `--book vp-a2b1`。单本运行时需要四步都使用同一个 `--book`。数字 Vision 为空的圆在题目页内按位置排序回退；答案的顺序按 `Exercices p.` 对应页累计，跨 PDF 页不中断，不把同一答案册页的不同目标题目页混号。

产物：

- `<to>/books/.cache/<id>/sample-selection.json`：逐页选样依据。
- `<to>/books/.cache/<id>/circles/detected.json`：圆的位置、类型、裁图路径/哈希；`recognized.json` 再加入每圆数字识别结果和编号来源。零圆页也保留。
- `<to>/books/<id>/report.md`、`report.json`：正式导入后的完整报告；`circleRecognition` 是每页检测数、读数和比例（无圆时比例为 null），`exerciseCounts` 是两册逐页对照；`unmatched` 包含全部未配对项目的原因和图片绝对路径。
- `<to>/books/review1-sample.json`、`.md`：两书汇总。单书带书号后缀。

验收：各 10 页，解析页比例 ≥ 90%，`paired / 全部已解析练习` ≥ 70%（分母含 free，保守口径；缺练习另看圆数差异）。未达门槛仍保存两本正式报告，命令最后非零退出。页覆盖不表示逐题完整，数量一致不表示答案正确，也不表示通过盲做。

## 实际证据与未完成部分

已只读核对旧报告、识别 JSON 和真实页面 PNG。任务单称 GP 原选十页一半是讲解页，但当前缓存这十页均有 `EXERCICES` 页眉；PDF 17 也有，所以本轮按页眉选入 17、移出 24，没有为了匹配该描述排除实际练习页。

| 书 | 新题目 PDF 页序 | 印刷页码 | 对应答案 PDF 页序 |
| --- | --- | --- | --- |
| GP | 6、8、10、12、14、16、17、18、20、22 | 9、11、13、15、17、19、20、21、23、25 | 5–9 |
| VP | 9、11、13、15、17、19、21、23、25、27 | 7、9、11、13、15、17、19、21、23、25 | 3–5 |

已在新临时内容库完成真实 PNG 检测与裁图：GP 题目 50 个圆、答案 57 个圆（含同页范围外答案），VP 题目 32 个圆、答案 31 个圆。GP 十页的题目圆数与对应答案圆数逐页一致；VP 三个页面的圆数差异与自由表达题有关，仍按要求列差异，不能默默抹掉。

**没有运行真实数字 Vision，也没有生成本轮正式导入结果。** 另做了明确标成 `detector-only-all-numbers-by-order` 的离线诊断：所有编号都假定使用顺序回退，仅用于暴露后续切分问题，不冒充 Vision 结果或验收。

| 书 | 诊断解析页 | paired | count-mismatch | no-answer | no-exercise | free |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GP | 10/10 | 11（22%） | 36 | 0 | 0 | 3 |
| VP | 10/10 | 20（62.5%） | 9 | 0 | 0 | 3 |

诊断详表在 `tmp/phase3b/review1-detector-only.md` / `.json`，带所有未配对项目的数量、原因和真实缓存图片路径。**当前不能宣称达到 70%。** 除真实数字识别待跑外，现有整页 OCR 还漏掉纯图形横线、部分小题号，手写范例与正文的区分也未完整确认；图画答案和不能可靠拆开的文字继续保留 raw。没有按答案反推题目数量、补造横线或放宽配对规则来凑门槛。Claude 应先运行上述数字识别和正式重导，再按未配对报告判断下一轮是否补结构标注、范例核对或图形空格检测。

本轮检查：`pnpm lint`、`pnpm typecheck`、`pnpm test server/books` 均通过（3 个测试文件、57 项测试）。另以 ESLint recommended / Node globals 检查 18 个 JS/MJS 文件，0 错误、0 警告；仓库 `pnpm lint` 的主要规则只覆盖 TypeScript。没有运行 Chromium、Vision、Whisper、App 或打包，也没有提交 Git。

---

## 上一轮交接（历史记录，非本轮验收命令）

### 阶段 3b · 练习书导入第 1 轮

本轮只处理 `gp-intermediaire` 和 `vp-a2b1`，生成题目、答案、配对状态和待审对应表，不进题库。没有界面、主路由挂载、模型调用或新增依赖。试用档案、真实档案和 `private-data/` 只读；所有命令必须显式传 `--to`。

## Claude 在沙盒外运行

在 `.worktrees/codex-phase3b` 中执行。渲染复用阶段 2 的 PDFKit，识别复用 Vision；不需要 Chromium 或 Whisper。原始 PDF 默认只读自 `~/Documents/法语学习/private-data/books/语法/`，可用 `--from` 指定包含四个 PDF 的目录。

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase3b
books_sample="$PWD/tmp/phase3b/sample-content"
textbook_library="$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content/textbooks"

# 两本书的小样：先渲染，再识别，再导入并回读。
node scripts/content/books/run-round1.mjs sample-render --to "$books_sample"
node scripts/content/books/run-round1.mjs sample-recognize --to "$books_sample"
node scripts/content/books/run-round1.mjs sample-import --to "$books_sample" --textbooks "$textbook_library"
node scripts/content/books/run-round1.mjs sample-verify --to "$books_sample"
```

`sample-import` 已做一次发布后的回读，`sample-verify` 是交给审核者独立复验的入口，不要求每次重复执行。四种命令都支持 `--book gp-intermediaire` 或 `--book vp-a2b1`。渲染/识别按 PDF 与 PNG 指纹续跑；导入只读这些缓存，缺失或变化就失败，不偷偷启动识别。

小样范围由 `catalog.mjs` 固定：

| 书 | 题目 PDF 页序（10 页） | 额外上下文页 | 答案 PDF 页序 |
| --- | --- | --- | --- |
| GP | 6、8、10、12、14、16、18、20、22、24 | 一并识别 PDF 5–24 中的讲解页，用于章节 | 5–9 |
| VP | 9、11、13、15、17、19、21、23、25、27 | 一并识别 PDF 6–28 的目录和讲解页 | 3–7 |

GP 这十页在人工看图时对应印刷 p.9–27（隔页）；VP 对应 p.7–25（隔页）。这只是选样依据，导入程序仍从页脚重新取得印刷页码。样本范围外的答案保留在 `answers.json`、记 `scope: outside-selected-exercise-pages`，不混进 `no-exercise` 统计；目标题目页内缺题的答案仍计 `no-exercise`。

产物：

- `books/<id>/report.md`、`report.json`：五种状态数量、每种最多三例、对应题目与答案 PNG 的绝对路径，以及所有待审问题。没有某种状态时明确写零样例。
- `books/round1-sample.md`、`.json`：两书汇总。单书命令的汇总带书号后缀。
- 每书报告的 `sampleAcceptance` 检查是否确实解析出十个题目页；未覆盖十页时命令非零退出，仍留下统计供排查。页数覆盖通过不等于 OCR、逐题完整性或答案正确性通过。

看完小样后，可以在**另一内容库**运行整书导入：

```sh
books_full="$PWD/tmp/phase3b/full-content"
node scripts/content/books/run-round1.mjs full-render --to "$books_full"
node scripts/content/books/run-round1.mjs full-recognize --to "$books_full"
node scripts/content/books/run-round1.mjs full-import --to "$books_full" --textbooks "$textbook_library"
# 可独立复验：
node scripts/content/books/run-round1.mjs full-verify --to "$books_full"
```

上述命令始终只写临时内容库，不复制到试用包或真实 App。不要把 `--to` 改成试用档案或 `private-data/`；程序会拒绝。小样和整书的页范围不同，也会拒绝相互覆盖。

## 版面依据与保守规则

本轮只读查看了真实 PDF 样页，未跑真实 Vision。

- GP：题目 PDF 6–24 的十个偶数页均有练习；除了小题两栏，也存在**整道练习左右并排**，后面又接整行宽练习。按同一排练习标题划分区域，再分别归并小题。答案 PDF 5、7、9 等为带阴影和透视的照片；同页可能有多个目标题目页，且一道答案可能跨页。
- VP：题目 PDF 9、11、29 有插图判断、对话气泡、选项框、配对、填空及自由表达。圆底练习号通常在左边，正文小题是 `1.`、`2.`；图画中的题号和文字可能分离。答案 PDF 3、5 等按 `Chapitre N` → `Exercices p. N` → 圆底练习号组织，一页可含多个章节或题目页。答案目录页的页码属于答案册，不能拿来当题目页。
- 圆底数字、括号数字、Vision 分成两行的数字与指令都保留识别依据。无法确认的图画题、漏掉的圆底数字、跨栏整行、未归属文字、重复题号，均列待审；不把它们包装成完整解析。
- 下划线统一为 `___`，连续带空格下划线只算一个空。纸上的纯图形横线可能不会被 Vision 输出为下划线，不能凭题目内容补造空格。
- 只按明确指令判题型，拿不准记 `other`。`librement` 等明确自由表达记 `free`。答案中的 `…` 常表示省略的原句，因此不凭省略号硬拆，保留 `raw`；编号明确时拆成小题，斜线备选答案留在同一小题。
- 明确 `Exemple:` 或人工结构标注的范例单独放 `example`。首个已经填好的小题、改写题的前置模型句可生成 `example-inferred`，但一律 `pending-image-check`。Vision 不返回字体，**尚不能仅靠字体可靠识别全部手写体范例**；原始全文和行 ID 始终保留。
- 配对 `paired` 只代表“小题数或空格数一致”，还会拒绝重复答案、冲突小题号和已知结构歧义。所有记录 `gradingEligible: false`。两本扫描书均保持 `accuracy: ocr`；未来带文字层的 PDF 使用 `original`（按总纲 §2.4），仍须下一轮盲做才能进练习题库。
- `chapters.json` 的范围仅表示已观察页；不猜测未扫描章节边界。语法点实际在 `content/grammar/points.json`，不在 `src/learn/`。候选对应表以章节关键词匹配现有点，L’atelier 仅使用已有单元标题、La fabrique / Mémo 页面行作证据；无证据保持未匹配。候选统一 `pending-claude`、`applied: false`。

## 单书底层命令与结构标注

将来三本书已保留 ID，可显式提供 `--questions` / `--answers`，暂未给出它们的版面适配验收。直接调用：

```sh
node scripts/content/books/prepare.mjs render --book gp-intermediaire \
  --from "$HOME/Documents/法语学习/private-data/books/语法" --to "$books_sample" \
  --pages 5-24 --exercise-pages 6,8,10,12,14,16,18,20,22,24 --answer-pages 5-9
node scripts/content/books/prepare.mjs recognize --book gp-intermediaire --to "$books_sample"
node scripts/content/books/import.mjs --book gp-intermediaire --to "$books_sample" --textbooks "$textbook_library"
```

可选 `--numbering <JSON>`，用于人工记录已看图的印刷页码关系；并不会覆盖冲突页脚。示例数值为自编：

```json
{"book":"gp-intermediaire","questions":{"offset":2,"validFromPdfPage":4,"evidence":"审核者和看图依据"}}
```

可选 `--review <JSON>` 只补结构角色，不能修改文字或提高准确度。行 ID 和 `pngHash` 来自本轮 `text/<PDF页序>.json`；哈希不符就拒绝。一个标注文件仅用于一本书，配合 `--book` 运行：

```json
{"book":"gp-intermediaire","reviewer":"Claude","pages":[{"role":"questions","pdfPage":6,"pngHash":"填入本轮实际哈希","lines":[{"id":"questions:6:line-8","role":"printed-example"}]}]}
```

支持 `printed-example`、`instruction`、`exercise-marker` 三种角色。最后一种需同时指定 `number`，被标注行的完整文字作为指令（适合 OCR 漏掉圆底数字的行）。标注与页码 JSON 放临时私有目录，不进仓库。漏字、图片题意及手写体不清晰仍需人工核对，不通过结构标注冒充文字校正。

## 数据与只读接口

```text
<to>/books/.cache/<id>/      带源 PDF / PNG 指纹的渲染与识别缓存
<to>/books/<id>/
  pages/<pdfPage>.png       题目图，文件名固定为一基 PDF 页序
  text/<pdfPage>.json       原始行、坐标、置信度、印刷页码、结构标注
  answer-pages/<pdfPage>.png
  answer-text/<pdfPage>.json
  manifest.json            两册的 printedPageOffset、页码证据、文件哈希
  exercises.json / answers.json / pairing.json
  chapters.json / chapter-points.candidates.json
  report.json / report.md
```

文件名用 PDF 页序，记录里的 `page` / `sourceRef.page` 用印刷页码；封面、冲突页不伪造印刷页码。每道练习 ID 固定为 `<id>:p<印刷页>:e<练习号>`。

`server/books/index.mjs` 导出 `createBookRoutes({ directory })`，签名与教材路由一致，返回是否处理请求。合并后由 Claude 挂载：

```js
import { createBookRoutes } from './books/index.mjs'
const bookRoutes = createBookRoutes()
// 在既有 request/url/response 分发点：
if (await bookRoutes(request, url, response)) return
```

- `GET /api/books`
- `GET /api/books/<id>/manifest`
- `GET /api/books/<id>/exercises`
- `GET /api/books/<id>/answers`
- `GET /api/books/<id>/pages/<PDF页序>`；答案页加 `?document=answers`

支持 HEAD 与文件字节范围；其他写方法返回 405。不暴露缓存、原始 PDF 或任意文件路径。复用 `server/textbooks/paths.mjs`，拒绝遍历和符号链接；服务端没有从 `scripts/` 导入。

## 检查与未完成的实测

```sh
pnpm lint
pnpm typecheck
pnpm test server/books
pnpm test server/runtimeImports.test.js
```

测试全部使用自编夹具：真实 PDF 文字层抽取、注入的假渲染/识别、切题配对、幂等重导、失败不覆盖旧库、目录保护、路由只读和文件回读。假渲染/识别不证明真实 Vision 能识别圆底数字、横线或范例。

本次执行：`pnpm lint`、`pnpm typecheck` 通过；`pnpm test server/books server/runtimeImports.test.js` 共 40 项通过（练习书 39 项、运行时依赖边界 1 项）。此外以 ESLint recommended / Node globals 单独检查新增 JS/MJS；仓库的主 lint 配置主要覆盖 TypeScript。

**本轮沙盒内没有运行真实两书的 Vision 或十页样本导入，真实五状态统计与每状态三例暂不存在。** 上面的沙盒外命令会写出实际报告，不能拿夹具计数代替。也没有挂主路由、启动 App、打包或提交 Git。

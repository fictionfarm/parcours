# ac-fle 现成练习导入与核对

7a 建立原题导入，7b 增加盲做、独立人工结论、跨库去重和 B1/B2 单元候选。私有内容产物保存在仓库外，所有模型调用通过显式的 `blind-run` 发起。

## Claude 的导入命令

在 `.worktrees/codex-phase7b` 执行，输入只读，输出使用新的临时私有目录。

```sh
acfle_review_root="$(mktemp -d /private/tmp/parcours-acfle-review.XXXXXX)"
node scripts/content/acfle/import.mjs \
  --from "$HOME/Documents/法语学习/private-data/acfle" \
  --to "$acfle_review_root/content"
open "$acfle_review_root/content/acfle/report.md"
```

`--to` 是内容库根目录，不是 `acfle/`。脚本写四个文件：`acfle/exercises.json`、`manifest.json`、`report.md`、`unit-candidates.json`。默认语法来源是本仓库的 `content/mainline/units-grammar.json`，可用 `--grammar` 显式指定另一个文件。

本步骤只读本机 JSON / HTML，不需要 Chromium、Vision、Whisper，也不需要 API 密钥。导入器拒绝仓库、`private-data`、`Parcours-Trial*` 和真实 `Application Support/Parcours` 内的输出，拒绝源目录与目标互相包含及用户符号链接。不要把命令的 `--to` 改成试用档案；将审核产物推广到 App 的私有内容库属于后续集成步骤。

## 数据约定和统计口径

- Blanks 的 `questions[]` 每项、SingleChoiceSet 的 `choices[]` 每项、DragText 的整个 `textField` 各是一道。题内多个空保留在一起，避免拆坏语境；这与“空位数”分别统计。
- 题 ID：`acfle:<页面 slug>:<一基序号>`。序号包括被隔离的源条目，防止后续 ID 前移。`{{1}}` 等占位符按 `answers` 顺序填写。原始 H5P 的 ID、数组索引、页面 URL 存在 `sources` 中。
- HTML 通过已有 jsdom 惰性解析，不加载资源、不执行脚本；实体解码，保留 NFC 法语文字、NBSP 与窄 NBSP。题内小节指令向后续题延续。
- Blanks 的 `*a/b*` 是可接受答案列表；DragText 的斜杠是词本身。两者支持 `*答案:提示*`。缺答案、没有空位的条目写 `manifest.rejected`，不猜答案；不支持的 H5P 写 `manifest.skipped`。
- 单选保存源选项顺序、`correctChoiceIndex: 0` 和正确答案文本；官方约定见 [H5P semantics.json](https://github.com/h5p/h5p-single-choice-set/blob/master/semantics.json)。出题时 `prepareAcfle()` 洗牌并同步正确索引，路由每次读取均调用它，磁盘文件不变。拖词词池也洗牌并保留重复词。
- 去重比对完整题面与规范化答案；单选还比对选项集合。不同选项的短题干不会误合并。全部出处合入 `sources`；旧 ID 可通过详情接口解析到保留题。相同题面/选项但答案不同的版本均保留、标 `reviewIssues`，不自动建议给单元；不合并成更宽松的答案。
- `accuracy: original` 表示来自原站。新题的 `blindCheck.status` 为 `pending`，经过下述盲做与人工核对流程后才具备出题资格。
- 等级看标题、页面自己的练习分类、练习目录链接；不使用站点导航或考试目录。多等级且无单一证据时为 null。去重后等级统计按保留题，其他等级保留在出处证据中。
- topic 从页面语法标题提炼；没有明确命名语法点时保留清理后的标题。候选基于 `units-grammar.json` 的语法交集，保留理由和具体题 ID；有等级差异及混合题组提醒。泛化形容词练习不直接对应国籍形容词。

## Claude 审核后写 unit-map.json

导入器**不生成审批文件**，路由也不读候选文件。由 Claude 阅读 `unit-candidates.json` 和实际题目后，将明确认可的题 ID 写入同一内容目录的 `unit-map.json`。以下仅为自编结构例，不是任何真实题的审批：

```json
{
  "schemaVersion": 1,
  "status": "approved",
  "reviewedBy": "Claude",
  "reviewedAt": "2026-10-29T00:00:00Z",
  "exercisesSha256": "从本次 manifest.exercisesSha256 复制",
  "units": {
    "latelier-a1:4": ["acfle:invented-example:1"]
  }
}
```

单元键格式为 `<book>:<unit>`，包括 `latelier-a1:0`。只写去重后的正式 ID。文件不存在、仍是候选、审核人/日期不符、哈希过期时按单元返回 `[]`；损坏 JSON 或审批中出现不存在的题目会返回读取错误，不扩大选题范围。这个审核只确定单元对应，不能代替后续盲做。

重导在临时目录组装、回读校验后替换 `acfle/`，失败保留旧库。按题 ID 与内容指纹保留核对结果。已映射题的内容相同时，`unit-map.json` 仅重新绑定产物哈希，保留审核信息和单元题目顺序。任一已映射题的内容变化会使旧审批失效。目标含未知文件时拒绝覆盖。并发导入使用 `<to>/.acfle-import.lock` 排他锁。

## 合并时接路由与判分

```js
import { createAcfleRoutes } from './acfle/index.mjs'
const acfleRoutes = createAcfleRoutes()
// 既有分发点：
if (await acfleRoutes(request, url, response)) return
```

- `GET /api/acfle/exercises?unit=latelier-a1:4` 仅返回单元审批已通过、且答案已经核对的题。
- `GET /api/acfle/exercises/acfle%3Ainvented-example%3A1`：题目详情。
- 支持 HEAD；写方法 405。路径校验复用 `server/textbooks/paths.mjs`，拒绝遍历、重复编码和符号链接。运行时代码不依赖 `scripts/`。
- 这些是本机内容接口，返回含答案的完整题目。阶段 4 展示层应控制答题前答案的可见性。

`server/acfle/grade.mjs` 导出 `gradeAcfle(item, response)`：

- 填空/拖词传按空位顺序排列的 `string[]`；单空也可传一个字符串。缺答为空；多余或非字符串答项报参数错误。
- 单选传选项文本或**当前这份 item.choices 的零基索引**。不要拿洗牌前索引判洗牌后的题。若展示层另行洗牌，提交选项文本。
- 大小写、撇号、冗余空格和 Unicode 合成方式规范化，忽略句末 `. ! ? …`；不忽略重音或句内标点。仅重音不同计错，并在 `details` 中给 `status: accent`、`label: 重音`，`accentErrors` 返回零基空位索引。多答案任一命中即可。
- 返回 `correct`、`score`、`maxScore`、逐空 `details`，无副作用、不写学习记录。

## 验证命令

```sh
pnpm lint
pnpm typecheck
pnpm test server/acfle
pnpm test server/runtimeImports.test.js
```

测试只有自编夹具；覆盖三种解析、HTML/实体、多答案、去重、不同选项不误合并、源答案缺失隔离、等级证据、候选误匹配、判分与重音、洗牌、只读路由、路径/符号链接、审批失效、重导和失败保护。真实数据导入结果看私有输出目录的 `report.md`，不能用夹具计数代替。

## 阶段 7b 工作流

`check.mjs` 的 `--from` 指向已有 `acfle/` 目录。`build --to` 指向新内容库根，其余子命令的 `--to` 指向独立的新产物目录。命令顺序及试用安装步骤见 `docs/tasks/phase7b-report.md`。

| 子命令 | 产物及用途 |
| --- | --- |
| `blind-dry-run --from … --to …` | `plan.json` 保存每页请求、私有选项映射、内容指纹、token 与费用估算 |
| `blind-run --from … --to …` | 使用同一 dry-run 目录，逐页保存 `results.json`，显式调用 `deepseek-flash` |
| `review --from … --results … --to …` | 离线复算，输出逐题带 `blindCheck` 的 `exercises.json`、`review.json` 和空的 `decisions-template.json` |
| `build --from … --results … --decisions … --candidates … --to …` | 核验人工结论，生成完整临时 `content/acfle/`，其中保留逐题审核与原答案 |
| `duplicates --from … --grammar … --books … --to …` | `duplicates.json` 记录逐对出处、题面、答案、相似度与建议保留方，全部为待审候选 |
| `candidates --from … --to …` | `unit-candidates.json` 的 `additionalBooks` 保存 B1/B2 候选，逐页含理由和具体题 ID |

盲做按去重后的主出处页分组。只有重复题、没有保留题的出处页复用已保留题的核对结果。请求只含题面、指令、选项和空数。单选和拖词词池采用稳定洗牌，选项映射只写本机计划。单选输出 `opt-N`，填空和拖词输出逐空字符串数组。比较沿用现有判分规范化，任一实质错误使整题为 `disagree`，只有重音差异为 `accent`，格式错误、缺空或明确不确定为 `unclear`。

每个请求发出前先保存 `in-flight`，收到响应后立即保存原始 JSON，审核与建库从原始响应复算。每个保存的请求最多一次 HTTP 尝试。中断、超时和失败均进入审核，原目录续跑会跳过已尝试的页。进程异常退出后若残留 `.blind.lock`，Claude 应先读取其中 PID 并确认进程已结束，再移除该锁并使用同一目录续跑。`results.json` 和 `plan.json` 应保留在私有归档中，后续可用对应源库或整库备份离线复算。

### Claude 的独立结论

复制 `decisions-template.json`，保留 `sourceFingerprint`，填写 `decisions` 数组。下面使用自编题号和占位指纹。

```json
{
  "schemaVersion": 1,
  "sourceFingerprint": "复制模板中的指纹",
  "decisions": [
    {
      "id": "acfle:invente:1",
      "itemFingerprint": "复制 review.json 对应题目的指纹",
      "decision": "correct",
      "answers": [["violette"]],
      "reviewedBy": "Claude",
      "reviewedAt": "2026-11-04T00:00:00Z",
      "reason": "核对自编示例后的结论。",
      "evidence": "对应来源页定位。"
    }
  ]
}
```

`decision` 接受 `agree`、`correct`、`omit`。只有 `correct` 可以填写 `answers`，格式与原题一致，每空一组可接受答案。单选恰好一个已有选项，拖词改答也须属于原词池。改答保存原始 `sourceAnswers`，后续重导仍按原题指纹关联。结论必须有 Claude 身份、时间、理由和依据，重复题号、陌生题号、过期指纹与错位答案会使建库失败。

运行时的单元接口与前端缓存适配器均检查核对资格。只有盲做 `agree` 或有效人工 `agree` / `correct` 会进入语言聚焦、单元练习集和加练，人工 `omit` 优先。详情接口继续提供单题的核对信息。现有题源顺序和语言聚焦目标量沿用原实现。

### 保留核对结果重新导入

```bash
node scripts/content/acfle/import.mjs \
  --from "$HOME/Documents/法语学习/private-data/acfle" \
  --preserve "$phase7b_trial/acfle" \
  --to "$phase7b_root/reimport/content"
```

`--preserve` 只用于新的输出目录。对同一临时输出目录再次导入时，自动读取该目录已有核对结果。指纹包括题 ID、题型、题面、指令、空数、选项集合和原答案，支持保留不一致与不确定结果，从而避免为同一道题重复付费。题面或答案变化的条目重新变为 `pending`。B1/B2 单元候选须由 Claude 审过，再将认可的 ID 写进产物的 `unit-map.json`，其 `exercisesSha256` 使用产物 manifest 的值。

### 语言聚焦回归

```bash
bash scripts/content/acfle/run-e2e.sh --workers=1
```

该脚本复用阶段 5 的主线与单元测验段，使用自编内容、独立临时档案，覆盖 small/large 两组题量及通过/未通过分支。Chromium 由 Claude 在沙盒外运行。

## 阶段 7c 课程对照

入口为 `lessons.mjs`。`--from` 指向原始 `data/`、`html/` 的父目录，`--toc` 指向私有教材章节表目录。四级单元语法表默认读取仓库 `content/mainline/`，自编测试可用 `--grammar` 指定替代目录。每个 `--to` 都须在仓库和私有材料、学习档案之外，实际运行使用新建的 `$TMPDIR` 子目录。

| 子命令 | 产物及用途 |
| --- | --- |
| `inventory --from … --to …` | `inventory.json` 保存逐页判定、理由、等级证据、主题、正文、结构和源文件哈希。`inventory.md` 列出全部无 H5P 页的标题、URL、等级、主题、字数与理由 |
| `dry-run --from … --toc … --to …` | 保存 `inventory.json`、`baseline.json`、`plan.json`，规划每课一个请求和 token/费用估算 |
| `run --from … --toc … --to …` | 使用已审核 dry-run 的同一目录，逐课保存原始响应 `results.json` |
| `review --from … --toc … --results … --to …` | 离线复算 `review.json`、`review.md`，生成独立的空白 `decisions-template.json` |
| `review … --decisions … --to …` | 校验 Claude 结论，在新目录输出含结论的审核表和独立 `decisions.json` |

清点规则和计数定义随 `inventory.json`、`inventory.md` 保存。按页面教学内容分类，课程标签、工具标签和旧版讲解页都可入选。网站服务、考试介绍与目录路径优先排除。等级只来自当前页明确声明，`A2/B1` 表示原页出现这两个等级，正文分节的声明也保留。规则表中的 120/300 非空白字符阈值用于可复算的初筛，每页附分类理由。例句按显式例句块、例句列的逻辑行统计，未标记的行内例句可能漏计，零计数会附审核标记。

对照基准包含四级单元语法清单、三本书的全部编号章节标题，附录标题另列且禁止作为章节对应。基准的讲解正文尚未提供，`covered` 为主题覆盖候选，`better` 须由 Claude 查正文确认潜在补充价值。模型输出严格校验课号、四类取值、单元/章节编号、中文理由，以及 `better`/`missing` 的单段中文摘要（含标点最多 150 个 Unicode 字符）。`covered`/`better` 至少对应一个编号，`missing` 的对应数组为空，`covered`/`problem` 摘要必须为 `null`。格式无效、截断或拒答会进入审核表的 `invalid` 行，原始响应保留。

`inventory.md` 和 `review.md` 仅输出元数据、计数和起草结论，完整正文保存在私有 JSON 中，供模型与审核者查阅。仓库报告只记录统计与私有产物位置。

### 续跑与离线复算

真请求复用 7b 的凭据接口和单次 HTTP 传输，每课调用 `deepseek-flash` 一次。先持久化 `in-flight`，收到响应立即落盘，之后才在 `review` 中校验。超时、失败、中断和已完成的请求均在同一批次续跑时跳过。错误输出只保留经过处理的错误类型。遗留 `.blind.lock` 要先确认其中 PID 对应进程已结束，再由 Claude 移除。失败课程可凭原始记录人工审核，额外付费重跑应另行决定。

保留同一批次目录。每次执行都校验源材料、基准和构造请求的完整指纹，内容变化要求新目录。`review` 可在只有 dry-run 的批次上运行，此时所有课程都显示 `pending`。审核表每课恰好一行，Claude 结论独立保存并绑定具体审核表指纹。审核过程中继续起草会使旧结论失效，应在起草结束或明确停止后填写结论。

### Claude 课程结论格式

复制生成的模板，保留三个指纹，逐课添加结论。以下使用自编课号和占位指纹。

```json
{
  "schemaVersion": 1,
  "sourceFingerprint": "复制模板的来源指纹",
  "baselineFingerprint": "复制模板的基准指纹",
  "reviewFingerprint": "复制模板的审核表指纹",
  "decisions": [
    {
      "id": "acfle-lesson:invented-example",
      "lessonFingerprint": "复制对应审核行的课程指纹",
      "decision": "defer",
      "reason": "需要对照自编教材的完整讲解。",
      "evidence": "记录本次核对的章节及位置。",
      "reviewedBy": "Claude",
      "reviewedAt": "2026-11-05T00:00:00Z"
    }
  ]
}
```

`decision` 使用 `adopt`（采纳）、`reject`（不采纳）、`defer`（待定）。允许分批保存，缺少结论的行显示“未审核”，命令返回 `unreviewed` 和 `complete`。`adopt` 要求已有有效起草结果。重复或未知课号、旧指纹、缺少理由/依据、错误审核人/时间及额外字段均拒绝。

具体命令与本轮离线结果见 `docs/tasks/phase7c-report.md`。相关自编测试为 `pnpm test server/acfle/lessons.test.js`。
# 阶段 7c 第 2 轮：补充讲解

入口 `node scripts/content/acfle/notes.mjs <命令>`；主题与位置固定在
`note-topics.mjs`，按任务单标题唯一匹配 16 篇参考课、合为 9 个请求。
不改第 1 轮或 7a/7b 的练习数据。原文只读；含原文的请求计划、原始响应、
审核稿均须写到仓库外新建临时目录。下面各路径须换成同一批次的实际目录。

```bash
node scripts/content/acfle/notes.mjs dry-run --from "$notes_source" --to "$notes_root/draft"
node scripts/content/acfle/notes.mjs run --from "$notes_source" --to "$notes_root/draft"
node scripts/content/acfle/notes.mjs review --results "$notes_root/draft" --to "$notes_root/review"
# Claude 编辑 review/claude-final.template.json，另存 review/claude-final.json。
node scripts/content/acfle/notes.mjs validate-final --results "$notes_root/draft" --final "$notes_root/review/claude-final.json"
node scripts/content/acfle/notes.mjs install-final --results "$notes_root/draft" --final "$notes_root/review/claude-final.json" --to "$notes_root/install-receipt"
```

- `dry-run` 不读凭据、不请求模型；费率沿用 2026-10-29 快照。输出包含首轮
  9 次与最多 18 次（每主题最多一次返工）的估算，不当作当前报价或硬预算。
- `run` 必须复用同一计划。每次 HTTP 前先保存 in-flight，返回后先落盘完整响应，
  再离线校验。格式或查重不合格最多返工一次；网络失败、异常中断不自动重发。
  续跑跳过已尝试的请求，并可继续尚未请求的主题或已保存不合格稿的唯一返工。
  未知用量列作 missingUsage，不当作免费。中断留下 `.blind.lock` 时，先核对
  其中 PID 确已结束，再删除该锁；不要删除 `results.json` 或新开付费批次规避续跑。
- `review` 离线生成每主题候选、两次尝试的原始状态、最大连续重合长度和
  `claude-final.template.json`。没有响应时显示 pending/未生成，不能当成查重零重合。
- 最终稿的顶层字段为 `schemaVersion: 1`、`batchFingerprint`、
  `reviewer: "Claude"`、`entries`。9 条 entry 各有 `id`、`reviewed: true`、`note`。
  Claude 必须逐条核对并修改 note 后另存；模板默认 reviewer=null、reviewed=false。
- note 恰好含 `id`、`title`、`level`、`mode`、`placements`、`overview`、
  `points: [{text, examples: [{fr, zh}]}]`、`mistakes: [{wrongFr, rightFr, reasonZh}]`。
  只有 title 与正文由 Claude 修改；主题 ID、等级、模式、位置遵循采纳表。
  校验不重写内容；导入只序列化 JSON，备份旧文件并回读比对。
- 长度按所有中文字段的 Unicode 字符合计计算（含标题、标点、翻译和内嵌法语），
  最多 600；每个法语字段只放一句，例句加错误示例的错句、正句最多 14 句。
  3–6 条要点、每条 1–2 例，1–3 条常见错误。“会认就行”要求识别与时态对应，
  拒绝常见变位训练指令；语言准确性及隐含训练要求仍由 Claude 审核。
- 查重逐字段、逐参考课比较最长连续片段；法语统一大小写和重音，把省音、
  连字符和标点当分隔，中文去除标点。法语达到 8 词或中文达到 15 字拒绝；
  不跨课拼接、不在报告中抄出命中原文。最终稿重新查重。
- `content/notes/notes.json` 只收独立确认后的自编最终稿。当前空数组是待审核状态，
  页面没有匹配内容便不显示入口；测试夹具只通过专用构建替换，不写这个文件。

界面验证由 Claude 在沙盒外运行：

```bash
bash scripts/content/acfle/run-notes-e2e.sh --workers=1
bash scripts/ui-v5/run-all-routes-e2e.sh --workers=1
bash scripts/content/exams/run-ai-e2e.sh --workers=1
```

首个命令生成临时学习档案，使用自编讲解、考试页、文学和语音替身，包含四个入口
× 两种窗口尺寸 × 左栏展开/收起的 16 张截图、键盘展开/滚动/关闭、朗读状态、
一屏不滚动与 axe 检查；另测所有其余位置、等级/分项不匹配、官方样题和备考书。
截图不是本机真实 TTS 或原生 App 验收。脚本结束后恢复正常前端构建。

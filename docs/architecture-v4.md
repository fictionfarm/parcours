# Parcours v4 总纲：各阶段共用的约定

- 写：Claude
- 日期：2026-10-24
- 读者：每个阶段的实现者（Codex）、审核者（Claude）。每张任务单都以本文为前提，任务单和本文冲突时以本文为准，并告诉 Claude。
- 产品层面的「为什么」原在计划一·学习路径、计划二·功能、计划四·阶梯任务里（三份计划 2026-12-10 随旧文档清理删除，见 git 历史）；计划三·美学（已随 11-05 去掉游戏作废，2026-11-06 删除，见 git 历史）。本文只管「怎么做才不会互相打架」。

---

## 1. 终点长什么样（倒推现在的约定）

到计划二的阶段 10 时，App 要能做到：

1. 首页按「主线位置」排出**核心一局**，做完后给出各条线的**加练队列**（计划一 §5）。
2. 任何一次学习行为都能回答三个问题：**学了什么、来自哪里、结果如何**。
3. 熟练度、效用统计、任务进度（计划一 §7、计划四）全部从学习记录**重算**出来，不另存一份会过期的数字。
4. 教材、练习书、考试、ac-fle 的内容只在本机私有目录，App 读它，不改它。

所以从阶段 1 起，所有新代码都遵守下面五条约定。

---

## 2. 五条约定

### 2.1 出处：`SourceRef`

- 代码：[`src/learn/sourceRef.mjs`](../src/learn/sourceRef.mjs)（已在主分支，带测试）。
- 形状：`{ kind, id, unit?, page?, paragraph?, media?, label }`。`kind` 只能是 `textbook | book | exam | literature | magazine | rfi | acfle | free | frhelper`。阶段 4 的 `media` 是 manifest 里的稳定媒体编号，用来区分同页音轨；`sourceKey` 在原键末尾追加 `#m<media>`，已有页键不变。
- `sourceKey(ref)` 给出稳定字符串，用来分组、去重，比如 `textbook:latelier-b2#u3#p54`；`sourceLabel(ref)` 给出界面上显示的文字，比如 « L'atelier B2 · U3 · p.54 »。
- **凡是指向内容的新记录，都存 `SourceRef`**：例句、词的遇到形式、题目、阅读步骤、听力材料。旧记录里的字符串出处（如词库 `forms[].source`）保留不动，新增的结构化出处放在旁边的 `sourceRef` 字段里。
- 固定的文档编号（导入和界面都用这些，不要另起名字）：

| 编号 | 内容 |
| --- | --- |
| `latelier-a1` / `latelier-a2` | L'atelier A1、A2（旧版 2019 课本） |
| `latelier-b1` | L'atelier B1（éd. 2020，éducadhoc） |
| `latelier-b2` | L'atelier+ B2（éducadhoc） |
| `latelier-a1-cahier`、`latelier-b1-cahier`、`latelier-b2-cahier` | 练习册（A1 有 PDF，B1、B2 只有音频） |
| `gp-intermediaire` | Grammaire progressive 中级（600 题） |
| `vp-a2b1`、`vp-b2c1` | Vocabulaire progressif A2-B1、B2-C1 |
| `abc-delf-b2`、`entrainez-delf-b2` | 两本 DELF B2 备考书 |
| 考试样题 | 用 `private-data/exams/` 的文件夹名，如 `delf-b1-sujet-3-tp` |
| 文学原文 | 用 `content/literature/` 现有的编号，如 `maupassant-parure` |

### 2.2 私有内容库

- 代码：[`server/contentStore.mjs`](../server/contentStore.mjs) 的 `contentDirectory()`（已在主分支）。和 learn 目录同一套规则：
  - 只有 Mac 应用指向真实位置 `~/Library/Application Support/Parcours/content/`；
  - 试用包的 HOME 是它自己的档案，所以自动落在 `Parcours-Trial/…/content/`；
  - 开发和测试用临时目录，或者用 `PARCOURS_CONTENT_DIR` 明确指定。
- 结构（各阶段只往自己的子目录写）：

```
content/
  textbooks/<id>/        阶段 2：教材
  books/<id>/            阶段 3b：练习书
  exams/<id>/            阶段 6：考试
  acfle/                 阶段 7：ac-fle
  overrides/             阶段 1 起：你用修改框改过的文字（见 2.4）
```

- **导入程序只在本机运行，从 `private-data/` 读原始材料，写到用 `--to` 明确指定的内容库目录。** 不在 App 运行时导入，不进仓库、不进安装包、不进测试快照。测试一律用测试目录里自己编的小夹具。
- App 对 `content/` 只读，`overrides/` 除外。

### 2.3 学习记录

旧版独立页面与专属样式已删（2026-11-06 用户定，阶段 11b）；新 App 仍由 `src/main.tsx → src/v3/App.tsx` 启动。旧 IndexedDB、1–6 版备份、镜像恢复、迁移与退出前草稿保存保留，抽出的兼容依赖放在 `src/legacy`，不接入当前路由。以下 learn 文件记录不受这次删除影响。

- 继续用 learn 目录下的 JSONL 文件，**只追加不修改**。新增的文件按阶段登记在本节，别的阶段不要动。
- 每条新记录至少有：`at`（ISO 时间）、`sessionId`、`sourceRef`（指向内容时）、稳定的 `itemId`（指向一道题或一个条目时）。
- **不存派生数字**：经验、等级、熟练度、正确率这些都在读取时计算。
- 已登记：

| 文件 | 阶段 | 内容 |
| --- | --- | --- |
| `examples.jsonl` | 1 | 例句的收集、收藏、取消、复习结果（事件流，见阶段 1 任务单）。`daily` 事件可带 `text`、`anchor`，用来记空库时推荐的文学句子；收藏后才算进例句库。当天选句由 `/api/learn/examples/daily` 固定，并发请求只记一次 |
| `textbook.jsonl` | 3 | 教材 `page-view` 事件，带 `at`、`sessionId`、`sourceRef`；同书同页 10 分钟内去重，已看页数和上次页码读取时计算 |
| `mainline.jsonl` | 4 | `listened`：全局播放器的实际播放覆盖达到 80%，带媒体 `sourceRef`、`itemId`、`played`、`duration`。另有 `session-started`（固定本次核心/加练任务的内容编号、页和媒体引用）、`material-selected`（用户打开听力时固定 RFI 一期）、`core-complete`（所有开放的线都完成后的学习完成事实，每局只记一次）。全部带 `at`、`sessionId`，只追加；不保存主线位置或步骤完成数字 |
| `listening.jsonl` | 5（沿用原盲听记录） | 交卷时追加 `blind` 结果，带 `sourceRef`（教材媒体）、`unitRef`（学习所属主线单元）、`itemId`（材料）、`level`、`playCount`、`transcriptVersion`。沿用 `total` / `correct` / `gaps` / `gapsCorrect` 事实计数；三项近期平均在读取时计算。旧记录缺少的等级和播放次数不补造 |
| `exams.jsonl` | 6a | `section-started`：`at`、`sessionId`、样题 `sourceRef`、`section`（`co` / `ce`）、`activityId`、`timed`、`manifestFingerprint`；`section-submitted`：同一活动的稳定 `itemId` → 作答映射 `answers` 和服务端计量的 `elapsedSeconds`；`self-graded`：同一活动的 `itemId`、`points`。三类均带时间、会话、出处和分项，只追加；不存自动分、总分、最好成绩，读取时依据官方答案与最后一次自评重算。写作、口语本轮只读，不生成练习记录 |
| `exams.jsonl` | 6b-1 扩展 | `mock-started`：`at`、`sessionId`、`mockId`、`sourceRef`、`level`、实际采用的分钟数 `durations`（`co`/`ce`/`pe`；`po.preparation`/`po.exam`）、`manifestFingerprint`。`section-started` 可带 `mockId`，模拟考包含 `co`/`ce`/`pe`/`po`。`section-submitted` 增加 `reason: manual/time-up`，写作 `answers` 按稳定 `itemId` 存文字，口语只存 `recordings` 引用。`paused`/`resumed` 记 `mockId`、分项、时间；`draft-saved` 追加草稿答案映射；`oral-exam-started` 记准备段结束的有效用时及原因；`recording-saved` 追加录音引用。写说逐练习自评沿用 `self-graded`，0.5 分一档。自动分、总分、及格、关卡统计均在读取时计算 |
| `exams.jsonl` | 6b-2 扩展 | 写作、口语分项沿用 `section-started` / `section-submitted` / `self-graded`，没有 `mockId`；口语考试段用 `oral-exam-started`，录音用 `recording-saved`。`ai-estimated`：`at`、活动/会话/出处/分项、可选 `mockId`、`estimateId`、`provider`、`model`、`reasoningEffort`、逐练习 `exercises`（`itemId`、`exercise`、`maxPoints`、`criteria`、`adviceZh`）、`cacheKey`、`cached`、`attempts`、`rewritten`、`elapsedMs`。每个 criterion 含 `nameFr`、`nameZh`、`maxPoints`、`points`、`reasonZh`；估分不计成绩。逐项确认的 `self-graded` 增加 `estimateId`、`criteria`（保留 `estimatedPoints`，`points` 为用户确认分），练习 `points` 在服务端求和。`oral-transcribed`：`text`、`originalText`（手输为 null）、`model`（手输为 null）、`source: whisper/manual`、`edited`、`recordings`；改稿也追加。`oral-feedback`：同 AI 来源/模型/强度和缓存元数据、`feedback`（覆盖、结构、3–5 条改进及法语示例）、`transcriptAt` / `transcriptText` 标明所用稿件，不含分数。全部只追加；关卡读取时只认已确认自评分 |
| `exam-ai/*.json` | 6b-2 缓存 | 本机已校验 AI 结果及模型元数据；缓存键由版本、来源、模型、设置强度、样题、练习元数据、题目/评分表文字和作答摘要计算。文件不存输入的题目/评分表全文，不进入分发包；只在主动请求后写入，不代替自评记录 |
| `recordings/<uuid>.wav` | 6b-1 | 本机录音器的单声道 16 kHz PCM16 录音；新增文件，不覆盖原录音。现有口语练习此前只保留页面内存录音，6b-1 将模拟考录音放在同一学习档案目录下，考试事件仅保存文件名；不包含题目音频，不转写、不调用模型 |

阶段 6b-2：导入器在本机内容清单的 `pe` / `po` 保存 `promptText`、`rubricText` 和 `rubricSource`；扫描或不完整文字层为 null，无本套评分表时只借同级同对象材料。公开接口只给可用性和来源，不返回原文。AI 入口仅在交卷后主动触发，模拟考须四项交齐；当前默认 DeepSeek（独立常量，待双来源实测）。设置中的推理强度用于初次请求及至多一次格式重写。缓存、估分和口语建议不计成绩；口语录音在内存转为 Whisper 所需格式，本机转写可改稿。未取得原文时仍可手动自评。

阶段 6b-1：`/api/learn/exams/mock-start` 开始整套，`mock-action` 执行草稿、暂停/继续、分项交卷、下一项和时钟同步，`GET mock?mock=<id>` 读取状态。倒计时扣除配对的暂停区间；离开页面计时继续，重新进入时按服务端截止时刻补记超时交卷，不启动尚未开始的下一项。四项全部交卷后才返回官方答案与自评表。写说使用可核对的逐练习满分；旧清单缺少这些信息时明确按整项 25 分自评，不猜分值。导入器只补充明确的练习编号、满分、页码，不导入写作题干或评分表文字。`/api/exams` 的 `levels` 按等级返回已交齐四项的不同套数、尝试次数、完整自评后的最好总分、模拟考/分项练习的各项最好分及来源、距 50 分和单项 5 分的差距、历史第一次通过日期。结果未自评完不判通过；不写奖励或解锁。

阶段 6a：内容接口 `/api/exams` 只读，交卷前的题目结构不包含官方答案；开始、交卷、自评通过 `/api/learn/exams/` 写记录。同一 `activityId` 只接受首次交卷，自评分可追加修订。题分、题号或扫描件核对失败时整项停用自动判分；分值不完整时仅提供明确标注的整项自评，不推测逐题分值。导入内容改变后，旧记录保留但不按新答案重新计算，界面提示重新开始。C2 综合听说/读写试卷本轮仅翻看，不强行拆成独立的 25 分项。

阶段 5：题目缓存放 `learn/listening-questions/`，键含书、音轨、原文及逐词核对版本、主线等级、提示词版本和 A1/A2 高频词集合。缺少可靠原文时只用本机转写出大意题，新转写缓存放 `learn/listening-transcripts/`，不写教材内容库。加练输入可冻结 `textbook-listening` 任务；核心输入和单元完成仍沿用阅读及实际播放覆盖 ≥80% 的条件。

阶段 4 的任务选择以 `activityId` 关联到现有做题、写作、口语、阅读、听力、流利度记录；跨天、重启时沿用未完成的选择，进度仍从这些事实重算。题目 `sourceRef` 保留实际题源，`unitRef` 另记这次练习所属教材单元，避免外部题源被伪装成课本原题。变位速答在现有 `fluency.jsonl` 追加 `round-complete`，服务端确认同一练习编号已有 10 条变位作答后才接受；退出未满 10 题不会完成一轮。`core-complete` 不发奖励。

阶段 4 单元测验（2026-10-29）：`mainline.jsonl` 增加以下只追加事件，均带 `at` 和 `sessionId`：

| 事件 | 字段与含义 |
| --- | --- |
| `quiz-started` | `sourceRef` 指向教材单元；`activityId` 标识一次测验；`itemIds` 冻结 5–20 个不重复的题号，退出、跨天、重启均沿用。只从本单元练习集选择，不保存答案 |
| `quiz-finished` | 同一 `activityId`、单元 `sourceRef`；`correct`、`total`、`passed` 为结束时从已落盘首次作答核实的结果事实；不接受调用者传入成绩。`total` 必须等于开始时冻结的题数；`correct × 5 ≥ total × 4` 通过（6 题至少对 5 题，20 题至少对 16 题），每次只追加一条 |
| `unit-cleared` | 通过后记录 `activityId` 和单元 `sourceRef`；每单元一次，失败重试可补齐结果与通知之间的中断。不发经验、等级或奖励 |
| `quiz-policy-started` | `version: 1`；`recordCounts` 保存启用时六条历史流（`textbook`、`mainline`、`attempts`、`writing`、`speaking`、`fluency`）的有效记录条数。首次访问学习 API、在任何新学习写入之前只追加一次；不改旧行、不存完成单元表。按此前历史重算已经完成的单元，保留完成状态并将测验标为可选 |

新单元以前五步完成后开放测验，六步都完成才推进主线。抽题优先未做过、上次测验错题、其他曾错题、其余已做题；同档尽量混合题源，各题源内优先最久未做者。审核第 1 轮（2026-10-29）：题数为 `min(20, 可用题数)`，可用题按 ID 去重、排除已标问题题；变位上限为 `max(4, 20 − 非变位可用题数)`，其他题不足时用变位补。可用题不足 5 道时第 6 步「不适用」，显示「本单元题目不足 5 道，不设测验」，不发 `quiz-started`，前五步完成即可推进主线。已开始的测验继续使用冻结题号，已有 20 题记录照旧有效。界面题数、成绩分母均采用对应测验的实际题数；跨题量的最好成绩按正确率比较。新测验重新抽取；不通过当日只提供该次错题复习，按本机日历日到第二天才能重测。

测验作答仍写 `attempts.jsonl`，保留题目实际 `sourceRef`，另带教材 `unitRef` 与测验 `activityId`。服务端按测验和题号去重，仅首次落盘答案计分并进入现有间隔算法；测验中不追加看过答案后的重做题。当天错题复习使用独立 `review-<测验 activityId>`，不改变测验成绩。今天页及左栏从同一计划把语言聚焦替换为测验或错题复习；通过后开启下一单元，不继续绑定旧核心的位置。

阶段 4 审核第 1 轮：流利度首日开放，输入过半前固定变位速答；输出仍按输入进度解锁。核心分母随开放状态重算，锁线不计；当天过半会把已冻结的输出任务加入核心，不重选。A1 输入完成后，选本单元最久未听的音频重听，任务保存 `startedAt`，只认其后的新 `listened`（覆盖 ≥80%）；没有音频则显示「本单元输入已完成」，不计入核心分母。

阶段 4 的练习集接口是 `src/learn/unitExercises.mjs` 的 `unitExerciseSet(book, unit, level)`。外部题源通过 `registerUnitExerciseSource(name, provider)` 注册只读、同步适配器；前后端都需要加载同一适配器。每题遵循现有 `BankItem` 判分结构并带 `sourceRef`，稳定 ID 沿用学习记录的 2–41 位小写字母/数字/连字符限制。合并顺序为外部单元题、语法点匹配且等级不高于当前级的现有题、单元动词和已引入时态的变位题；相同 ID 以先出现的为准。不在选题时下载、导入或调用模型。现有 `content/mainline/units-grammar.json` 仅覆盖 A1，缺少映射时不拿整级题库代替单元练习。

ac-fle 适配器在 `src/learn/acfle.mjs`；前端通过只读接口预取目录单元和历史记录涉及的单元，服务端从相同审批文件读取，各自缓存后同步供规划使用。空位按编号切段、无编号按行切，保留上下文；同段多空整段跳过并警告。短 ID 为原 ac-fle ID 与空位序号的稳定哈希；`origin.id` 保留原 ID，`origin.blankIndex` 对应一基占位符编号（单选为 0）。题目 `level` 采用所属单元等级，网站标签保留为 `siteLevel`。填空判分复用 7a 规则，原语法题库判分不变；答案只在作答后显示反馈。

内容库 `content/overrides/overrides.jsonl`（阶段 1）：修改框对非原文文字的改动，只追加。

阶段 4 审核第 2 轮：今天页的例句请求带 `mainline: true`，服务端按实际主线位置选句。A1/A2 只从已到达单元的 `transcripts.json` 里选 `gradingEligible: true` 且准确度达标的句子，分别限 5–15 / 6–20 词；含未核对词的句子不选，没有合格句子时隐藏卡片。B1 及以上沿用文学例句与原收藏轮换。符合范围的当天选择保持不变；旧的越级选择通过追加 `daily` 事件替换，`replaces` 必须指向当前日期的旧编号，原收藏、翻译和记录字节不改。

### 2.4 文字的准确度等级

所有展示给你、或者拿来判分的法语文字，都带一个准确度等级：

| 等级 | 来源 | 能不能拿来判分、挖空 |
| --- | --- | --- |
| `original` | 出版方的原始文字（éducadhoc 页面里的文字、PDF 文字层、官网字幕） | 能 |
| `joined` | 按坐标把原始文字块拼回去（B1、B2 课本） | 能，前提是通过拼接验收（计划二 §5 第 2 条） |
| `ocr-verified` | 识别出来，再经过双源比对或你手动改过 | 能 |
| `ocr` | 只经过识别 | 不能，界面标「识别文字，待核对」 |
| `asr` | 本机语音转写 | 只能出大意题，以及高置信度的听写空 |

你用修改框改过的文字存进 `content/overrides/`，按 `sourceKey` 加原文片段定位；下次显示同一处时优先用改过的，等级记为 `ocr-verified`。

阶段 2 定下的细则（2026-10-24，审核第 1–6 轮）：

- **拼接验收**：`joined` 文字要等 Claude 验收后才能判分。验收结论是一份记录（`private-data/textbook-review/<id>-joined.json`：谁、哪天、依据），导入时用 `--joined-review` 传入，`manifest.review.joined` 记为 `claude-reviewed`。导入时如果拼接检查退化（两栏并行合并行或整行重复不为 0），会拒绝带着验收记录导入。B1、B2 已验收。
- **听力原文（扫描书）**：逐词比对 OCR 和转写，一致的词记 `ocr-verified`；只差重音、并且转写写法在 Lexique 里的，采用转写写法。配对确认、并且 ≥ 95% 的词已核对的整段可判分（`gradingEligible`），剩下没核对上的词仍不能挖空。配对以编号为准，只有另一个候选明显更好才隔离。
- **本机转写**：`server/transcription.mjs` 超过 28 秒的音频切成 25 秒以内的块（`segmentation: 'chunked-v2'`）；每块转完后，如果最后一句之后还有声音，就从那里接着转，最多 4 次。续转出来的段，时间超出音频、不是拉丁字母、或是字幕幻觉短语的，丢掉并记进 `dropped`。原因：Whisper 会在 30 秒窗口边界跳段，也会在标题后的停顿处提前结束。

### 2.5 划选

所有阅读界面（杂志、文学、教材、以后的练习书）划选文字时，都产出同一个结构：

```ts
interface SelectionPayload {
  text: string            // 程序拼好的文字（修改框的初始值）
  sentence: string        // 所在的句子
  context: string         // 所在的段落
  sourceRef: SourceRef
  accuracy: 'original' | 'joined' | 'ocr' | 'ocr-verified'
  rect: { left: number; top: number; bottom: number; width: number }
}
```

阶段 1 把现有的划词卡片改成吃这个结构；阶段 3 的教材阅读器只需要负责产出它。

---

## 3. 阶段地图和文件归属

两个 Codex 并行时，按下表分文件，**不碰别人的目录**。共用文件（`server/index.mjs` 的路由、`src/v3/App.tsx`、`src/v3/api.ts`）每个阶段只做最小的追加，合并时由 Claude 处理冲突。

| 阶段 | 内容 | 主要目录 | 依赖 |
| --- | --- | --- | --- |
| 1 | 划选修改框、例句库、每日例句、例句回想 | `src/v3/reading/`、`src/v3/examples/`（新）、`server/examples.mjs`（新） | 无 |
| 2 | 教材导入、文字拼接、原文切分、本机识别模块 | `scripts/content/textbooks/`（新）、`scripts/content/ocr/`（新）、`server/textbooks/`（新，只读接口） | 无，和 1 并行 |
| 3 | 教材阅读器、音频条、视频字幕、图片放大 | `src/v3/textbook/`（新） | 1、2 |
| 3b | 练习书导入 | `scripts/content/books/`（新） | 2 的识别模块 |
| v5 外壳 | 左栏任务 + 全局播放器，右边学习区（[design-v5](design-v5.md)）；游戏窗口已去掉（2026-11-05 用户定，阶段 11a 拿掉） | `src/v3/shell/` | 3 |
| 4 | 主线进首页（核心一局 + 加练队列），去掉时长选择 | `src/v3/learn/`、`src/v3/pages/Today.tsx` | 2、3 |
| 5 | 盲听接入教材、练习册、考试音频 | `src/v3/listening/`、`server/listening*` | 2 |
| 6 | 考试导入、分项练习、模拟考、关卡数据 | `scripts/content/exams/`、`src/v3/exams/`（新） | 2 的识别模块 |
| 7–9 | ac-fle 吸收、AI 针对材料出题、语块回想、题型轮换、效用统计 | 见计划二 §8 | 前面各阶段 |
| 10 | 阶梯任务（原计划三的游戏已去掉） | 见计划四（已删，见 git 历史） | 全部 |

---

## 4. 每个阶段都不变的规矩

- 用户的真实学习记录（`~/Library/Application Support/Parcours/`）和 `private-data/` 只读。导入程序写内容库时，必须用 `--to` 明确指定目录。
- Codex 沙盒不能写 git、起不了 Chrome：不提交；Playwright 和截图由 Claude 在沙盒外跑。
- 界面当时遵守 design-v3.md（已删，见 git 历史；现行界面以代码为准），任务单里写明的例外除外。不加依赖，除非任务单写明。
- 发给模型的范围：L'atelier、练习书、考试、ac-fle 可以发给 Codex 和 DeepSeek；Édito 原文不发。
- 汇报分清三件事：文件改了、检查通过、实际运行验证过。

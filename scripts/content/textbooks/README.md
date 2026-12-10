# 阶段 2 教材导入

只在本机运行。`--from` 只读；必须显式指定 `--to`。导入只改 `--to/textbooks/`，不触碰 learn、overrides、私有教材原件、Git 或 App。没有新增依赖。

## 阶段 2 审核第 6 轮

`server/transcription.mjs` 继续使用第四轮的块间分割；每块检查最后一个非空段之后的 500 ms 能量窗口（100 ms 步长）。RMS 超过 0.01 且窗口起点离块尾至少 1 秒时，从有声窗口前最多 200 ms 续转，不回退到已转出的标题内。每块最多续转 4 次，无新增词或时间覆盖不前进即停止；续转与块间时间戳均还原为音频绝对时间。

阈值依据：本轮用既有 FFmpeg 解码旧缓存长尾的 94 段音频，六段的尾部窗口 RMS 峰值低于 0.0039，其余最弱峰值约 0.0133。0.01 触发 88 段，0.02 触发 86 段；这只是声音检测，包含音乐和末字残响，不等于发现相同数量的缺失对话。完整测量保存在 `tmp/phase2/round6/calibration.json`。

仅对续转的整段常见幻觉短语（字幕署名、感谢观看、订阅提示等）做剔除，原文存在相同短语则保留，普通句中的引用也保留。导入提供本机教材文字作保护；未提供原文的普通录音不据短语自动删除。结果的 `dropped` 记录原文字、绝对时间、块和续转次数，`continuations` 记录每次偏移及新增词数；`asr-drafts.json` 保留丢弃记录。对原文的比较不发送给远程服务，也不作为 Whisper 提示词。

当前管线和默认缓存键为 `chunked-v2`，不命中 `chunked-v1`。取消第五轮 `audio-title-only` 隔离；只转出标题或明显短于原文时，仍按编号配对，以 `accuracy: ocr`、`review: asr-shorter-than-print` 进入 `transcripts.json`，不可判分。其他配对与逐词核对门槛保持原规则。

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase2b
# 可在沙盒内：只生成计划与旧缓存基线，不启动模型。
node scripts/content/textbooks/review-round6.mjs plan
# 可选复测声音阈值；使用本机已安装的 FFmpeg，不安装依赖。
node scripts/content/textbooks/review-round6.mjs calibrate --decoder ffmpeg
# 以下由 Claude 在沙盒外依次执行：重转全部音频，再重导五书并回读。
node scripts/content/textbooks/review-round6.mjs transcribe > tmp/phase2/round6-transcribe.log 2>&1
node scripts/content/textbooks/review-round6.mjs import > tmp/phase2/round6-import.log 2>&1
```

`transcribe` 固定既有 large-v3-turbo 模型，支持 `--model-dir`；失败退出，重跑复用本轮已完成且原文指纹一致的缓存。`import` 开始前核验所有新缓存，复用原 PNG/Vision/字形缓存，缺失直接失败；不会启动 Chromium、Vision 或 Whisper。支持 `--book`、`--lexicon`。需要独立重新回读时运行 `node scripts/content/textbooks/review-round6.mjs verify`。

仅写当前工作区 `tmp/phase2/round6-native-cache/`、`round6-content/`、`round6/`；前五轮产物、私有教材及试用档案只读。全五书回读后输出 `round6/RESULTS.json`、`round6/REPORT.md`：自动写出 **94 → 实际新数量**、逐书计数、全部 `dropped` 记录，以及 A2 Piste 32、练习册 30/77/134 的完整新转写和时间戳。分书执行只生成带书号的部分报告，不冒充五书完成。

检查：`pnpm lint`、`pnpm typecheck`、`pnpm test server/textbooks server/transcription.test.js`。假模型测试不代表真实 Whisper 的恢复效果；未运行上述沙盒外命令前，新数量与四段文本均待验证。

## 阶段 2 审核第 5 轮（历史记录）

```sh
node scripts/content/textbooks/review-round5.mjs import
node scripts/content/textbooks/review-round5.mjs verify
```

五书复用 `round4-native-cache` 的 chunked-v1 转写、原 PNG/Vision 与字形缓存；缺失即报错，不启动 Chromium、Vision 或 Whisper。支持 `--book` 单书运行和 `--lexicon`。新库仅写当前工作区 `tmp/phase2/round5-content/textbooks/`，逐书回读及汇总在 `tmp/phase2/round5/`；第四轮基线和试用档案只读。

可见性检测以浏览器已变换的行框为锚，将 CSS 矩阵应用到每个字的框及轮廓。不可见的 `_` 在有别于页面底色的色块中保留；其他白底白字仍删除。审计覆盖全书，记录 `invisible` 字符计数及指定页文字。

扫描书默认按同版编号或已推断的版本偏移配对；仅在原文至少 20 词、另一候选相似度至少 0.6 且比假定编号高至少 0.3 时隔离。相似度统一 0–100 法语数词与数字、小时写法，仅改变比较视图，保留 OCR 原文及逐词核对规则。第五轮曾将完整非空转写少于原文 25% 且原文至少 20 词的段记为 `audio-title-only`；**第六轮已废止此判断**，用续转及未验证 OCR 处理。整段升级仍需配对确认、至少 95% 原文词核对通过。上列第五轮命令与计数用于当时的版本/产物，新导入请使用第六轮入口。


## 阶段 2 审核第 2 轮

本轮沿用已有渲染、Vision 和 Whisper 缓存。试用库只读，输出写本工作目录 `tmp/phase2/`；不要使用 `.worktrees/codex-phase2`。

第 0 部分：`review-round1.sh learn` 读取原字体补齐规范化轮廓指纹，不必重拍图片。轮廓按单位 em 缩放、平移后取 1/1000 em 整数网格哈希，同一形状跨字体子集、跨码位合并投票；`fi/ff/ffi/fl` 等连字作为完整候选。旧人工表按原定位轮廓哈希或 `哈希:码位` 优先。保留精确 Unicode 轮廓匹配，防止平移后相同的逗号/撇号丢失区别。原来的 3 次 / 90% 门槛不变。

```sh
bash scripts/content/textbooks/review-round1.sh learn
# 需原生转写时由 Claude 在沙盒外运行；已有内容哈希缓存会直接复用。
bash scripts/content/textbooks/review-round1.sh import
```

`import` 后自动生成 `tmp/phase2/round2-glyph-audit/<book>/residuals.json` 和 `report.md`，只统计有印刷页码的书页；剩余字母邻接私用码逐行附 PNG 裁片。学习待审全集仍在 `glyph-review/pending.json`。达到自动门槛不等于人工拼接验收。

扫描书的沙盒外重导命令（包装脚本只读复制旧缓存，不覆盖试用库）：

```sh
bash scripts/content/textbooks/review-round2.sh latelier-a2 \
  --toc "$HOME/Documents/法语学习/private-data/textbook-toc/latelier-a2.json"
bash scripts/content/textbooks/review-round2.sh latelier-a1 \
  --toc "$HOME/Documents/法语学习/private-data/textbook-toc/latelier-a1.json"
bash scripts/content/textbooks/review-round2.sh latelier-a1-cahier \
  --toc "$PWD/tmp/phase2/toc/latelier-a1-cahier.json"
```

包装脚本调用 `import.mjs --book <id> --from "$HOME/Documents/法语学习/private-data" --to "$PWD/tmp/phase2/round2-content" --toc <文件>`。若移动工作目录，需同时保留私有的目录 JSON。每本输出为 `tmp/phase2/round2-content/textbooks/<id>/`。

- A1、A2 的 `--toc` 来自 Claude，状态为 `claude-reviewed`；印刷页码 = PDF 页序 − 2，自 PDF 第 3 页起。页脚同时保留在 `observedPageNumbers`，与规则冲突单列 `printed-page-rule-conflict`。
- A1 练习册目录由 Codex 对已有原图核对，文件明记 `review: "codex-image-reviewed"`，不冒充 Claude 已验收：切页序 + 1 = 印刷页码；8 个单元 p.4–99；Corrigés p.100–113；Transcriptions p.114–119。核对依据和图片页序记录在私有 JSON 中。
- `--toc` 校验教材编号、单元范围及偏移规则。目录可以包含 `answers` / `transcripts` 的 `startPrintedPage`、`endPrintedPage`，原文也可指定 `startPdfPage`。未提供目录时保留 OCR 目录候选，不把未核对的内容标为已核对。
- 原文按实际包围框分栏，支持二栏和原图中的三栏；同行的标题/页码合并，后续最多两行补页码。编号必须递增；跳号、异常编号、残缺页码均报告。原文在视频转写/版权页之前终止。与音频逐词一致的 token 才标 `ocr-verified`。
- 练习册只解析 Corrigés 范围；目录条目不能开启答案解析。A1 课本和练习册均按内容与新版音频配对，保留偏移分布和异常。未配对音频只是“新增候选”，也可能是 OCR 缺失或相似度不足，不能直接称为新增内容。
- 每书报告包含单元、页码核验、原文段数、逐词一致率分布、配对结果、问题分类计数。A1、A2 各 10 段抽查提供书后原文图片路径、练习页码、音频文件名和全文。

## 阶段 2 审核第 1 轮（B1/B2）

本轮只新增 B1/B2 的字形学习、页面原文候选和转写核对，不改扫描书管线。已有试用档案只读。以下命令全部在 `.worktrees/codex-phase2b` 执行；不提交 Git，不写上一轮工作目录。

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase2b
# 1. Chromium：原始 XHTML + CSS + 字体，DPR=2，整页截图和 div.t 框。
bash scripts/content/textbooks/review-round1.sh render
# 2. 系统 Vision：复用 scripts/content/ocr/，按图像哈希续跑。
bash scripts/content/textbooks/review-round1.sh recognize
# 3. 对齐、投票、裁片：这一阶段可以在沙盒内执行。
bash scripts/content/textbooks/review-round1.sh learn
# 4. 两本重新导入；仅补缺原文音轨调用本机 Whisper。
bash scripts/content/textbooks/review-round1.sh import
```

渲染、Vision、真实 Whisper 须由 Claude 在沙盒外运行；现有缓存可直接复用。命令的读写路径：

- 源：`$HOME/Documents/法语学习/private-data/educadhoc-backup/<ISBN>/<ISBN>`，B1 ISBN `9782278096121`，B2 ISBN `9782278096398`。
- 只读旧结果：`$HOME/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content/textbooks/<book>`。
- 原人工表：本工作目录 `tmp/phase2/reviewed-glyphs.json`（本轮已从旧目录只读复制；保持原值供渲染与旧 JSON 对应）。
- 生成物：`tmp/phase2/render/<book>/`、`tmp/phase2/ocr/<book>/`、`tmp/phase2/learned-glyphs.json`、`tmp/phase2/glyph-report.md`。
- 待核对：`tmp/phase2/glyph-review/pending.json`；每个出现处附 `crop` 行图路径。没有 OCR 结果本身不证明是图标。
- **新导入结果：`tmp/phase2/reimport-content/textbooks/<book>/`**，不会覆盖试用档案；每书 `report.md` 含剩余分布、页面原文核对结果及 15 页抽查全文/实际渲染路径。

首轮字形键是定位轮廓 SHA-256 加 `:码位十六进制`；第二轮学习键改为不含码位的规范化轮廓 SHA-256。旧人工表的纯 SHA-256 键仍兼容。至少 3 个有效投票，且占全部独立出现次数 ≥90% 才采用；不确定、无法对齐的出现也计入分母。字符对齐允许 fi/ffi/fl/ff/ffl/ft/st 连字，歧义对齐不投票。跨列 OCR、低质量对齐不采用。图标映射为 `""`，必须在 `details[键].type` 写 `icon`；只出现次数不足或 OCR 漏识别的不自动删除。

可重复传 `--glyph-map`。人工表始终优先于 `source: "learned"` 的学习表，与参数顺序无关。Claude 核对后的增补另存 `tmp/phase2/reviewed-glyphs-round1.json`（`source: "reviewed"`）；第 4 步会自动加入，不要覆盖原表。示例结构：

```json
{"schemaVersion":1,"source":"reviewed","glyphs":{"<64位轮廓哈希>:e000":"fi","<另一轮廓哈希>:e001":""},"details":{"<另一轮廓哈希>:e001":{"type":"icon"}}}
```

`render-pages.mjs` 按 `line-N` 绑定旧库行/fragment，保留每个原始 div 的框（图片像素坐标）。OCR 与渲染按 PNG 哈希互验；全页保留字体、CSS、图片，移除非版面脚本/互动 iframe。渲染图中的字体或图片缺失会报错；资源警告留在页 JSON。

L'extrait 从原始行恢复正文，按栏排除练习标题、作者/出处/脚注，保留上标、跨字体的行和两栏续文，去除原文件同坐标重复叠印及页边行号。候选保留原始行 ID。原扫描代码的 0.62 是音轨**配对相似度**门槛，并没有单独的全文一致率门槛；本轮同时要求 `alignWords` 一致率和原配对相似度 ≥0.62，不同正文候选的差值至少 0.04。达标且无未还原码位记 `joined`，仍为 `pending-human-review`；否则写 `review/transcripts.json` 并注明原因。此门槛解释需 Claude 审核。

B1 特殊音轨 5、6、89、95、106 先选页面文字块；无文字块时才发布 `accuracy: "asr" / origin: "local-whisper" / review: "asr-only"`。存在文字但不匹配、转写截断/失败都隔离，不冒充官方原文。`--no-asr` 保留候选并注明 `asr-not-run`。

### 沙盒外小夹具冒烟

自编文字，不含真实教材内容；字体用系统 Arial。单元测试中的假 OCR 与 PUA 夹具另在 `server/textbooks/fixtures/review-*`，不等同于原生识别验收。

```sh
node scripts/content/textbooks/review-fixture.mjs
node scripts/content/textbooks/render-pages.mjs \
  --from tmp/phase2/render-fixture/source --library tmp/phase2/render-fixture/library \
  --output tmp/phase2/render-fixture-images
node scripts/content/textbooks/recognize-pages.mjs \
  --input tmp/phase2/render-fixture-images --output tmp/phase2/render-fixture-ocr
```

检查图片和 OCR 内容后，再执行上面的整书命令。无需安装依赖或模型。

## Claude 的完整导入命令

在本工作目录运行。以下输出固定为工作目录中的隔离内容库；本轮试用档案只读。B1/B2 的 `--from` 是包含 `OEBPS/`、`META-INF/` 的解包目录；扫描书的 `--from` 是材料根目录，也可直接给 PDF 并同时传 `--audio`。

```sh
private_dir="$HOME/Documents/法语学习/private-data"
content_dir="$PWD/tmp/phase2/isolated-content"
glyph_map="$PWD/tmp/phase2/reviewed-glyphs.json"

node scripts/content/textbooks/import.mjs --book latelier-b1 \
  --from "$private_dir/educadhoc-backup/9782278096121/9782278096121" \
  --to "$content_dir" --glyph-map "$glyph_map"
node scripts/content/textbooks/import.mjs --book latelier-b2 \
  --from "$private_dir/educadhoc-backup/9782278096398/9782278096398" \
  --to "$content_dir" --glyph-map "$glyph_map"

# A1、A2、A1 练习册使用上面的 review-round2.sh 命令和 --toc。

node scripts/content/textbooks/import.mjs --book latelier-b1-cahier \
  --from "$private_dir/didier-cahier/latelier_plus_b1_cahier_audios" --to "$content_dir"
node scripts/content/textbooks/import.mjs --book latelier-b2-cahier \
  --from "$private_dir/didier-cahier/latelier_plus_b2_cahier_audios" --to "$content_dir"
```

扫描书和纯音频练习册调用既有 `transcribeAudioPath()`，固定 `whisper-large-v3-turbo-q5`（large-v3-turbo）。模型目录沿用 `PARCOURS_TRANSCRIBE_MODELS` 或既有默认值，也能显式传 `--model-dir /本机已安装模型目录`。不会下载模型、改设置或切换模型。A1 课本按内容进行一对一、保持次序的配对，允许插入新音轨；相似度低于 0.62、与其他原文相差不足 0.04 的候选不自动挂页。

`tmp/phase2/reviewed-glyphs.json` 是本次在本机逐字形目视核对的 27 个映射；对应的字形图为 `glyph-review-0.png` 和 `glyph-extra.png`，均在同一个被忽略的目录。它们不提交 Git。若换工作目录，应将这份映射保留在私有目录并更新参数。映射按规范化 CFF 轮廓 SHA-256 匹配，**不按私用区码位全局替换**。不提供映射也可导入，但不确定字符保留在报告中，相关原文被隔离。

## 快速模式

```sh
node scripts/content/textbooks/import.mjs --book latelier-b2 \
  --from "$HOME/Documents/法语学习/private-data/educadhoc-backup/9782278096398/9782278096398" \
  --to "$PWD/tmp/phase2/b2-quick" --pages 1-20 --no-asr \
  --glyph-map "$PWD/tmp/phase2/reviewed-glyphs.json"
```

`--pages` 按物理书页顺序选取，支持 `1-20`、`1-5,12,30-35`。A1 练习册先左右切页，顺序号指切开后的页。快速导入的 manifest 明记 `importMode: partial`；完整目录和本次有文件的页面分开记。快速模式拒绝覆盖已有完整书，应另用临时内容库。

扫描书的 `--pages` 只限制渲染/识别页数；同时传 `--no-asr` 才不调用 Whisper。由于 A1 音频版次不同，`--no-asr` 时不能按编号直接挂旧版页码或发布原文。A1 练习册音频也不会猜测旧版页码。

## OCR 独立使用与沙盒外复测

```sh
node scripts/content/ocr/fixture.mjs tmp/phase2/fixture.pdf
node scripts/content/ocr/index.mjs info --input tmp/phase2/fixture.pdf
node scripts/content/ocr/index.mjs render --input tmp/phase2/fixture.pdf \
  --page 1 --half left --dpi 150 --output tmp/phase2/left.png
node scripts/content/ocr/index.mjs render --input tmp/phase2/fixture.pdf \
  --page 1 --half right --dpi 150 --output tmp/phase2/right.png
node scripts/content/ocr/index.mjs recognize --input tmp/phase2/left.png \
  --output tmp/phase2/left.json

# 也可直接执行 Swift；只使用系统 PDFKit / Vision / ImageIO 框架。
swift -module-cache-path "$PWD/tmp/swift-module-cache" \
  scripts/content/ocr/vision.swift recognize --input "$PWD/tmp/phase2/left.png"
```

早期导入轮次曾在沙盒内编译和渲染左右页；当时 Vision 在自编夹具上返回 `nilError`。本轮不再运行原生 OCR。尚不能据此确认沙盒外 OCR 的识别结果。应先用上述命令复测，再运行扫描书的整本导入。Node API：`renderPage(input, oneBasedPdfPage, outputPng, { dpi, half })`、`recognize(imagePath)`、`pdfInfo(input)`；`half` 为 `full | left | right`。OCR 参数依据 [Apple VNRecognizeTextRequest](https://developer.apple.com/documentation/vision/vnrecognizetextrequest)：`fr-FR`、accurate、语言校正开启。坐标统一为生成图片左上角像素坐标，切页后重新计坐标。

## 输出契约

- `manifest.json`：书名、版本、SourceRef、页数、单元、栏目、媒体、原文索引、统计、人工复核状态；`expected` 是任务单清单，`inventory` 是源媒体库存，`statistics` 是本次实际输出。
- `pages/<key>.html|png`、`text/<key>.json`：`page` 为印刷页码，`order` 为顺序号，`spineOrder` 或 `pdfPage/half` 记录原位置。没有可靠页码时 `page=null`、key 为 `front-N`；OCR 页码重复则使用 `order-N` 并报告。EPUB 无页脚但有目录直链的单元首页采用出版社目录编号，标明 `pageEvidence`。
- 每页含 `lines`（text/bbox/fontSize/accuracy，扫描页另有 confidence/rawText/corrections）、`paragraphs` 和合并全文。同行碎片含 `fragments`，保留各自坐标。空 span 阈值为未缩放字号的 **0.25 倍**；负 margin 仅计字距。
- `media/`：音频、视频、WebVTT。`locations` 保留同一资源的各页图标位置。B1 的 12 个视频文件含一组字幕/无字幕版本，因此是 11 个视频编号。
- `transcripts.json`：包含编号唯一对应媒体且未发现缺段/未解码字符的官方原文，以及本轮明确标注的页面节选/纯 ASR 文本。A1/A2 含每词的字符范围、accuracy、一致率及差异；OCR 文字未双源确认的词不能判分。`joined` 一律等待人工抽查，不能把“已匹配”理解成“拼接已验收”。
- `review/transcripts.json`、`review/issues.json`：被隔离原文和解析问题，不经只读接口发布。
- `answers.json`：A1 练习册 Corrigés，按单元/练习编号整理，始终为 `ocr`；未结构化可作答题。
- `asr-drafts.json`：本机 Whisper 草稿，始终为 `asr`，不充当官方原文。
- `report.md`：数量对照、所有待核对项、A1 偏移表、逐词差异和 15 页抽查全文。快速模式无法覆盖所有抽查类别；应以完整导入报告验收。

未可靠识别的扫描目录、页码、答案编号，以及无法归到同一单元的 A1 新音轨均报告给 Claude，不猜测。A2 新版视频和 A1 新版视频只提出单元候选，旧版课本页码不自动关联。

OCR、PNG 和 Whisper 的恢复缓存位于 `textbooks/.cache/<id>/`，输入内容哈希、页序、裁切、DPI、缓存版本参与键；不会通过教材接口暴露。每次导入先写暂存目录，校验完成后换入；失败保留旧书。相同输出保留原 importedAt，实现可重复运行。每书独立锁避免两个进程互相覆盖；中断遗留锁须先确认 PID 已退出后再移除。

## 只读接口与验证

`server/textbooks/index.mjs` 使用 `contentDirectory()`；`server/index.mjs` 只新增 3 行。

```text
GET /api/textbooks
GET /api/textbooks/:id/manifest
GET /api/textbooks/:id/pages/:key
GET /api/textbooks/:id/text/:key
GET /api/textbooks/:id/transcripts
GET /api/textbooks/:id/media/:file
GET /api/textbooks/:id/assets/<relative-path>
```

页面和静态资源附带 CSP；所有原始脚本、事件处理器、外部链接、互动 iframe 被去除。媒体支持 GET/HEAD、单区间 Range、后缀 Range，以及 416 响应。不接受目录穿越或教材树中的符号链接。macOS 系统自身的 `/var → /private/var`、`/tmp → /private/tmp` 别名不属于教材树内符号链接。

```sh
pnpm test server/textbooks
pnpm lint
pnpm typecheck
```

测试仅用自编 XHTML/XML/字幕/音频占位数据、脚本生成的 PDF 和极小字体字形。扫描管线测试注入 OCR/Whisper 夹具，不能替代真实 Vision/Whisper 的运行验收。未运行 Mac App 或 Playwright；由 Claude 在沙盒外完成后续验收。

## 第三轮：形状补全、逐项缺号与缓存复查

本轮全部输出保存在 `tmp/phase2/round3-content`。`review-round3.mjs` 只读取已存在的字体、PNG、OCR、Whisper 缓存，缺项报错，不调用 Chromium、Vision 或 Whisper。不得对试用档案运行写入命令。

```sh
node scripts/content/textbooks/review-round3.mjs learn
node scripts/content/textbooks/review-round3.mjs shapes
node scripts/content/textbooks/review-round3.mjs import
node scripts/content/textbooks/review-round3.mjs audit
```

- 新投票表、形状表与待审表：`tmp/phase2/round3/{learned-glyphs,shape-glyphs,shape-pending}.json`；未通过投票的逐处行图在同目录 `glyph-review/`。形状比对用 192×192 栅格，按 em 度量、固定基线归一，仅移除左侧 bearing；按不同文本比较最佳与次佳，IoU ≥0.95 且差值 ≥0.05 才采用，不将本次形状结果递归用作参考。
- 优先级：`source: reviewed` 核对表 > `learned` 投票 > `shape-match` 形状表；兼容旧轮廓键与轮廓加码位键。源为核对表不表示人类验收：第三轮 `reviewed-glyphs.json` 的 `reviewer` 明记 `codex-image-reviewed`，每项保留原行图片和 SHA-256。Claude 可另存补充表后重新导入。
- 标点不会作为图标删除。图标要求空识别或非文字符号证据；无 OCR 不是图标证据。pdf2htmlEX 中被相邻负字距抵消的显式空格按净宽度取消；正常词间空格保留。
- 所有残留（包括 front-*、孤立符号）及逐行裁片：`tmp/phase2/round3-glyph-audit/<book>/residuals.json`。`inventory` 统计编号页，`frontInventory` 单列无编号页，`allInventory` 给全书；不把剩余孤立码自动算作图标。
- 扫描修正使用 `--scan-review <json>`，不修改目录表。`schemaVersion: 1`、`book`、`reviewer`、`pages[].key/pngHash/lines[]` 为必需字段；每条修正含 `id/before/after/evidence`，可带已核对 `bbox`；完全漏掉的行可在 `insertions[]` 中给 `id/text/bbox/evidence`。原图哈希或原行文字不符即失败，原 OCR 保留在 `rawText/corrections`，不会因目视核对升级为 `ocr-verified`。私有修正表及图片不入 Git。
- `review/scan-audit.json` 与 manifest 的 `scanAudit`：`missingTranscripts` 逐号说明、`missingReasons` 分类、`recoveredTranscripts` 漏切修复、`quarantineReasons` 隔离分类、`offsets/transitions/findings` 偏移和前轮错误复核。无核对证据的缺号保持 `needs-review`；未配对音频不能直接称为新增。
- 字母列表按完整 a/b/c 顺序恢复子栏阅读次序。音频开场的活动编号/页码只从比较文本剥离；`asr-drafts.json` 同时保留原文、`comparisonText` 和 `announcement`。相似度 0.62、差值 0.04 均未降低；数字拼写和音标没有被强行等同。

以下新 Whisper 步骤必须由 Claude 在沙盒外运行。默认仅重转隔离中缺正文、过短和低相似度的候选音轨，模型固定为既有 `whisper-large-v3-turbo-q5`，不覆盖原缓存；执行前可加 `--plan-only` 查看队列。

```sh
for book in latelier-a1 latelier-a1-cahier; do
  node scripts/content/textbooks/recheck-scan-audio.mjs \
    --library "$PWD/tmp/phase2/round3-content/textbooks/$book" \
    --output "$PWD/tmp/phase2/round3-native-cache/$book"
done
# 使用新的输出目录，避免旧导入缓存遮住复查结果。
node scripts/content/textbooks/review-round3.mjs import \
  --output "$PWD/tmp/phase2/round3-after-whisper"
```

复查结果需读回新库报告后才能判断是否解除隔离；只生成 `plan.json` 不代表转写已运行。若需要补做 Vision，原图与全部未解决段的出处已保留，本轮没有自动触发它。

## 第四轮：版面块、可见性、分块转写与 OCR 准确度

第四轮执行入口是 `review-round4.mjs`；以下保留作历史说明，第五轮入口和配对规则见本文开头。所有新输出仍在当前工作区 `tmp/phase2/`，试用教材库只读。第四轮不需要新 Chromium/Vision：会核验并复用已有源页面哈希、PNG 哈希和同图 Vision 结果。

```sh
# 沙盒内：更新形状表，保存统一检查口径的第三轮基线，重导 B1/B2。
node scripts/content/textbooks/review-round4.mjs shapes
node scripts/content/textbooks/review-round4.mjs baseline
node scripts/content/textbooks/review-round4.mjs cached
# 可选：使用旧转写验证三本扫描书的新规则，不代表分块 Whisper 已验收。
node scripts/content/textbooks/review-round4.mjs scans-cached
```

- 新库：`round4-content/textbooks/`；扫描书旧缓存诊断：`round4-scans-legacy/textbooks/`。二者明确标记 `asrSegmentation: legacy-v1`。它们只复用旧转写，缺项报错，不会启动原生识别。
- 行内定位空白和同行分片先按局部字号拆开，再按横向重叠、纵距组织版面块。块按 XY 最大空白切分排序；段落不能跨块。表格行以 `table: true` 和制表符保存，不并入普通段落；二栏表格需要可见分隔线证据，普通双栏菜单/照片说明不会仅因对齐而变成表格。
- 相同文字且框重叠超过 80% 的叠印只保留一次；单个 div 内重叠的同字符也检查。印刷原文中有意重复的对白保留，常设检查另列 `sourceRepetitions`。
- 字符可见性按原字体颜色、原行渲染框、字形轮廓及附近像素判断。色差阈值与逐个删除记录写进报告，保留彩底白字。被滤掉的空白仍可提供排版间距，防止把两个原有单词粘住。
- `l/I/1/|` 的形状匹配必须另有同字体大写/上伸部高度区分；高度无法区分时留在 `round4/shape-pending.json`。小型大写以同字体短大写高度的整组字形确认，不按单词拼写猜大小写。第四轮私有核对表为 `round4/reviewed-glyphs.json`。
- `join-audit.mjs` 随 EPUB 导入自动运行；`review/join-audit.json` 与 `report.md` 给出原始间距分布、可疑词、宽间隔行、叠印、词尾多字母和大小写混杂。词表或 Vision 缺失的页标明未检查，不能把计数 0 当作通过。

App 的 `transcribeAudioPath` 对超过 28 秒的音频，搜索当前块第 18–25 秒内能量最低的 200 ms（绝对 RMS ≤0.015 且不超过局部 RMS 的 1/4，近零静音除外），在静音中点切开。无安静窗口时使用 25 秒块、3 秒重叠；逐块转写、加回绝对时间偏移，并在重叠时间内按词对齐去重。对外结果增加 `segmentation: chunked-v1`，短音频也带此管线版本。教材 ASR 缓存键包含该字段，且读回核验版本；不会将旧结果伪装成新转写。App 的已有盲听记录与真实学习目录不迁移、不重写。

Claude 在沙盒外执行：

```sh
cd /Users/xiu/Documents/法语学习/.worktrees/codex-phase2b

# 默认 752 段：B1 144、B2 162、A2 97、A1 183、练习册 166。
# 可先加 --plan-only 查看清单；仅这一步会加载本机 Whisper。
node scripts/content/textbooks/review-round4.mjs transcribe && \
node scripts/content/textbooks/review-round4.mjs import \
  --lexicon "$HOME/Documents/法语学习/private-data/lexique/Lexique4.1/Lexique4.1.tsv"
```

新缓存写 `round4-native-cache/<book>/`，支持中断续跑；失败逐项保存在 `results.json` 并返回非零退出码。重导五书写 `round4-after-whisper/textbooks/`，预检新缓存版本；不会回退到旧转写。可用 `--book <id>` 分书运行，`transcribe` 支持既有模型位置 `--model-dir`；模型仍固定 `whisper-large-v3-turbo-q5`。

第四轮曾将有信息量的候选排名与编号不符、或第一二名差距不足 0.04 的段隔离；第五轮已替换此规则，见本文开头。ASR 空白、截断或完全没有词汇匹配仍不能制造另一个配对，只按编号保留为待核对 OCR，不能判分。低相似度、数字写法、音标和短词等原因写入 `review`。重音修正必须满足：去重音后相同、ASR 写法在 Lexique、OCR 写法不在；保留 `originalText`、`corrections` 和重新计算的 token 范围。配对确认且至少 95% OCR 词核对通过，整段为 `ocr-verified`，其余 token 仍是 `ocr`，不能挖空。Lexique 由 `--lexicon` 读本机 TSV，不加入仓库。

独立回查示例：

```sh
node scripts/content/textbooks/join-audit.mjs \
  --library "$PWD/tmp/phase2/round4-content/textbooks/latelier-b1" \
  --ocr-dir "$PWD/tmp/phase2/ocr/latelier-b1" \
  --lexicon "$HOME/Documents/法语学习/private-data/lexique/Lexique4.1/Lexique4.1.tsv" \
  --output "$PWD/tmp/phase2/round4/independent-latelier-b1.json"
pnpm lint
pnpm typecheck
pnpm test server/textbooks server/transcription.test.js
```

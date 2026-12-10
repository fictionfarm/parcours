# 阶段 6c：DELF B2 备考书听读

入口 `node scripts/content/books/prep/run.mjs <步骤>`。复用 3b 的材料目录保护、哈希、原子 JSON、锁、PDF 渲染与 Vision 缓存，复用 3b 的 DeepSeek 凭据接口；题目入 `content/exams/<书号>-<co|ce>-<部分>/`，不进入单元题库。

只有 `render` 调用本机 PDF 渲染、`recognize` 调用 Vision、`blind-run` 调用 DeepSeek。两本书的识别强制 Vision；旧 PDF 文字层及文字层缓存不能用来切题。`inventory / split / blind-dry-run / review / bank / install` 均不调用模型。所有统计 Markdown 只含编号、数量、状态和图片路径，不复制识别原文。

## 步骤与产物

完整可复制命令见 [6c 报告](../../../../docs/tasks/phase6c-report.md)。所有私有中间产物必须放仓库外。

| 步骤 | 参数 | 产物 |
| --- | --- | --- |
| `inventory` | `--book ID --from 备考书原件父目录 --to 工作目录` | `prep-inventory/ID.json`，仅页数、文件清单、音轨号、SHA-256 |
| `render` | 同上 | 3b `books/.cache/ID/render.json`、每页图和元数据；整书渲染，不猜页序 |
| `recognize` | `--book ID --to 工作目录` | `recognized.json`、Vision 逐行文字、坐标、置信度 |
| `split` | `--book ID --from 工作目录 --to 新切分目录 [--layout 核对文件]` | `paired.json`、`statistics.json/md`、`layout-template.json` |
| `blind-dry-run` | `--book ID --from 切分目录 --to 批次目录` | `plan.json`，每活动一请求，数量/token/历史费率估算 |
| `blind-run` | 同一参数 | `results.json`，请求状态、原始输出、用量、逐题比对；中断不重发 |
| `review` | `--book ID --from 切分目录 --results 批次目录 --to 新审核目录` | `review.json` 和空 `decisions-template.json`；只读重算，不发请求 |
| `bank` | `--book ID --from 切分目录 --results 批次目录 --decisions 人工结论 --to 新临时内容库 [--review-from 原审核切分目录]` | `exams/`，`prep-build-<书号>.json`，逐文件复制回读 |
| `audio-proposals` | `--book ID --from 切分目录 --to 新建议目录` | 只读 ffprobe 时长，输出元数据 JSON/Markdown 建议表，供 Claude 核对后填写布局 |
| `install` | `--from 已审临时内容库 --to 指定内容库根 [--replace-prep --backup 新备份目录]` | 整批校验、暂存、回读后安装；替换需显式指定备份 |

`bank` 可省略 `--results` 或 `--decisions`，未核对的小题按参考答案自评。布局仅改名或清理未核对活动标题时，可用 `--review-from` 指定原审核所用的切分目录。程序先严格验证旧切分、盲做批次和人工结论指纹，再逐项比对已核对题的原始小题、题目块、配对状态、手写核对状态及原文上下文。内容变化就拒绝复用，必须重新核对。统计记录复用来源及核对题数。

`install` 由 Claude 在沙盒外对已确认的临时库执行。默认遇到同编号即停止。`--replace-prep` 要求显式 `--backup`，该目录必须全新，与源库和目标库互不包含。整批暂存校验后，把将被替换的旧备考书目录整体移入备份，再安装新版本。只处理临时库中的备考书编号，官方样题和学习记录有独立边界。安装锁阻止并发写入。

成功输出 `installed`、`replaced` 和备份路径。I/O 失败时撤回本批新目录，并将旧目录从备份恢复，输出 `rolled-back` 和恢复清单。恢复失败输出 `recovery-needed`，保留剩余备份。备份内 `install.json` 记录目标、计划、已移动、已安装和恢复结果。遇到进程中断，Claude 应核对该日志和实际目录后手动恢复，确认旧库完整后再移除安装锁。重试须指定新的备份目录。

## OCR 后的布局核对

自动识别听读标题、部分、样题、活动编号；ABC 方法章只有进入 D 区域才切活动。每页先用坐标判断单栏/两栏；单栏保留 OCR 行序，两栏以通栏行分成上下段，每段先左栏从上到下、再右栏从上到下。每行保留原 ID 和栏/段信息，统计列出按两栏处理的页。连续活动可跨页。重复编号、未定位标题、数量/题号不同分别记录，不按答案数造题。本轮已确认 ABC 题目/答案 printed = PDF + 1，Entraînez 题目 printed = PDF；缺页脚的页标 offset，冲突仍未定位，不改成假页脚证据。显式 numbering 优先，其余文档沿用页脚共识。没有印刷页定位的活动不上线。

Vision **不可靠地区分手写与印刷**。程序只自动排除已标手写的行与页边独立网址水印；低置信度、边缘可疑行列为疑点。ABC 答案页在 Claude 核对前一律不参与自动盲做。首次 `split` 不需要布局文件；它输出实际行号与候选上下文，Claude 据页图修订 `layout-template.json`，另存为布局核对文件后再次 `split` 到**新目录**。不要编辑识别缓存或覆盖第一次切分。

### 小题结构与待审项

`questions.mjs` 独立解析题目，识别行首数字加圆点、句点、右括号和短横线。编号在活动内递增，跨页跨栏延续。断档、重复与倒序写入小题 `issues` 并标 `uncertain`。正文年份、行中数字和页脚不作为小题。活动标题同行的首题保留原行 ID。损坏的标题前缀仅在布局已指定该行活动号时提取同行小题。

只有标题而缺正文的空活动保留零小题，进入结构待审。标题同一行确有完整任务时保留该行内容。

判断表与明确的字母填空项保留父编号，例如 `3.1`、`3.a`。普通字母、裸大写字母和方框选项保留在题内。无编号判断表只在坐标足以辨认表头、行和续行时拆分。无法区分的字母组整题自评。`answers.mjs` 独立解析紧凑答案和嵌套答案，分组判断仅作用于自己的父题。配对层只比较两侧独立得到的 ID。

ABC 的 `statistics.handwritingReview` 按全部答案页列候选行位置、置信度和触发原因，包含已排除行以便复核。候选筛选使用低置信度、页边、栏间空白、异常字高，以及输入中实际存在的倾斜角。缺少角度时记录 `angleAvailable = false`。候选清单本身不改变排除规则，也不设置 `reviewedPages`。

布局文件字段（下面仅说明结构，不含任何书的原文）：

- `book`、`recognizedFingerprint`：由模板保留；换 OCR 版本必须重新核对。
- `numbering.questions / answers`：仅需人工确认偏移时填写 `{ offset, validFromPdfPage, validToPdfPage, evidence }`。逐页页脚冲突仍优先报错。
- `ranges[]`：`{ role: "questions"或"answers", from: PDF页序, to: PDF页序, section: "co"或"ce", part: "part-1"等稳定编号, mode: "exercises"|"answers"|"transcript"|"ignore", locked: true }`。同角色页范围不可重叠；用来校正自动标题判定，不填写尚未核实的页码。
- `starts[]`：同页分界用 `{ lineId, section, part, mode, evidence }`；在同一页范围内持续生效，不在下一页被范围默认值覆盖。可加 `activity: "17"` 从该行新建活动（正文锚点本行保留），或 `resume: "co:part-1:17"` 从该行续接唯一的旧活动；两者互斥，未知、重复、未来目标拒绝。用于跨栏续文、漏标题、同页听读/答案原文/写说分界。
- `textCorrections[]`：`{ lineId, text, evidence }`，切分前替换文字，输出行保留 `originalText` 和 `textCorrection.evidence`，不写缓存；未知/重复行号或空依据拒绝。仅在 Claude 填入布局后生效，不自动套用建议。
- `contexts[]`：`{ keys: ["co:part-1:活动号", ...], role, lineIds: [实际原文行ID], track: 已核实轨号, complete: true, evidence: "核对说明" }`。阅读不用 track；同一原文/音轨可列多个活动。原文行必须存在，不得与已切出的答案行重叠。人工指定原文时，只有看过页图和完整边界后才设 complete。
- `audio[]`：也可独立写 `{ keys: [...], track }`。ABC 从文件名匹配部分+活动；Entraînez **不把文档号直接当轨号**，需显式核对，口语轨保持未使用。对不上音轨或没有原文的听力活动不入库。
- `partLabels`：`{ "co:part-1": "第 I 部分" }`，可填写 Claude 已核实的中文部分名。
- `annotations.excludedLines[]`：`{ id, reason: "handwriting" }`；或 `regions[]`：`{ role, pdfPage, bbox: { x,y,width,height }, reason: "handwriting" }`。采用页图左上像素坐标，只有完整落在框内的行被排除。排除报告保留位置和图片路径。
- `annotations.uncertainLines[]`：拿不准的实际行 ID。
- `annotations.reviewedPages[]`：核对过手写批注的 ABC 答案页，例如 `"answers:某PDF页序"`。这是核对声明，不自动清除仍有低置信度的疑点。

标题末尾附字保留编号并列为待核对；缺编号或违反递增时，只在同一分区的紧邻编号唯一夹出一个数时标 `inferred`。不跨边界推断，不凭答案造标题；缺标题、顺序跳变、重复分别报告。Entraînez 按听/读 + 活动号配对答案和原文，部分取唯一题目；重复题目/答案不选任一候选、不建库，重复原文不绑定。ABC 仍按部分 + 活动号。

paired 封闭题有非空原文候选、可读的答案及选项即可参加盲做。原文的行置信度、题目和答案的 uncertain 标记用于审核提示。没有原文段的小题记 missing-context，缺少答案或选项记 unclear-question-or-answer。ABC 答案页仍需先完成手写核对。人工 contexts 中 complete 与 evidence 同时有效时原文状态为 confirmed（已核定），自动切出的段为 candidate（候选）；complete 单独表示结构边界完整度。置信度逐行保留在原始页数据，原文汇总记录 minimum、lowLines 和 unknownLines。计划和结果保留状态及疑点，review.json 的 contextWarnings 与 inputWarnings 供审核定位。盲做一致的小题仍可自动判分。

Entraînez 的音轨建议按答案 PDF 2–10 的听力文档顺序，再按 PDF 11–13 的口语活动顺序排列。文档标题支持活动范围中的 et；口语文档内部按活动拆成录音组。只有段数与有效音轨数相同且轨号唯一时才生成顺序建议，并按词数/时长对照全组中位数标记异常。文档号可以重置，建议始终使用段出现顺序。口语组单列排除，JSON 的 audio 仅包含听力建议。ABC 表列全部文件名对应及未使用轨道。建议需 Claude 确认后写入布局。

## 审核文件与计分

`review.json` 放在临时目录，含题页、答案页、原文页路径及识别文字；不要复制进仓库或报告。每条审核结论放到另一个文件：

```json
{
  "book": "abc-delf-b2",
  "sourceFingerprint": "从 review.json 原样取值",
  "decisions": [{
    "key": "从审核项原样取值",
    "number": "从审核项原样取值",
    "itemFingerprint": "从审核项原样取值",
    "decision": "agree",
    "reason": "人工核对结论",
    "evidence": "核对的题页、答案页和原文页位置"
  }]
}
```

`decision` 为 `agree`（确认答案）、`correct`（另填 `answer`，只用该题已有选项）、`omit`（不用此题）。不填结论的小题按自评，开放题也采用自评。`multi` 存成排序大写字母，用英文逗号分隔，漏选、多选均不得分。只有盲做 `agree` 或有效人工结论的封闭题自动判。要求理由的判断题带理由框，判断与理由一起自评。

建库时，单选、多选选项补成从 A 到识别选项及答案所用最大字母的连续序列，补出的选项只显示字母。原始识别内容继续用于审核校验，补全后的未核对题保持自评。统计 `supplemented` 记录补过选项的题数，`justification` 记录带理由框的题数。

paired 每小题 1 分，自评按 0.5 分档。count-mismatch 和 no-answer 各生成一道整组自评题。先去掉答案侧活动标题行，能够拆出小题时取答案侧数量，否则取题目侧数量，两侧都没有时为 1。支持多个字母小题共享参考及斜线配对答案的取数。整组参考保留正文及答案页，缺答案时提示对照题目原页。统计 `groupedSelf` 分开计数，`groupPointChanges` 列出相对旧题目侧取数的变化，总分按 points 累加。已有 omit 涉及未配对活动时整组排除。重复活动冲突、未定位页码和听力缺音轨或原文的活动继续列入 skipped。

保持原考试 itemId、manifestFingerprint 算法及 exams.jsonl 格式。备考书独立 category，服务端阻止模拟考并跳过全部关卡统计；结果照常可读，“我的”单列。作答前不返回答案/原文文字，交卷后展示参考答案、答案页和标“识别文字，待核对”的原文。原文不用来运行时判分或挖空。

## 验证

`pnpm test server/exams/prep.test.js src/v3/exams/PrepBooks.test.tsx`：只用自编 OCR、页图、音频桩和模型替身。

Claude 沙盒外运行：

```bash
bash scripts/content/books/prep/run-e2e.sh --workers=1
bash scripts/content/exams/run-ai-e2e.sh --workers=1
bash scripts/ui-v5/run-all-routes-e2e.sh --workers=1
```

新增 e2e 用自编页图和合成音频、独立内容/学习目录；Tab/Enter/Space 完成多选、交卷、自评、原文、返回和“我的”，检查 1440×900 / 1040×700 × 左栏展开/收起、截图、axe 和主区域不滚动。没有真实书的快照。

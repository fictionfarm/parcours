# 阶段 6a 考试样题

只读原材料，只写显式 `--to/exams/<原目录名>/`。不调用模型、不做 OCR、不新增依赖。内容库和报告目录不得与输入互相包含；拒绝内容树符号链接，拒绝覆盖已有样题输出。报告必须通过 `--report` 指定在内容库外。

## 真实材料只读干跑

在项目根目录执行。输出全部在新临时目录；不修改 `private-data/` 或试用档案，不渲染真实页、不复制真实音频。

```bash
exam6_audit="$(mktemp -d "${TMPDIR:-/tmp}/parcours-exam-audit.XXXXXX")"
node scripts/content/exams/import.mjs \
  --from "$HOME/Documents/法语学习/private-data/exams" \
  --to "$exam6_audit/content" \
  --report "$exam6_audit/report.md" --dry-run
```

干跑 manifest 带 `dryRun: true`，App 拒绝使用。可加 `--only delf-a1-sujet-1-tp` 检查单套。当前任务仅授权真实材料干跑，未执行真实导入或向试用档案安装。正式导入须另有授权，并使用新的内容库目录。

## 第 1 轮后的规则

- 仅接 `delf-a1-1-*`、`delf-a1-*`、`delf-a2-*`、`delf-b1-*`、`delf-b2-*`、`dalf-c1-*`、`dalf-c2-*`；其它目录列入跳过列表。目录数不等于完整试卷数。
- 逐页优先看明确页眉，再用文件名。支持 `corriges`、`candidat-corrige`、`document-correcteur-corrige`、合订本用途切换、`Partie`、`(CO)/(CE)` 等标题。同一物理页跨分项时只切解析文本，原图不改；封面分项表不计为题页。不明文件不猜用途。
- PDF.js 读取文字层；原页渲染复用阶段 2 PDF 入口，不启动 Chromium。MP3 用 `COPYFILE_FICLONE`，不转码；WMA/M4A 跳过。完全相同哈希的 PDF 不重复拼接答案。
- 按「分项 → 练习 → 题号」解析；兼容 `Première/Seconde partie`、带分值的 `Document` 和无独立练习标题的整项问卷。圈号题号转换为原数字编号。
- 每道题保留提取的官方原文。单选只接明确 A–D，选项是连续的 A 到练习最大答案字母（至少 C）；文字、打钩表不猜字母，保留为自评。配对占位符保留为 0 分，但作答页面和公开答题卡不显示单项分值或占位标记。
- **按练习核对**题号和题分；失败的练习不影响已核对的练习。题分完整的逐题自评；不完整的保留逐题作答和答案，另用练习总分自评。分项总分仍为 25：练习总分无法闭合时，保留已核对练习，其余作为“未核对部分”合并自评，不推测逐题分值；已核对练习总分超过 25 时停止自动判分。
- 扫描件只影响相关用途及分项；考生册无文字层时跳过对应题号核对，但答案的题分和练习分必须同时闭合到 25，才允许自动判。可读练习不会因为另有空白页而跳过题号核对。答案扫描时保留官方页供自评；其它评分表、口试材料扫描不关闭听读。
- 分值支持逗号小数、每个答案/每个正确答案的固定分和 `N x 0,5`；子题的单位分不覆盖该题明确总分。
- C2 仍只翻看；写作、口语只显示题页和评分表。时长只取明确文字，不按等级猜测。
- `itemId` 的 SHA-256 算法不变；新增练习自评行仍按样题、分项、练习号、`整组` 生成，旧的整项自评键保留。`exams.jsonl` 事件结构不变，只追加原始作答与自评；成绩由服务端计算，自评取最后一条，首次交卷幂等。
- manifest 指纹固定活动版本；更新内容不会重判旧记录。作答草稿仅存当前窗口会话。
- 答题卡独立滚动，宽窗口考生册 sticky；点击练习标题定位可识别的原页；窄窗口上下排，可收起考生册。列表优先列可练样题，保留原编号；仅翻看样题、评分表与口试材料分别折叠。

## 沙盒内检查

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test server/exams/import.test.js server/exams/store.test.js
pnpm exec playwright test tests/e2e/phase6a-exams.spec.ts --list
```

测试只用自编文字、合成 PDF/正弦波。`fixture.mjs` 使用已有 ffmpeg 生成 MP3；正式导入器不依赖 ffmpeg。新增混合夹具包含一个可自动判练习、一个按练习总分自评的练习，以及纯翻看和评分表目录。

对比两次只读干跑，按等级统计可练套数、自动练习/题/分、失败原因，并核对源文件哈希：

```bash
node scripts/content/exams/review-report.mjs \
  --before "<修改前临时内容库>" --after "$exam6_audit/content" \
  --inventory "$HOME/Library/Application Support/Claude/side-session-notes/local_ca2904f3-b6ab-472f-a156-c3d9caa6f017/exams/summary.txt" \
  --report "$exam6_audit/review-report.md"
```

比较脚本只读取 manifest 和清点，不引用试卷正文。统计“可练”只是入口可用；不代表每道答案已结构化，也不代表浏览器或原生 App 验收。

## Claude 在沙盒外运行 Chromium

```bash
bash scripts/content/exams/run-e2e.sh
```

脚本先生成隔离夹具，再执行原有 4 个场景和新增混合判分场景，覆盖听读答题、正确/错误反馈、原文、重听、自评修改、刷新、列表成绩、写说翻看、连续选项、配对分值隐藏、原页定位、独立滚动、窄窗口收起和列表分组。输出 1040×700 / 1440×960、左栏展开/收起截图，检查横向溢出和 axe 严重问题。随后执行阶段 5 的既有隔离回归脚本。

若只跑考试流程：

```bash
exam6_fixture="$(mktemp -d "${TMPDIR:-/tmp}/parcours-exam-fixture.XXXXXX")"
node scripts/content/exams/fixture.mjs "$exam6_fixture"
PARCOURS_EXAM_FIXTURE=1 PARCOURS_CONTENT_DIR="$exam6_fixture/content" \
PARCOURS_EXAM_SCREENSHOTS="$exam6_fixture/screenshots" \
PLAYWRIGHT_HTML_OUTPUT_DIR="$exam6_fixture/report" \
pnpm test:e2e tests/e2e/phase6a-exams.spec.ts --output="$exam6_fixture/results"
```

本轮尚未运行 Chromium、原生窗口或安装试用包。脚本源码、夹具导入成功和 `--list` 不证明这些实测通过。

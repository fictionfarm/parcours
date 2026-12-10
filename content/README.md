# 题库

设计依据见 [docs/learning-system-v3.md](../docs/learning-system-v3.md) 第 9 节。

## 结构

- `grammar/points.json`：语法进阶表。每道题都要挂在其中一个语法点上，等级以表中为准。
- `grammar/batch-XX.json`：一批题目。只有 `status: "online"` 的题才会进入练习。
- `review/`：每批题的审核记录，包括规则检查、盲做和审核结论。

这里只放原创题，以及开放许可资料里的题。用你自己的书（Édito、Réussir le DELF B2、两本语法书）出的题只存在本机，不进仓库。

## 每批题的流程

1. 写候选题。每题写明 `source`，变位题写上 `verb`，供规则程序核对。
   成批起草用 DeepSeek：在 `grammar/plans/grammar-XX.json` 里写每个语法点要几道、考什么，然后
   ```bash
   node scripts/content/draft.mjs content/grammar/plans/grammar-XX.json content/grammar/batch-XX.json
   ```
2. 规则检查：
   ```bash
   node scripts/content/check.mjs content/grammar/batch-XX.json content/review/grammar-XX.check.json
   ```
3. 盲做（Claude Opus 5.5，看不到答案；推理强度默认 medium，可在命令最后写）。起草和盲做必须是不同的模型：
   ```bash
   node scripts/content/blind-solve.mjs content/grammar/batch-XX.json content/review/grammar-XX.blind.json
   ```
   没有可用的 API 密钥时，盲做交给 Claude Code 里的 Opus 5.5 子代理：先只导出题目，子代理只读这个文件、把答案写成 `{"answers":[{"id","answer"}]}`，再收回来比对（`batch-05` 到 `batch-14` 是这样做的）：
   ```bash
   node scripts/content/blind-solve.mjs content/grammar/batch-XX.json --questions /tmp/questions.txt
   node scripts/content/blind-solve.mjs content/grammar/batch-XX.json content/review/grammar-XX.blind.json medium --answers /tmp/answers.json
   ```
4. 审核者逐题审核，结论写进 `review/grammar-XX.decisions.json`。凡是盲做答案与标准答案不一致的题，都必须写明结论。
   审核中改了题干或提示的题，要按新题重新盲做，把结果并入盲做记录（见 `grammar-02.blind.json` 的 `rerun`）。
5. 写回题库：
   ```bash
   node scripts/content/finalize.mjs content/grammar/batch-XX.json content/review/grammar-XX.check.json content/review/grammar-XX.blind.json content/review/grammar-XX.decisions.json
   ```
6. `pnpm test src/learn`：所有上线题的答案都要通过变位引擎，每题都要有审核记录。

## 变位引擎

- `src/learn/conjugation.mjs`：变位规则程序，所有变位题的答案以它为准。
- `node scripts/content/crosscheck-paradigms.mjs <report.json>`：让 Codex 独立写出全部动词的变位表，再和引擎逐格比对。每一处不一致都要人工判断。

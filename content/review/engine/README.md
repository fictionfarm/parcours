# 变位引擎的核对记录

| 记录 | 内容 | 结果 |
| --- | --- | --- |
| 旧应用手写变位表 | 34 个动词，6 个简单时态加命令式，共 1320 格 | 1 处不同：vouloir 的命令式。两种形式都对，引擎已改为两种都接受 |
| `paradigms-2026-10-17.json` | Codex（gpt-6-astra，medium）独立写出 121 个动词的简单时态和命令式，共 4650 格 | valoir 的命令式（vaux / valons / valez）引擎原来缺少，已补上。apparaître、connaître、naître 三个动词因 Codex 把两种拼写写进动词名，这一轮没比上 |
| `paradigms-rerun-2026-10-17.json` | 上面没比上的 3 个动词，共 117 格 | 0 处不同 |
| `participles-2026-10-17.json` | 124 个动词的过去分词、现在分词和助动词，共 372 项 | 0 处不同 |

复合时态由助动词变位加过去分词组成，这两部分都已经核对过；带 être 时的性数配合由 `src/learn/conjugation.test.ts` 覆盖。

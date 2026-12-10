# AI 对话（AI 侧栏，服务端）

实现：`server/aiChat.mjs`（服务、模型列表、对话、存储）。接口约定见 `docs/tasks/ai-sidebar-contract.md`，「做成杂志 / 书」见 `docs/library.md`。

## 接口

| 方法和路径 | 说明 |
| --- | --- |
| `GET /api/ai/models` | `{ services: [{ service, name, available, reason? }], checkModel }`。DeepSeek、Claude 只看钥匙串里有没有密钥（值不出服务端），Codex 看本机是否用 ChatGPT 账号登录。 |
| `GET /api/ai/models?service=` | `{ service, models: [{ id, label }] }`，或 `{ service, models: [], error }`（拉不到的原因，不猜）。DeepSeek `GET /models`；Claude SDK `models.list()`，自动翻完所有页，去掉 retired；Codex app-server `model/list`，翻完所有页。列表在内存里缓存 5 分钟。 |
| `POST /api/ai/chat` | 请求 `{ chatId?, service, model, message }`，`Content-Type: application/json`（否则 415）。发送前的拒绝是 JSON：400（参数、模型不在列表里、Codex 模型不支持所选推理强度），404（对话不存在），409（服务不可用：没密钥、没登录）。通过后 200 `application/x-ndjson`：`start`（仅新对话）、`delta`…、`done` 或 `error`（`code`：network / auth / quota / other）。 |
| `GET /api/ai/chats` | `{ chats: [{ id, title, updatedAt, messageCount }] }`，新到旧。 |
| `GET /api/ai/chats/:id` | `{ id, title, createdAt, updatedAt, messages }`。 |
| `DELETE /api/ai/chats/:id` | `{ deleted: true }`，直接删文件（前端先确认）。 |

## 发送什么

- 只发：固定的系统提示（法语学习助手；用中文解释；法语例句照原样写；不编造出处；不能用工具）、这个对话里已存的消息、这条新消息。不带学习记录、页面内容、文件，不给模型工具。
- DeepSeek：`chat/completions`，`stream: true`，`max_tokens: 8000`，只转发 `content`，不转发 `reasoning_content`；不带推理强度（和出题的 DeepSeek 起草一样）。
- Claude：SDK `messages.stream`，用户选的模型，`max_tokens: 16000`（模型上限更小时取上限），`maxRetries: 0`。adaptive thinking 和 effort 只发给支持的模型：有 Models API 的 capabilities 时照它（effort 不支持时降到它支持的较低一级），没有时按型号——Opus/Sonnet 4.6 及以后、Opus 4.7/4.8、Opus/Sonnet 5.x、Haiku 5.5、Fable、Mythos 带；Sonnet/Haiku 4.5 及更早不带。Sonnet/Opus 4.6 没有 `xhigh`，降为 `high`。推理强度用设置里的 `reasoningEffort`（`ultra` 发 `max`，「默认」不发）。
- Codex：不流式，整段答完后一次发一个 `delta`（app-server 的增量可能混入非最终段落，不冒这个险）。整段对话拼成一段文字发给一个临时、无工具的线程，用选的模型和设置里的推理强度（没选时 `low`）。
- 单次回答最长 5 分钟，超时发 `error`（`code: network`）。不自动重试、不换服务：DeepSeek 对话请求带 `retries: false`，`deepSeekFetch` 只发一次（其他 DeepSeek 功能在拿到响应头之前遇到网络错误或 429/5xx 仍会重发）；Claude 的 SDK 设了 `maxRetries: 0`。

## 存储和取消

- `<learn>/ai-chats/<id>.json`：`{ id, title, createdAt, updatedAt, messages: [{ role, text, service?, model?, at, stopped? }] }`。`id` 是服务端生成的 32 位十六进制；标题取首条消息前 30 字。写入先写临时文件再改名，同一对话串行写。
- 用户消息在调用模型前就存下，出错、取消都留着。
- 回答完成：存助手消息。
- 关连接（取消）或中途出错、超时：已经收到文字就存成 `stopped: true` 的助手消息；一个字都没收到就不存助手消息。
- 对话在 learn 文件夹里，随「导出一份备份」打包、随「从备份恢复」回来（`aiChat.test.js` 用真实 ditto 验证）。恢复期间 `POST /api/ai/chat` 和 `DELETE` 被拦截返回 409，正在进行的对话算作写入，恢复会等它结束。

## Édito

用户 2026-12-06 定：AI 对话不检查消息内容，不再比对 Édito 原文，也不再因读不到 Édito 转录索引而拒发（取代 12-04 的「一律拦截」）。Édito 的限制只有两条：Édito 页面（阅读、听写）里不提供划词翻译、讲解等 AI 功能（`data-no-model`，`src/v3/edito/noModel.ts`）；Édito 文件不导入书库、不做 AI 整理（见 `docs/library.md`「Édito 文件不进书库」）。

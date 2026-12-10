# 第四批 AI 侧栏：前后端接口约定（两个子代理共用，改动要先告诉我）

设计稿：docs/tasks/ai-sidebar-design.md。下列是用户/实测会话对设计稿 6 个开放项的答复，优先于设计稿：
1. 模型不调用工具；添加内容只通过按钮（「做成杂志」「做成书」）。
2. 「电影手册」暂不改名；新杂志进「书库」，kind magazine。
3. 粘贴检查：用户消息与 Édito 转录（课本原文索引 + learn/edito-transcripts.json）有连续 ≥12 个词相同，不发送，说明原因。
4. 不保留原始 PDF，只留整理后的内容（沿用现有导入：只存提取文字和整理结果）。
5. 整理用顶栏选中的模型，只对这一次有效，不改设置默认；核对和盲做仍用 deepseek flash（CHECK_MODEL），与起草模型不同（requireDistinctModels）。顶栏选的就是 flash 时按钮说明原因。
6. 对话记录进备份和导出/导入。
进度可以是一行字或一张卡，但必须能取消，做完给「打开」链接。
0.9.0 对话只发用户打的字；附件只用于「做成杂志/书」，不把文件正文塞进对话（设计稿允许，但这次不做）。

## 服务与模型
GET /api/ai/models
  → 200 { services: [{ service: 'deepseek'|'claude'|'codex', name: 'DeepSeek'|'Claude'|'Codex', available: boolean, reason?: string }], checkModel: 'deepseek-flash' }
  checkModel = CHECK_MODEL（server/generationProvider.mjs），前端用它判断「做成杂志/书」按钮是否要提示换模型（仅当 service=deepseek 且 model===checkModel）。
  available：DeepSeek/Claude 钥匙串里有密钥（只查是否存在，不读值给前端），Codex 本机已登录。不可用的给 reason。
GET /api/ai/models?service=deepseek|claude|codex
  → 200 { service, models: [{ id: string, label: string }] }
  → 200 { service, models: [], error: '拉不到的原因（网络/密钥/未登录…）' }   不猜、不给默认列表。
  DeepSeek: listDeepSeekModels；Claude: SDK models.list()（新加）；Codex: codex app-server model/list。

所选模型存在档案设置里：settings.aiChat = { service, model }（PUT /api/learn/settings 现有接口，服务端校验 service 合法、model 为非空字符串 ≤200 字）。没存过时前端选第一个可用服务的第一个模型，但不写回，直到用户自己选。

## 对话
POST /api/ai/chat   Content-Type: application/json
  body { chatId?: string, service, model, message: string (1..20000 字) }
  → 200 application/x-ndjson，逐行：
    { type: 'start', chatId, title }            新对话时服务端生成 id 和标题（取首条消息前 30 字）
    { type: 'delta', text }                     流式片段（Codex 不能流式时整段一次发）
    { type: 'done', message: { role: 'assistant', text, service, model, at } }
    { type: 'error', message: '原因', code?: 'network'|'auth'|'quota'|'edito'|'aborted'|'other' }
  拒绝（发送前）：400/409 JSON { error }，例如 Édito 粘贴检查、模型不在该服务列表、服务不可用。
  关连接 = 取消；取消时用户消息照存，助手回复不存半截（或存为带 stopped: true 的已收文本——服务端定，告诉前端）。
  不自动重试，不换服务。推理强度用设置里的 reasoningEffort。
  系统提示：法语学习助手，用中文解释，法语例句照原样写，不编造出处。只发本对话的历史消息 + 这条。
GET /api/ai/chats → { chats: [{ id, title, updatedAt, messageCount }] }（新到旧）
GET /api/ai/chats/:id → { id, title, createdAt, updatedAt, messages: [{ role: 'user'|'assistant', text, service?, model?, at, stopped? }] }
DELETE /api/ai/chats/:id → { deleted: true }（前端先确认）
存储：<learn>/ai-chats/<id>.json，id 为服务端生成的随机十六进制（校验 /^[a-f0-9]{16,64}$/）。原子写入。

## 做成杂志 / 做成书
沿用：POST /api/library/books（导入，kind magazine 或 literature；EPUB 文件夹沿用现有打包流程），
GET /api/library/books/:id/process?service=&model=  → 现有 preview，sends.text 写明发给哪个服务的哪个模型、几页、分几次。
POST /api/library/books/:id/process  body 新增可选 { service, model }，只对这一次有效；不传时行为不变（设置里的服务）。
  model 必须在该服务的模型列表里；model 等于 CHECK_MODEL（deepseek flash）时 400，说明起草和核对要用不同模型。
  进度：现有 NDJSON 事件；关连接 = 取消。取消后不写半截的 processed 结果，书留在书库为「未整理」。
Édito 拦截：导入时文件名（去重音、不分大小写）含 edito，或文件 sha256 与内容库 edito/ 里任一文件相同 → 400「Édito 不能导入或发给 AI」。process 时同样检查。

## 取消与失败（前端行为，服务端配合）
- 在确认卡点「取消」（还没开始整理）或整理中点「取消」：前端中止请求，然后 DELETE /api/library/books/:id（移进「最近删除」，可恢复），卡片写「已取消，这本没有留在书库（可在最近删除里找回）」。
- 整理失败（不是取消）：书留在书库，卡片给出错误原文和「去书库重试」链接（/library/books）。
- 完成：卡片给「打开」链接 → /library/books/:id。
- 导入被拒（Édito、格式等）：卡片显示服务端的 error 文本，不进入下一步。

## 端口
服务端子代理 e2e 用 4173，前端子代理用 4174。演示（5195/5197）由我来开，你们不要启动 dev/demo 服务。

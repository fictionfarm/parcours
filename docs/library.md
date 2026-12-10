# 书库（导入的文学、杂志、教材）

服务端：`server/uploadedBooks.mjs`（导入、存储、本机识别、最近删除、路由）、`server/libraryBackup.mjs`（书库进备份）和 `server/libraryProcessing.mjs`（AI 整理和读取函数）。导入只存在本机；只有用户在书库里点「AI 整理」，才按下文「发送什么」把最少的文字发给设置里选的出题服务（`generationServiceOf` + `draftingConnection`，不自动换服务）。导入的书正文不进仓库、测试快照或日志。

## 存储

目录 `uploadedBooksDirectory()`：Mac App 是 `~/Library/Application Support/Parcours/library/books/`，开发时是系统临时目录，`PARCOURS_BOOKS_DIR` 可覆盖。

| 文件 | 内容 |
| --- | --- |
| `<id>.json` | 导入记录（见下），`id` 形如 `book-<16 hex>` |
| `<id>.processed.json` | 整理结果：`{ bookId, kind, service, model, promptVersion, processedAt, sourceHash, sends, attempts, result }` |
| `<id>.status.json` | 最近一次整理失败：`{ state: 'failed', kind, error, failedAt, batches? }`；多批里只有一部分没通过时 `batches = { total, failed, pages: ['第 31–60 页', …] }` |
| `cache/<id>/<key>.json` | 每次模型调用通过校验的回答；key = sha256(promptVersion, kind, service, model, 提示词, 发送的文字)，重试时复用。`promptVersion` 现为 `library-v2-<提示词哈希>`：v1 的缓存不再命中；已保存的整理结果不看 `promptVersion`，不会因此变成 `stale`，读取照常 |
| `ocr/<id>/` | 扫描版 PDF 原件和每页识别结果，识别完成后删掉 |
| `.trash/<id>/` | 最近删除：`book.json`（导入记录）、`processed.json`、`status.json`、`ocr/`（没识别完的扫描）和 `deleted.json`（`{ id, title, author, kind, format, deletedAt }`）。不进列表、阅读、出题和备份 |

导入记录：

```text
{ id, kind: 'literature' | 'magazine' | 'textbook', title, author, format: 'epub' | 'txt' | 'pdf', importedAt,
  textSource: 'text' | 'ocr', paragraphs: string[],
  pageCount?, pages?: [{ page, text }],            // 仅 PDF；text 是该页各行，用 \n 连接，保留页码行
  ocr?: { status: 'pending' | 'running' | 'done' | 'failed', done, total, error? },   // 仅扫描版
  metadataEdited? }                                 // 用户改过书名或作者后，三类整理都不再覆盖
```

书库之前导入的文件没有 `kind`、`textSource`，按 `literature`、`text` 读。

- EPUB、TXT 只能是文学；杂志、教材只接受 PDF。PDF 不带类型时按文学导入。
- 同一文字（扫描版按文件字节）再导入，返回已有的那本，`duplicate: true`，类型不变。
- TXT 的书名：第一行自成一段、像标题时用第一行，并从正文段落里去掉；否则用文件名。像标题指（`txtTitleLine`）：1–100 字、至少 2 个字母、不超过 15 个词；以大写字母、数字或开引号开头；不以 `. , ; : …` 结尾（`!`、`?` 可以）；不是 Chapitre / Partie / Livre / Prologue / Préface / Sommaire 等章节标题；且后面还有正文。用户改过书名（`metadataEdited`）的不受影响。

## 扫描版 PDF：导入后在本机后台识别

文字层不足（每页平均少于 20 个字母）就当作扫描版。三类都可以走识别。上限 `OCR_MAX_PAGES` = 300 页，超出返回 413 和中文提示（建议先拆小再导入）。

- 导入接口立即返回 202，记录里 `ocr.status = 'pending'`，`paragraphs` 为空。
- 后台逐页把 PDF 渲染成 PNG（`@napi-rs/canvas`），每 10 页一批交给 `ParcoursOCR`（Vision，和电影手册扫描版同一个助手，`cahiersIndex.mjs` 的 `runOcr`），再用 `libraryOcrLines` + `ocrPlainText(…, { margins: false })` 排出阅读顺序。不联网。
- 书库的过滤比电影手册宽（电影手册仍用 `readableOcrLines`：置信度 < 0.5 或框形异常就丢，并去掉页边）：低置信度但像正文的行保留，页边的行（标题常在页顶）保留，只丢噪点——没有字母或数字的 1–3 个字符（`.`、`—`、`~`），置信度 < 0.3、不到 4 个字符且没有 2 个连续字母的碎片，以及框形异常（竖排）且置信度 < 0.5 的行。纯数字的页码行仍去掉。
- 每读完一页存 `ocr/<id>/pages/<n>.json`，并更新 `ocr.done/total`。App 中途退出，下次读书库列表时从没读完的页继续。
- 某页读不出来就不保存那一页，整本标 `failed`（`error` 是中文原因）；`POST /:id/ocr` 只重读失败的页。
- 识别完成后 `textSource: 'ocr'`、`ocr.status: 'done'`，删掉 `ocr/<id>/`。识别完成之前不能整理（409）。

选这个方案而不是流式上传进度：识别一本几十页要几分钟，导入请求不必一直挂着，关掉页面或重启 App 不丢进度；前端轮询 `GET /api/library/books` 看 `ocr` 即可。

## 接口

都在 `/api/library/books` 下；错误一律是 `{ error: '中文说明' }`，不含路径。

| 方法和路径 | 请求 | 响应 |
| --- | --- | --- |
| `POST /` | 原始字节，`X-Parcours-File-Name`（URI 编码，**必填**，缺了 400、什么都不做），可选 `?kind=literature\|magazine\|textbook` | 201 `{ book, duplicate: false }`；扫描版 202；重复 200 `{ book, duplicate: true }`。400 类型无效，413 超过 50 MB 或超过识别页数，415 格式不支持，422 解析失败 / 非 PDF 选了杂志或教材 / 扫描版但没有识别组件 |
| `GET /` | | `{ books: BookSummary[] }`，按导入时间排序 |
| `GET /:id` | | `BookSummary` 的字段（不含 `paragraphCount`）加 `paragraphs`，PDF 还有 `pages`。404 |
| `PATCH /:id` | JSON，只能有 `kind`、`title`、`author` | 200 `{ book }`。400 其他字段或值无效，409 整理中，422 非 PDF 改成杂志或教材 |
| `DELETE /:id` | | 200 `{ deleted: true, id }`，书进最近删除。404 |
| `GET /trash` | | `{ books: [{ id, title, author, kind, format, deletedAt }] }`，最近删除，新的在前 |
| `POST /trash/:id/restore` | `Content-Type: application/json`（必填，否则 415） | 200 `{ book }`，原样放回（整理结果一起）。404 不在最近删除，409 书库里已有同一本（又导入过） |
| `DELETE /trash/:id` | | 200 `{ purged: true, id }`，彻底删除。404 |
| `GET /state` | | `{ signature }`：书库目录的指纹（书文件的名字、大小、修改时间，加最近删除的条目），每次读盘 |
| `POST /:id/ocr` | `Content-Type: application/json`（必填，否则 415、什么都不做） | 202 `{ book }`，重读失败的页。409 不需要重读，503 没有识别组件 |
| `GET /:id/process?service=&model=` | 查询参数可选 | `{ id, kind, status, sends }`：会发送什么，什么都不发。带 `service` 和 `model` 时按这个模型算，`sends.model` 和 `sends.text`（「会发送给 Claude 的 claude-sonnet-5-5：…」）写出服务和模型 |
| `POST /:id/process` | `Content-Type: application/json`（必填，否则 415、什么都不做）；请求体可空，或 `{ service, model }` | `application/x-ndjson` 事件流（见下）。开始前的拒绝仍是普通 JSON：400（模型不合规、Édito 文件），404，409 整理中或识别未完成 |
| `GET /:id/processed` | | 整理结果 `{ bookId, kind, service, model, promptVersion, processedAt, sends, result }`。404 未整理或结果过期 |
| `GET /:id/literature` | | 已整理的文学：`readImportedLiterature` 的结果（删后的 `paragraphs` 和 `chapters`，出题段落范围按这里的序号）。404 `{ error, code }` |
| `GET /:id/articles` | | 已整理的杂志目录：`{ book: BookSummary, articles: listImportedMagazineArticles({ bookId }) }`（不含正文）。404 `{ error, code }` |
| `GET /:id/textbook` | | 已整理的教材大纲：`readImportedTextbook` 去掉 `pages`（不含正文）。404 `{ error, code }` |
| `GET /:id/pages?pages=3,4` | | 已整理教材的连续 1–4 页：`readImportedTextbookPages`。400 页码不连续或越界，404 `{ error, code }` |

后四个读取接口给书库里的阅读器用；`code` 是 `not-found` 或 `not-processed`。导入文学的摘要列表（`GET /api/library/imported/literature`）和单篇杂志文章（`GET /api/library/imported/magazines/article?id=`，打开即记入阶梯任务「读过才算」）在 `server/importedReading.mjs`，书库前端也用这两条，不另开路径。

**防止别的网页代发**：只有学习者在书库里点了，才导入、重读或发给 AI。导入要求 `X-Parcours-File-Name` 头，`POST /:id/ocr` 和 `POST /:id/process` 要求 JSON 的 Content-Type。别的网页用普通表单发不出这两样；跨站 `fetch` 带上它们会触发预检，本服务不回 CORS 头，请求过不去。

### 前端路由（`src/v3`）

| 路由 | 页面 |
| --- | --- |
| `/library/books` | 书库：按类型导入、分组列表、状态、AI 整理（先显示 `sends.text`，点「发送并整理」才 POST）、编辑（见下）、两步删除（删除后原位置显示「已删除「书名」 · 恢复」）、底部收起的「最近删除」（恢复 / 彻底删除…，后者再确认一次）；有书在识别时约 2 秒轮询 `GET /` |
| `/library/books/:id` | 一本导入书：杂志列文章，教材列各节（练习页、听力页）；文学直接转到 `/library/literature/:id?from=books` |
| `/library/books/:id/pages/:page` | 导入教材按页读，一次两页（最后一页单独）；出题 `{ kind: 'textbook', id, pages }` |
| `/library/magazines/:articleId` | 导入杂志的文章；出题 `{ kind: 'magazine', id: articleId }` |
| `/library/literature/:id` | 导入文学：已整理用整理后的段落和章节并开放出题；未整理读原文、不出题。`?from=books` 时侧栏选中书库 |

书库每行（非编辑状态）只有「AI 整理… / 重新整理…」「编辑…」「删除」，识别失败时前面多一个「重新识别」。

**编辑…**：就地展开成「书名」「作者」两个输入框，PDF 再加类型（文学 / 杂志 / 教材，Segmented），按钮「保存」「取消」。

- 打开后焦点在书名框；Esc 等于取消；取消或保存成功后焦点回到「编辑…」。
- 书名去掉首尾空白后不能为空，书名和作者最多 200 字（同 `PATCH`）；空书名时「保存」不可用。
- 保存只 `PATCH` 有变化的字段（空白按服务端的方式合并后比较），什么都没变就直接收起、不发请求。
- 这本书已整理过（`processed` 或 `stale`）且改了类型时，保存前在行内提示「改类型后需要重新整理」。
- 整理中、识别中「编辑…」不可用。
- 保存成功后用返回的 `book` 刷新这一行，并发 `parcours:library-changed`（`uploadedBooksApi.update` 里统一发）；失败在行内显示中文错误，输入保留。
- 改了书名或作者，服务端记 `metadataEdited`，之后的整理不再覆盖书名和作者。

`BookSummary`：

```text
{ id, kind, title, author, format, importedAt, textSource, paragraphCount, pageCount?, ocr?, metadataEdited?,
  processing: { status: 'unprocessed' | 'processing' | 'processed' | 'stale' | 'failed', error?, failedAt?, message?, processedAt?, service?, model? },
  level?, chapterCount? (文学), articleCount? (杂志), sectionCount? (教材) }      // 后四项只在 processed 时出现
```

`stale`：整理后改了类型（或正文变了），旧结果保留但不再使用，需要重新整理。

### 这一次用别的模型整理（AI 侧栏「做成杂志 / 书」）

`processOverride`（`server/libraryProcessing.mjs`）：`{ service, model }` 只对这一次有效，不写设置；不传时照旧用「设置 › AI 服务」的服务。

- `service` 必须是 deepseek / claude / codex，`model` 是非空字符串（≤200 字），且在该服务当前的模型列表里（`aiChat.mjs` 的 `createAiModels`，列表缓存 5 分钟）。否则 400。
- `model` 等于 `CHECK_MODEL`（deepseek-flash）时 400：起草和核对要用两个不同的模型。核对和盲做仍用 `CHECK_MODEL`。
- 连接（`createGenerationConnection({ model })`）：DeepSeek 用这个模型代替 `pickDeepSeekDraftModel`；Claude 用这个模型，是否带 adaptive thinking 和 effort 按模型列表里的 capabilities（没有时按型号，见 `claudeRequestShape`）；Codex 在 app-server 的 `thread/start` 和 `turn/start` 里指定这个模型，推理强度要在它的 `supportedReasoningEfforts` 里。
- 缓存键里本来就有 service 和 model：换模型会重新发送，同一模型再整理用缓存。结果里的 `service`、`model` 是这次实际用的。

### Édito 文件不进书库

Édito 有自己的入口（Édito 阅读页、听写页），书库里再导入一份只会重复，所以 Édito 的文件不导入书库、不做 AI 整理（`server/editoGuard.mjs`）。这是按文件判断，不比对文本内容；其他地方（AI 对话、划词翻译、写作批改等）都不按内容拦截 Édito（用户 2026-12-06 定）。Édito 页面里本来就不提供 AI 功能。

- **导入**：文件名去重音、不分大小写后含 `edito`（紧跟 `r` 的不算，例如 éditorial、editor），或文件 sha256 与 Édito 文件夹（内容库包内的 `edito/` 和本机 `Application Support/Parcours/library/Edito B2`，`PARCOURS_LIBRARY_ROOT` 设了也查）里任一文件相同，400「Édito 有自己的入口，不需要导入书库，也不用 AI 整理。」，什么都不存。只对大小相同的 Édito 文件算哈希，按 路径+大小+mtime 缓存。
- **整理**（`GET` 和 `POST /:id/process`、`processBook`）：再查一次书名、导入记录里的文件名和 sha256（`<id>.json` 的 `source: { fileName, sha256, bytes }`，导入时记下，书库列表不显示；这次以前导入的书没有它，只查书名），扫描版还没识别完时也查留着的 `ocr/<id>/source.pdf`。命中同样 400，不发送。
- 注意：按文件名判断会把名字里带 `éditorial` 之类的文件也拦下。

### 整理的事件流

每行一个 JSON：

1. `{ type: 'sends', sends: { summary, characters, calls, share, service, serviceName, text } }`，`text` 是给界面显示的整句「会发送给 …：…」。
2. 每次调用：`{ type: 'progress', progress: { stage, call, calls, done } }`（`call` 是这一批在页序里的序号，`calls` 是现在的批数，`done` 是已结束的批数，通过与否都算），`stage` 是 `sending`、`resending`（返回的不是有效 JSON 或没有 `choices`，同一请求原样再发一次，带 `attempt: 2`；只一次，不换服务、模型、推理强度；网络、密钥、额度错误不重发；目前只有 DeepSeek 连接这样做，`generationProvider.mjs`）、`retrying`（第一次没过校验，带错误清单重写）、`checking`、`cached`（用了缓存，没发送）、`failed`（这一批没通过，其他批继续）；最后 `saving`。
3. 成功 `{ type: 'result', result: { book: BookSummary, processed } }`；失败 `{ type: 'error', error }`。

同一本书同一时间只跑一个。连接关闭即中止，中止不写结果、不记失败。删除会先中止正在跑的整理和识别。

## 发送什么、AI 返回什么、程序怎么截取

「会发送给 …」里数量为 0 的项不列（`sendsSummary`）。

所有回答都先由程序校验，不合格带错误清单重试一次（同 `taskCorrection.mjs`），仍不合格就失败并给中文原因。模型只返回位置、标题和等级；正文一律由程序从原文删减和切分，章名和标题都换成原文里的写法（只容许大小写和引号、撇号样式不同）。

**书名和作者**（三类的第一批都返回 `title`，文学和教材还有 `author`）

- 校验：`title` 不能为空；和当前书名不同时，必须能在本批发过的文字里找到（找不到就带错误清单重试，提示词要求找不到就照抄当前书名）。`author` 可以是空字符串；非空且和当前作者不同时，同样要在本批发过的文字里找到。
- 写法：一般换成原文里的写法（`findOriginal`）。书名在原文里是全大写（封面常见）时，保留模型给的大小写，前提是两者只差大小写，不能多字、少字、改字，也不能改重音、空格或标点；否则仍用原文写法（`originalTitle`）。作者照常用原文写法。提示词要求原文全大写时按法语习惯给出正常大小写。兜底：最终书名仍是全大写（至少 4 个字母、没有小写字母）时，程序转成法语句首大写（全部小写后只把第一个字母大写，如「La gazette inventée」，`sentenceCaseTitle`）。只对书名，作者不动；`metadataEdited` 的书名不写回，也就不动。
- 写回：用户没改过书名作者（没有 `metadataEdited`）时，用整理出的书名、作者更新导入记录；改过就不覆盖。杂志只更新书名。
- 发送的内容不变：书名本来就在输入里（`title` 字段），只是多要了返回字段。

**文学**（`paragraphs`）

- 发送：开头 40 段、结尾 25 段、全书里疑似标题 / 注释 / 页码 / 导航的短段落（不以句末标点结尾的 100 字以内段落，或以 Chapitre、Table、Notes、数字注号等开头的段落），每段最多 300 字；再加最多 3 段 1500 字以内的样本正文。疑似段落多于 250 段时分批，后续批只发疑似段落。
- 返回：`title, author, level, levelReasonZh, remove: [n], chapters: [{ start, title }]`（后续批只有 `remove, chapters`）。
- 校验：`remove` 只能是本批发过的序号、升序不重复，删掉的字母不超过全书 30%；`start` 在范围内且本批发过（或它前一段发过），章名能在 start 前两段到 start 的原文里找到；书名、作者见上「书名和作者」；等级在 A1–C1。
- 结果：`{ title, author, level, levelReasonZh, removed, chapters: [{ title, from, to }], paragraphCount }`。`removed` 是导入段落序号；章的 `from/to` 是删后段落序号（从 1 开始，和文学出题的段落范围同一口径）。用户没改过书名作者时，用整理出的书名作者更新记录。

**杂志**（`pages`）

- 发送：每页开头 4 行、结尾 3 行、最多 8 个 70 字以内的短行、最长的 2 行（截到 160 字），每批 30 页。
- 返回：第一批 `title, articles: [{ title, section, level, start: { page, line } }], skipPages, dropLines`，`title` 是刊名（封面或页眉上印的，可连同期号）；后续批没有 `title`。
- 校验：开始页在本批，开始行是发过的行，不在 skipPages，按页码行号升序；标题在该行起 4 行内（或该页）找得到（找不到时按下文「小错」修正，不打回），栏目在该页找得到；dropLines 必须是发过的整行原文；skipPages 在本批。合并后：每篇都要有正文，文章正文合计不少于全期文字的 35%。
- 截取：每篇从开始行到下一篇开始行之前；去掉 skipPages 整页、与 dropLines 相同的行（所有页）、纯数字页码行，以及开头属于标题和栏目的行；行按句末标点接成段落。
- 结果：`{ title, articles: [{ id: '<bookId>-a<n>', title, section, level, pages: { from, to }, start, paragraphs, spreads: [{ page, text }] }], skipPages, dropLines }`，id 匹配 `^[a-z0-9-]+$`。

**杂志的分批和重试**（`processBook`，`server/libraryProcessing.mjs`）

- 分批：按页序每批 30 页（`MAGAZINE_PAGES_PER_CALL`），第一批多要刊名。预览里的「分 N 次发送」就是批数。
- 并发：同时发 2 批（`LIBRARY_CONCURRENCY`，DeepSeek 和 Claude）；Codex 一次 1 批（`CODEX_CONCURRENCY`）。每批仍各自受 10 分钟的单次调用上限（`LIBRARY_CALL_TIMEOUT_MS`）。并发不缩短单批时间：12-04 实测并发 2 时单批约 5.5–6 分钟，整期总时长和逐批发送时差不多（约 12 分钟），没遇到 429。
- 一批失败不影响别的批：没通过校验（重写一次后仍不过）、回答被输出上限截断且不能再对半分（少于 10 页），或请求本身出错（超时、限流、服务端错误等），都只记这一批失败，其余批照常跑完。通过的批立即写进 `cache/<id>/`。所有批结束后，只要有一批失败，整次整理就失败，不写结果。
- 截断：回答因输出上限被截断（`finish_reason: 'length'`）且这一批至少 10 页时，对半分成两批重发（每半至少 5 页，`MIN_PAGES_PER_CALL`），前一半保留第一批才有的刊名要求；下次重试时如果某一半已有缓存，直接按两半处理。
- 报错：只有一批时直接给这一批的原因。多批时写成「N 批里有 M 批没整理成。第 31–60 页没通过：两次都没通过检查：第 2 篇（第 35 页第 1 行）level 必须是 A1、A2、B1、B2、C1 之一。其余 K 批已经保存；可以单独重试没通过的批次，已保存的不会再发送。」：每批先写页码范围，校验错误写到第几篇、哪页哪行、哪个字段；同时在 `status.json` 记 `batches`。
- 重试：书库按钮在有 `batches.failed` 时显示「重试没通过的批次…」，预览末尾加一句「上次已整理好的 K 批不再发送，这次只重试没通过的 M 批。」。实际仍按同样的分批跑一遍，通过的批命中缓存（`cached`，不发送），只有失败的批重新发送。缓存键含提示词版本、服务、模型和发送的文字，换了服务或模型就全部重发。各批都通过、但合起来不成立（例如某篇没有正文、正文不到全期 35%）时删掉这本书的缓存，下次从头发送。
- 整个任务停下：某批的请求返回 400、401、402、403（请求无效、密钥、额度、权限，每批都会一样，`STOPS_EVERY_BATCH`），或连不上所选服务（建立连接这一步就失败）时，立即中止正在跑的其他批，整次失败；已经通过的批照样留在缓存里。用户取消同样中止所有在跑的批，但不写结果也不记失败。
- 程序直接修正、不打回重写的小错：文章标题为空（或在开始行附近 2 行内找不到相近的写法）时，用开始那一行的前几个词作标题（最多 80 字，`untitledTitle`，记 `untitled`）；标题抄得略有出入时换成本页印着的最接近的一行；栏目在本页找不到就置空；第一批的刊名为空或原文里找不到时沿用当前书名；`dropLines` 里不是发过的行直接去掉。

**教材**（`pages`）

- 发送：开头 6 页全文（目录，每页最多 2500 字）；其余每页开头 2 行、结尾 1 行（印刷页码）、最多 4 个 60 字以内的短行，每批 60 页；再加最多 3 页 1200 字以内的样本。
- 返回：第一批 `title, author, level, levelReasonZh, sections: [{ title, startPage }], exercisePages, listeningPages`（`author` 是编者或出版方，原文里印着才给，否则空字符串）；后续批没有书名、作者和等级。
- 校验：startPage 升序不重复、在范围内（后续批只能是本批的页）；标题在目录或开始页里找得到；练习页、听力页是本批发过的页。
- 结果：`{ title, author, level, levelReasonZh, sections: [{ title, pages: { from, to } }], exercisePages, listeningPages }`，每节到下一节开始的前一页为止，页码都是 PDF 页码。教材不进主线课程。

## 删除、最近删除和备份

`DELETE` 先中止正在跑的整理或识别，再把导入记录、整理结果、失败状态和 `ocr/<id>/` 改名移进 `.trash/<id>/`（都在书库目录内），删掉 `cache/<id>/`。导入记录最后移；它移不动时其余的移回原处。学习记录在 learn 目录，不删。不自动清空；「彻底删除」只删 `.trash/<id>`。`.trash` 或其中的书是软链接时拒绝操作，不跟随软链。同一本书再删一次会替换最近删除里的旧一份。

**备份**：「导出一份备份」（`learnFolder.mjs`）在书库有书时，先把 learn 文件夹复制到临时目录，再把书库的 `<id>.json`、`<id>.processed.json`、`<id>.status.json`、`ocr/<id>/` 复制到其中的 `.parcours-library/books/`（只复制普通文件和文件夹，不跟随链接；不含 `.trash`、`cache/`），然后照旧打包。zip 仍只有一个顶层文件夹，旧版本也读得懂。没有书时和以前完全一样。

**恢复**（`learnRestore.mjs`）：解包后把 `.parcours-library/books` 挪到暂存区，learn 文件夹照旧。确认时先导出安全备份（含当前书库），换 learn 文件夹，再把当前书库改名为同级的 `books.before-restore-<时间>`、暂存的书库放上去。书库这一步失败时 learn 也换回，两边都不留半恢复。旧备份（没有书库）只恢复 learn，书库不动；书库目录或其上级 `library` 是软链接（旧试用档案）时同样不动书库。预览里只有备份带书库时才显示「书库 n」。

**App 外的改动**：`GET /` 每次读目录，没有内存缓存。前端在窗口重新获得焦点或变为可见时读一次 `GET /state`，指纹变了就发 `parcours:library-changed`，书库页和今天的计划重新拉列表。不轮询。

## 书库目录（`server/libraryCatalog.mjs`、`libraryCovers.mjs`、`bylines.mjs`）

书库页只做目录和管理（接口约定：`docs/tasks/library-redesign-contract.md` §1–§4）。`GET /api/library/catalog` 把内置电影手册期（阅读索引）、内置文学（`content/literature/*.json`）、内置课本（`/api/textbooks` 的书）、本机有 PDF 的 Édito 和导入的书合成一张表，每项有统一的标题、作者行、状态、排序键和能否做封面；读不到的一类（没配索引、没有内容库）直接不出现。`GET /api/library/catalog/:id` 加上目录（杂志按节的文章、文学章节、课本单元或 Édito 音轨清单），`PATCH` 改标题和作者：导入的书照旧改自己的记录（`metadataEdited`），内置条目和 Édito 写 learn 目录的 `library-overrides.json`（作者传空串恢复原值）。`GET /api/library/cahiers/issues` 给电影手册页的期数下拉：内置在前，已整理的导入期刊按月份插入，和内置某期重复的导入期刊（见下「导入的期刊」）不列出；导入期刊能定出刊号时带刊号。

- **作者**：期刊是主编或「Cahiers du cinéma」；文章依次用索引或整理结果里的作者、本地署名规则（`bylines.mjs`：开头的 « par … »、« Propos recueillis par … »、文末 « Prénom Nom ■ » 等）、「补全作者」的结果；都没有就是空串。
  - **不是作者的署名**（12-05 复验：513/1293 篇有作者，其中约 49 条是图片/发行署名，约 25 条是作者后面连着摄影师）：`bylines.mjs` 的 `authorName`（`private-library.mjs` 照旧转出）同时管索引作者（读取时在 `normalizeCahiersArticle` 里经 `indexAuthor` 处理，不改索引文件和文章 id；书库 `issueArticles` 对索引作者和已存的补全结果再过一次）、阅读页从版面或标题行认出的署名、本地规则和补全作者取出的名字（`leadingName`）。含 Photo(s)、Courtesy、Film(s)、Distribution（大小写都算）、Production(s)、Pictures、Studio(s)、Collection、全大写的 DR，或含 © 的，不算作者（第二轮复验后又加了机构和公司词：Filmes、Distributions、Diffusion、Inc、S.A.、Ltd、GmbH、Media、Médias、Entertainment、Bros、Éditions、Partenaire(s)、Présidence、Fonds、Royale、Courrier、Présentations、Droits、Réservés、Cinemateca、Cinémathèque、Cinematografica；« De » 不算，« Brian De Palma » 是人名）；索引作者因此变空时按没有作者算，本地规则和补全作者可以接上。没有逗号时，每个 « et » 两边各自看：没有 particle 时，4 个及以上大写词只留前两个（第一个人）；3 个词照旧（« Prénom Nom Nom » 可能是一个人）。阅读页的署名只来自索引和版面，不读本地规则和补全作者的结果。课本用 manifest 的 `authors` / `publisher`，再没有就用 `server/textbookCredits.mjs`（只放出版社；L'atelier B1/B2 和两本 Cahier 的 manifest 标题是文件名，这里另给显示标题，有就用它；12-04 从 `content/` 搬进 `server/`，因为 Mac 打包只复制 `content/reference` 和 `content/literature`）。
  - **第二轮复验**（12-05，63475ee：467/1293 篇有作者，其中本地规则 205 篇；仍有 49 条不是作者：机构、发行、栏目和标题 38，索引里名字夹在句子中间 4，只剩首字母的「Prénom T」4，断开的连字符 3）：
    - 名字的写法（`leadingName`、`authorName`）：不换行连字符和其他 Unicode 连字符当 « - »；« Cooper- Hadjian » 接回 « Cooper-Hadjian »；名字后面被 PDF 拆开的大写字母接回（« Prénom T amayo » → « Prénom Tamayo »，后面是 « la »、« est » 这类小词时不接）；名字末尾单独的大写字母（有没有点都算）去掉，剩下不够名 + 姓就不算；名、姓两个大小写混排的词之后出现全大写词（两个字母以上），名字到此为止（« Olivia Cooper-Hadjian PLANTA »），这个全大写词是 DR 这类署名词时整条不算。只有一个混排词时，全大写的姓照旧（« Jean DUPONT »）。
    - 索引作者（`indexAuthor`，书库和阅读页都用）：按逗号分成几个人，每个人都要整段读成人名（`leadingName` 的 whole 模式），否则整条当作没有作者。索引把署名和正文夹在一起时（« X Y à la Cinémathèque française »、« X et Y, il s'intitule … »、« l'intime Entretien avec … »），分不清哪部分是作者，所以一条都不留。
    - 认人（`knownPeople`、`knownPerson`）：本地规则读出的名字，每个人都要是内置索引作者里出现过的人，或者至少「名 + 姓」且名在索引作者里出现过；否则这条规则结果作废，接着看下一条规则结果，都不行就算没有作者，可以交给补全作者。认识的人只从内置索引作者里来（导入的杂志也用这份），不按规则命中次数算（发行商也会反复出现）。补全作者的候选不按认人过滤。
    - 结果（只计数的脚本，用内容库里的索引算，和 63475ee 在 App 里的 467/205 对得上；名单是复验列出的 37 个不是作者的名字）：有作者 467 → 401 篇（索引 262 → 254，本地规则 205 → 147）；名单上 37 个名字不再原样出现在任何文章的作者里；认人拒掉 34 篇的规则名字，其中 13 个在名单上。另有 34 篇作者变了、旧名字不在名单上（8 篇是名字被改写，26 篇是去掉），要人工看是不是误伤，交给复验判断。
- **主编**（12-04）：内置期在做封面时找，先读 PDF 文字层的前 6 页和后 3 页（刊头常在第 5 页社论旁），文字项按位置拼接，不在同一个词中间插空格；「Rédacteur en chef」被拆字、拆行，名字被拆成两行都能认。PDF 读不到时用阅读索引里这一期的页文字（前 4 页、后 3 页）。结果写进 `<id>.meta.json`（`editor`、`editorSource: pdf | index`、`checked`）；以前做的封面 meta 没有 `checked` 或版本较旧时，再找一次，不重做封面。导入期刊从记录的前 4 页、后 3 页找（旧记录没有页文字时用开头 30 段、结尾 10 段）。
- **文章文字按句**（12-04）：内置索引里每页是一行（中位约 3700 字），所以署名规则和补全作者都先把文章拆成句子（补全作者找候选时会跨句取前后文）：`Intl.Segmenter('fr')` 分句，换行处和「■」之后也断开，« J.-L. »、« M. » 这类缩写不断开。一篇文章从上一篇末页开始时（« … Jean Dupont ■ Le nouvel article… »），首页里到第一个「■」为止的句子归回上一篇；一篇末页在自己的「■」之后还有下一篇的开头时，截到「■」。只在挪动的部分不超过那一页的一半时这样做；单页文章要那一页有两个「■」才挪。
- **导入的期刊**：从文字层（或 OCR）的前 3 页和刊头页读刊号、月份（旧记录没有页文字时看 PDF 自带标题和开头 30 段），读不到再看原文件名。刊号跳过登记号：前面同一句 40 字内有 Commission paritaire、CPPAP、ISSN、ISBN、Dépôt légal、SIRET/SIREN、RCS、Imprimé 的不算，且只认 500–1500；月份优先取刊号后面紧跟的那个。和内置期对比（12-04）：先按年月找（只写「Août」的也认同年的「Juillet–Août」），找不到再按刊号；刊号和同月那期不一致时以月份为准。找到就用内置那期的标题、刊号和排序，并标 `duplicateOf`。
- **目录分节**（12-04）：同名的节不相邻时合成一节（如两段「其他」），位置按第一次出现，文章保持原顺序。
- **导入时**：EPUB 的 nav.xhtml / NCX 目录按 spine 映射到段落序号（扣掉被去掉的前置段落），存进记录的 `toc`；EPUB 封面图或 PDF 第 1 页做成封面放进缓存。之前导入的书不回补。

**封面缓存**：`$PARCOURS_CACHE_DIR/library-covers/`，没设置时 `~/Library/Caches/Parcours/library-covers/`。文件名带来源指纹（大小和修改时间，导入的书用原文件 sha256），来源变了自动重做；`<id>.meta.json` 存做封面时读到的主编（见上「主编」）。同时最多做 2 张，同一项并发请求共用一次。缓存不在 learn 和书库目录里，**不进备份**，丢了会重做（导入的文字版书除外：原文件不保留，丢了就显示文字封面）。全部在本机渲染，不发给任何服务。

**补全作者**（`GET` / `POST /api/library/catalog/:id/authors`）：只在用户点了以后，只针对一期杂志里本地规则之后仍没有作者的文章，发给「设置」里整理用的那个服务和模型（同一推理强度，不换服务、不提高强度）。12-05 起改成「候选编号」（之前发开头 4 句和结尾 4 句，复验一期 19 篇补上 0 篇：署名多在句子中间，后面还接着图片署名）：
- 候选（`authorCandidates`）：在文章全部句子里找每个 « par X »（« Propos recueillis par X »、« (entretien) réalisé(e)(s) par X » 也是这个 par），X 要由本机读成人名（`leadingName`，含上面「不是作者的署名」）。同一名字只留一个；开头 4 句和结尾 4 句里的优先，其余按出现顺序；每篇最多 6 个（`AUTHORS_CANDIDATES`）。没有候选的文章不发送。
- 发送：每篇只发候选的窗口——par 前约 60 字、par 和名字、名字后约 60 字（`AUTHORS_WINDOW`，在词边界截断，截断处加 …，可跨句），用 ⟦ ⟧ 标出这处 « par 名字 »；候选编号在整批里唯一，每批最多 25 篇、串行。例：`文章 1\n[1] …une fin inventée. Critique signée ⟦par Claire Inventée⟧ Photo Paul Fictif © Maison…`。
- 回答：模型只回 `{ articles: [{ article, candidate }] }`（没有署名时 `candidate` 为 0），不回抄文本。服务端检查编号属于这篇；作者名永远用本机切出的名字，不用模型回的文字；不通过的丢掉，不重试。
- 不开 thinking、`max_tokens` 4000（12-05 第二轮复验：一期补上 0/10。用编造的 25 篇文字实测，DeepSeek 开 thinking 时 4000 个 token 全用在推理上，`finish_reason` 是 `length`、`content` 为空；关掉后 10 篇 10 篇都对、约 2 秒；满批 25 篇约 3 秒，`finish_reason` 是 `stop`，25 条都能解析）。回答为空、不是 JSON 或没有 `articles` 数组时报错（「…这次没有给出可用的回答（回答被截断），前 n 批已经保存，请重试。」，502），不再显示「补上 0/N」；已经核对完的批次照旧保存。
- 预览如实说明：多少篇有候选会发送、多少篇没有候选不发送、只发署名候选前后的短窗口（带编号）、分几次发送、名字由本机取出；没有可发送的文章时 `articles` 为 0。完成时的「补上 x/y」里 y 是发送了的篇数。
- 结果存 learn 目录的 `library-authors.json`（`{ [articleId]: { author, line, at } }`，`line` 是候选所在句子的序号，从 1 起；随备份走），每批核对完就写，取消时已完成的批次保留。POST 必须是 `Content-Type: application/json`，回 NDJSON；不碰 Édito、导入的文学和课本。从备份恢复期间，目录的编辑和补全作者返回 409，正在跑的补全作者会停下。

## 给后续任务用的读取函数（`server/libraryProcessing.mjs`）

未导入、已删除、类型不对：抛 `LibraryUnavailableError`（`statusCode: 404`，`code: 'not-found'`）；未整理、整理失败、结果过期：同一个错误，`code: 'not-processed'`。列表函数跳过这些书。都接受 `{ directory }`（测试用临时目录）。

| 函数 | 返回 |
| --- | --- |
| `listImportedLiterature({ directory })` | `ImportedLiterature[]` |
| `readImportedLiterature(id, { directory })` | `{ id, kind: 'literature', uploaded: true, level, levelReasonZh, title, author, format, textSource, processedAt, paragraphs, chapters }`，字段尽量同 `content/literature/*.json`（没有 ladder、work、year、source） |
| `listImportedMagazineArticles({ directory, bookId? })` | 文章摘要 `{ id, issueId, issueTitle, title, section?, author, level, pages, wordCount, readMinutes, textSource }` |
| `readImportedMagazineArticle(articleId, { directory })` | 同 `cahiersArticle()` 的形状：`{ issue: { id, title, number, documentId, textSource }, article: { id, issueId, title, section?, author, level, pages: number[], wordCount, readMinutes, spreads: [{ page, text, wordCount }], paragraphs }, sequence }` |
| `readImportedTextbook(id, { directory })` | `{ id, kind: 'textbook', title, author, level, levelReasonZh, textSource, pageCount, processedAt, sections, exercisePages, listeningPages, pages }` |
| `readImportedTextbookPages(id, pages, { directory })` | 连续 1–4 页：`{ title, accuracy: 'original' \| 'ocr', section, pages: [{ page, text, wordCount }] }` |

接入出题、仿写、今天的阅读、阶梯任务时，`textSource: 'ocr'` 对应现有的 `accuracy: 'ocr'`。

## 接入学习的接口（`server/importedReading.mjs`）

只读已整理的书；都是 `GET`，错误是 `{ error: '中文说明' }`：书被删是 404「这本书已不在书库里。」，没整理或结果过期是 404「这本书还没有 AI 整理。」。

| 路径 | 响应 |
| --- | --- |
| `/api/library/imported/literature` | `{ books: [{ id, title, author, format, level, textSource, processedAt, paragraphCount, chapters }] }`：已整理的文学，不含正文。`paragraphCount` 和 `chapters` 都按整理后的段落。今天的阅读轮换（`candidatesFor`）、今天页「读书」位和「我的 › 阅读」用它 |
| `/api/library/imported/magazines/daily?date=YYYY-MM-DD[&preview=1]` | 当天一篇导入杂志文章：`readImportedMagazineArticle` 的形状加 `date` 和 `link`（`/library/magazines/<articleId>`）。跳过撤回的期和文章；优先文字层、400–1500 词的文章，没有就选文字层文章，再没有才选 OCR 文章；按日期轮换。没有可选文章时返回 404，日期格式不对返回 400。不带 `preview=1` 时记为打开（见下）；今天页的封面带 `preview=1` |
| `/api/library/imported/magazines/article?id=<articleId>` | 一篇文章，形状同上，没有 `date` 和 `link`。打开时调用 `recordTaskMaterialOpen` 记入 `material-usage.jsonl`，阶梯任务按「读过才算」把它排除；记录写失败不影响读取 |

每日杂志和电影手册的「每日文章」是并列的两条，不合并：电影手册按自己的栏目和结束符 ■ 选文章，今天页的电影手册位也只放电影手册。

其他接入点：

- 出题（`/api/material-questions`）：
  - 文学：`{ kind: 'literature', id: 'book-…', range }`，range 按整理后的段落。
  - 杂志：`{ kind: 'magazine', id: articleId }`，整篇。
  - 教材：`{ kind: 'textbook', id: 'book-…', pages: [n] | [n, n+1] }`。
  - `textSource: 'ocr'` 时不自动判分，学习者自评。导入教材没有行置信度，OCR 的整本都自评。
  - 题目缓存的键包含 `processedAt`，重新整理后不复用旧题。
- 仿写和口语题（`/api/material-prompts`）：支持导入文学和杂志文章，回到原文的链接分别是 `/library/literature/:id?paragraph=n` 和 `/library/magazines/:articleId`。教材页只出阅读题：课本页多是指令和练习，没有可以出题的中心话题。
- 阶梯任务（`taskReadingCatalogue`）：
  - B1 及以上加入已整理的导入文学和杂志文章，规则同内置书和电影手册：OCR 的不进，撤回同样生效。
  - 只有 Mac App 或设了 `PARCOURS_BOOKS_DIR` 时才读书库，开发和测试里不读。
  - 导入教材不进任务。
- 例句：书删除后例句保留，标签不变；状态里标 `sourceRemoved`，界面显示「已删除的书」，不给「回到原文」。

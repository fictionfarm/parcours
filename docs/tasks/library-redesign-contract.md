# 书库改版（0.9.0 第五批）接口约定

用户 2026-12-04 要求（原话）：「书库可以是带封面的吗？……然后统一标题，补充作者。点进去之后，进入到该期杂志的章节、文章，同样也是标题+作者。重要的是，书库中不直接进入阅读，功能不能和书架中的其他三个页面重复。」

## 0. 原则

- 书库只做**目录和管理**：看全部条目（封面、标题、作者）、看目录、导入、AI 整理、编辑标题和作者、删除导入的条目、补全作者。
- **书库里没有任何去阅读路由的链接或按钮**：不出现 `#/library/cahiers/*`、`#/library/magazines/*`、`#/library/literature/*`、`#/library/textbooks/*` 的链接，没有「继续读」「阅读」「打开单元」。阅读只在 课本 / 文学 / 电影手册 三页。
- 课本、文学两页不改版；只把指向书库阅读路由的链接改到新的阅读路由（§5）。
- 演示和测试只用自编内容；私有正文（课本、电影手册、Édito）不进测试、截图或模型。

## 1. 目录接口（服务端，新文件 `server/libraryCatalog.mjs`）

### 条目 id

| 来源 | id | 例 |
| --- | --- | --- |
| 内置电影手册（`cahiersIndex()` 的期） | 期 id 原样 | `cahiers-0123456789ab` |
| 内置文学（`content/literature/*.json`） | `literature-<doc.id>` | `literature-daudet-chevre` |
| 内置课本（`/api/textbooks` 的书） | `textbook-<id>` | `textbook-latelier-a1` |
| Édito（本机有 PDF 时） | `edito-<kind>` | `edito-student` |
| 导入的书（uploadedBooks） | 原 id | `book-0123456789abcdef` |

### `GET /api/library/catalog`

```ts
{ items: CatalogItem[] }
interface CatalogItem {
  id: string
  segment: 'magazine' | 'literature' | 'textbook'
  source: 'bundled' | 'imported'
  title: string            // 统一后的标题（§2）
  author: string           // 统一后的作者行；空串由前端显示「署名不详」/「作者不详」
  authorSource?: 'index' | 'rule' | 'model' | 'metadata' | 'manifest' | 'publisher' | 'edited' | 'fallback'
  info: string[]           // 信息行的片段，前端用「 · 」连接：如 ['N° 836', '100 页', '45 篇']
  sort: string             // 段内排序键（§3），前端按它升序
  cover: boolean           // 服务端认为能做封面（PDF/EPUB/扫描页）；false 时前端直接用文字封面
  status: 'new' | 'reading' | 'processing' | 'unprocessed' | 'stale' | 'failed' | 'ocr'
  progress?: { read: number; total: number; unit: 'articles' | 'percent' } // status 为 reading 时
  duplicateOf?: { id: string; number: string } // 导入的期刊与内置同一期：{ id: 内置期 id, number: '822' }
  canDelete: boolean       // 只有 source 'imported'
  canProcess: boolean      // 只有 source 'imported'（就是现有的 AI 整理）
  canFillAuthors: boolean  // segment 'magazine' 且已有文章列表、且有文章还没有作者
  editable: boolean        // 编辑标题和作者；Édito 也可以（只存本机）
  upload?: UploadedBookSummary // source 'imported' 时附上现有摘要，前端的整理/删除/识别流程照旧用它
}
```

- 状态：导入的书先看识别 / 整理状态（`ocr`、`processing`、`unprocessed`、`stale`、`failed`）；其余按阅读记录：一篇都没打开 / 一段都没读是 `new`，否则 `reading`。
  - 杂志：`learn/material-usage.jsonl` 里 `opened` 的文章数（内置、导入同一个文件）→ `{ read, total, unit: 'articles' }`。
  - 文学：阅读记录（learn store 的 reading）读到的段落占比 → `unit: 'percent'`，`read` 是 0–100 的整数。
  - 课本：课本进度（`/api/learn/textbook/progress` 的数据）看过的页数 / 总页数 → `percent`。
- 读不到某一类（例如本机没有电影手册索引、课本内容库不在）时，这一类直接不出现，不让整个接口失败。

### `GET /api/library/catalog/:id`

```ts
{ item: CatalogItem; contents: Contents }
type Contents =
  | { kind: 'magazine'; sections: { name: string; articles: { id: string; title: string; author: string; pages: [number, number]; readMinutes: number; level: string }[] }[] }
  | { kind: 'literature'; chapters: { title: string; from: number }[]; paragraphCount: number }   // chapters 为空 → 前端显示「这本书没有分章」
  | { kind: 'textbook'; units: { title: string; pages?: [number, number] }[] }
  | { kind: 'none'; reason: string }  // 导入后还没整理：例「还没有整理，整理后才有目录。」
```

- 杂志按文章在刊内的顺序分节（连续相同 section 合成一节；没有 section 的放在「其他」）。
- 文学章节：整理结果的 chapters 优先；为空时用导入时从 EPUB nav.xhtml / NCX 读出的目录（§4）；都没有就是空数组。内置文学没有分章，返回空数组。
- 课本：manifest 的 units（`Unité n · 标题`，页码范围）；没有 units 时用 sections；Édito 没有单元表，用它的音轨清单（`Piste n · 标题`，页码标注放 pages 的位置用 title 后缀），只读本机清单，不发给任何模型。

### `GET /api/library/catalog/:id/cover`

- 200 `image/jpeg`，约 300 px 宽；`Cache-Control: private, max-age=86400`。
- 没有封面（无法提取、来源不在）时 404 `{ error }`，前端保留文字封面。
- 生成规则：
  - 内置电影手册：原刊 PDF 第 1 页（沿用 `cahiers-pdf-core` / `renderCahiersPage` 的渲染）。
  - 导入的 PDF：扫描版用保留的 `ocr/<id>/source.pdf`；文字版原文件不保留，**导入时**就把第 1 页渲染进封面缓存（§4）。
  - 导入的 EPUB：OPF 里 `properties="cover-image"` 或 `<meta name="cover">` 指向的图，导入时缩到 300 px 宽存进缓存。
  - 内置课本：扫描版第 1 页的 PNG（`pages/0001.png` 或 manifest 第一页）；EPUB 版课本找 assets 里的封面图，找不到就 404。
  - Édito：本机 Édito PDF 第 1 页（只在本机渲染，不发给任何模型）。
  - 内置文学：没有封面，`cover: false`。
- **缓存**：`$PARCOURS_CACHE_DIR/library-covers/`，没有设置时 `~/Library/Caches/Parcours/library-covers/`。文件名带来源指纹（大小 + 修改时间或 sha），来源变了自动重做。缓存不在 learn / books 目录下，因此**不进备份**；单测和 e2e 一律把 `PARCOURS_CACHE_DIR` 指到临时目录。
- 同时最多 2 个渲染；同一 id 并发请求共用一次生成。生成不阻塞 `GET /api/library/catalog`。
- 期刊的主编（rédacteur en chef）在做封面时顺带从前几页和最后几页的文字层里找「Rédacteur / Rédactrice en chef」后面的人名，结果和封面放在同一缓存（`<id>.meta.json`）；找到后目录接口的作者行用它，找不到用「Cahiers du cinéma」（导入的非电影手册杂志：作者行留空）。

### `PATCH /api/library/catalog/:id`（JSON）

- `{ title?: string; author?: string }`，规则同现有导入书（1–200 字，作者 0–200 字，空白合并）。
- 导入的书：转给现有 `uploadedBooks` 的 PATCH（保持 `metadataEdited`）。
- 内置条目（含 Édito）：写 `learn/library-overrides.json`（`{ [id]: { title?, author? } }`，原子写入，0600）。learn 目录本来就在备份里。传空串的 author 表示恢复原值。
- 返回 `{ item: CatalogItem }`。

### 补全作者：`GET` / `POST /api/library/catalog/:id/authors`

- 只针对杂志的一期（内置或已整理的导入期）；只处理**本地规则（§2）之后仍没有作者**的文章。
- `GET` = 预览：`{ sends: { articles: number; calls: number; text: string } }`，text 说明会发给哪个服务和模型、每篇只发开头 5 行和结尾 5 行、共几次调用。没有要补的文章时 `articles: 0`。
- `POST`（必须 `Content-Type: application/json`，和整理一样防跨页触发）= NDJSON 流：`{ type: 'progress', done, calls }` … 最后 `{ type: 'result', filled: number, total: number }` 或 `{ type: 'error', message }`。客户端断开即取消，已完成批次的结果保留。
- 服务和模型：用整理所用的那一个（`generationServiceOf(settings)` 及其模型、推理强度），不自动切换，不提高强度；没有可用服务时 400 并说明。
- 发给模型的内容：每篇文章编号，下面是带全局行号的开头 5 行和结尾 5 行。模型只回 `{ articles: [{ article: n, line: m }] }`，`line: 0` 表示没有署名；**不回抄文本**。服务端检查行号属于这篇、该行像人名（沿用 `looksLikeName` / 署名规则），再从这一行里取出名字（去掉 par、Propos recueillis par 等前缀）。不通过的丢掉，不重试。
- 每批最多 25 篇；批次串行。
- 结果存 `learn/library-authors.json`（`{ [articleId]: { author, line, at } }`），进备份。目录、详情、电影手册目录读作者时都合并这份结果。
- 不碰 Édito；不碰导入的文学和课本。

## 2. 统一标题与作者

- **期刊标题**：内置用索引里的标题（「Cahiers du cinéma · Novembre 2026」），刊号放信息行（`N° 836`）。导入的期刊：
  1. 先看文字层（文字版的 `pages`、扫描版的 OCR 行）前 3 页和刊头页：同时出现「Cahiers du cinéma」字样时，读出刊号（`N° 822`、`n°822`）和月份年份（含 `Juillet-Août 2025` 这种双月）；
  2. 读不到时解析文件名（`Cahiers_du_Cinéma_2026_11_fr` → Novembre 2026；原文件名在 `record.source.fileName`）；
  3. 刊号和内置某一期相同 → 标题用内置那期的标题，并设 `duplicateOf`；
  4. 不是电影手册的杂志保留原标题。用户编辑过（`metadataEdited`）一律用编辑后的值。
- **文学标题**：原题；去掉下划线、扩展名、版本字样（`ePub r1.1`、`(Spanish Edition)` 之类）。
- **课本**：沿用现有名字（L'atelier A1、L'atelier A1 · Cahier、Édito B2 · 学生用书…）。
- **期刊作者**：主编（§1 封面元数据）；没有就「Cahiers du cinéma」。
- **文章作者**，按顺序：
  1. 索引或整理结果里已有的作者；
  2. 本地规则（新文件 `server/bylines.mjs`，纯函数，只用自编文本测）：开头几行的「par Prénom Nom」「Par PRÉNOM NOM」；结尾的大写或首字母大写署名行（含 `■` 之前的署名）；「Entretien avec X, réalisé par Y」「Propos recueillis par Y」取 Y；多个作者「X et Y」保留；
  3. `learn/library-authors.json`（补全作者的结果）；
  4. 都没有 → 空串，前端显示「署名不详」。
  - 服务端给每期算「有作者的文章数 / 总数」，详情接口的 `item.info` 里带上（如 `作者 38/45`），供实测统计。
- **文学作者**：导入的 EPUB 用 `dc:creator`（现有解析已取）；内置文学已有。
- **课本作者**：manifest 有 `authors`（字符串数组）就用；没有就用 manifest 的 `publisher`；再没有就用 `server/textbookCredits.mjs`（12-04 从 `content/textbook-credits.json` 搬来，Mac 打包才带得上；只放出版社，如 L'atelier / Édito → `Didier`，另给标题是文件名的几本课本一个显示标题），`authorSource: 'publisher'`。不读课本正文来猜作者。

## 3. 排序

- 杂志：出版月份新的在前（内置用索引顺序；导入的按读出的年月，读不出的放最后，按导入时间）。
- 文学：按作者姓氏（取作者行最后一个词，去重音比较），同作者按标题。
- 课本：按级别 A1 → B2，同级别课本在练习册前；Édito 放在同级别之后。

## 4. 导入时新增（`server/uploadedBooks.mjs`）

- EPUB：解析 nav.xhtml（EPUB 3）或 NCX（EPUB 2）的目录，按 spine 文件映射到正文段落序号（1 起，扣掉被去掉的前置段落），存 `record.toc = [{ title, from }]`；读不到就不写。
- EPUB 封面图、PDF 第 1 页：导入成功后写进封面缓存（失败不影响导入）。
- 已导入的书不回补（原文件没保留）；它们的 EPUB 目录为空、文字版 PDF 没有封面，显示文字封面和「这本书没有分章」。

## 5. 阅读路由迁出书库（前端）

| 原路由 | 新 |
| --- | --- |
| `/library/books/:id`（导入期刊目录、导入课本目录、导入文学跳转） | 书库详情页（§6），不再跳转阅读 |
| `/library/books/:id/pages/:page`（导入课本阅读） | `/library/textbooks/imported/:id/pages/:page`；旧路由重定向过去 |
| 导入课本的目录页 | `/library/textbooks/imported/:id`（把现在 `ImportedBook.tsx` 的 `TextbookContents` 搬过去，返回链接回课本） |
| `/library/magazines/:articleId` | 不变，侧栏选中「电影手册」，出错时的返回链接改回电影手册 |
| `/library/literature/:id?from=books` | 去掉 `from=books` 及其侧栏判断 |

- 课本书架上导入的课本链接到 `/library/textbooks/imported/:id`；`examples/anchors.ts` 生成的导入课本页链接改到新路由。
- **电影手册页**（`Reader.tsx` 的「本期目录」）：期数下拉加入**已整理**的导入期刊（新接口 `GET /api/library/cahiers/issues`，见下）；同一刊号内置优先，只出现一次。选中导入的一期时，文章链接到 `/library/magazines/:articleId`。
  - `/library/cahiers?issue=<id>`：打开电影手册页并直接展开这一期的目录。
  - `GET /api/library/cahiers/issues` → `{ issues: { id, title, number?, source: 'bundled' | 'imported', articles: { id, title, author, pages, readMinutes, section? }[] }[] }`，内置在前（索引顺序），导入的按 §3 插入。内置部分可读不到（没配置）时只返回导入的。
- **AI 页「做成杂志」完成后的「打开」**：改到 `/library/cahiers?issue=<book.id>`；做成书仍到 `/library/literature/:id`；「在书库查看」仍到 `/library/books`。

## 6. 书库页面（前端，`src/v3/pages/BookLibrary.tsx` 重写，详情页新文件）

- 顶部：分段 **杂志 / 文学 / 课本**（记住上次选的段，localStorage），右侧「导入…」：按当前段导入（杂志、课本只收 PDF；文学收 EPUB / TXT / PDF），沿用现有导入、识别、提示文案。页面标题不重复侧栏（沿用 `hideTitle`）。
- 列表行（参照 Apple 图书列表）：封面缩略图（约 40×54，圆角 3，细描边；先显示文字封面 `Cover`，图片 `onLoad` 后替换，`onError` 保留文字封面；`loading="lazy"`）· 标题（法语 `lang="fr"`）· 作者行 · 一行小字状态：
  - `new` → 新增；`reading` → 读了 x 篇 / 读了 x%；`processing` → 整理中；`unprocessed` → 没整理；`stale` → 需要重新整理；`failed` → 整理失败；`ocr` → 识别中 x/y；
  - `duplicateOf` → 再加「和内置第 822 期重复」。
- 行右端 ••• 菜单（沿用 `MoreActions` 或 AI 页的 `Menu` 组件）：
  - 导入的：AI 整理… / 重新整理…（现有两步：先看会发送什么，再发送）、编辑标题和作者…、（识别失败时）重新识别、删除…（进最近删除）；
  - 杂志（有文章、有缺作者）：补全作者…（同样两步：预览 → 确认 → 进度，可取消）；
  - 内置：编辑标题和作者…（以及杂志的补全作者）。
- 点行（标题或封面）→ `/library/books/:id` 详情页。行内**没有**进度条、继续读、阅读按钮。
- 最近删除：保留现有折叠区。
- 1440×900 下页面不滚动，列表区内部滚动；浅色莫兰迪、小字号、不嵌套卡片。

### 详情页 `/library/books/:id`

- 头部：封面、标题、作者、信息行（刊号、页数、文章数、级别分布如 `B1 12 · B2 30`、作者覆盖、整理状态）、同一个 ••• 菜单；返回「书库」链接回 `/library/books`（保持当前段）。
- 目录：杂志按节分组，每行「标题 / 作者 · p. x–y · n 分钟 · 级别」；文学是章名列表或「这本书没有分章」；课本是单元（标题 + 页码范围）。导入后还没整理：显示 `reason` 和 ••• 里的 AI 整理。
- **目录行不可点**（纯文本 `<li>`，不是链接或按钮），页面上没有「阅读」。

## 7. 验收（e2e + 演示）

1. 书库三段都列出内置和导入条目；每条有封面（或文字封面）、统一标题、作者行（缺失显示「署名不详」）。
2. 书库列表页和详情页里没有任何指向阅读路由的 `a[href]`（e2e 断言 `#/library/(cahiers|magazines|literature|textbooks)` 的链接数为 0）。
3. 导入的期刊在电影手册页的期数下拉里能选到并打开文章；与内置同刊号的只出现一次，书库里标「和内置第 N 期重复」。
4. 封面第一次请求生成、第二次命中缓存（单测断言渲染只调用一次）；备份文件里没有封面。
5. 补全作者：自编期刊 + 假模型的单测覆盖行号校验、取名、写入 `library-authors.json`、取消。
6. 演示模式（`pnpm dev:demo`，5195）用自编内容走一遍，1440×900 截图；之后由实测会话在试用版用真实内容统计作者覆盖（只报数字）。

# 重设计（claude/redesign-1206）对 e2e 的改名对照

界面按 Neon 样机重做后，旧的入口名、选择器、页内返回都变了。这份表给修 e2e 的人用：左边是旧写法，右边是现在的写法。单元测试已随代码更新，不在此表。

## 侧栏

| 旧 | 新 |
| --- | --- |
| 侧栏分组与子项（学习 / 工具 / 词汇库 / 例句库，`展开书架` 等展开按钮） | 一层六个入口：`今天` `书架` `盲听` `练习` `我的` `AI`，都是 `navigation[name=主导航]` 里的 `link`，没有展开按钮 |
| `link[name=工具]`、`link[name=专项]` | `link[name=练习]`（进入后看工具栏页签） |
| `link[name=词汇库]` / `link[name=词汇]`（侧栏） | `link[name=我的]` → 工具栏页签 `词汇`（地址仍是 `#/words`） |
| `link[name=例句库]` / `link[name=例句]`（侧栏） | `link[name=我的]` → 工具栏页签 `例句`（地址仍是 `#/examples`） |
| `link[name=查阅]` | 没有这个入口了。动词、时态在 `练习 › 考试与参考`（地址仍是 `#/verbs`、`#/tenses`） |
| `link[name=设置]`（跳到 `#/settings` 整页） | `button[name=设置]`，打开浮层 `dialog[name=设置]`；`⌘,` 同效；`#/settings` 仍可用，会打开浮层并回到原页面 |
| `.sidebar a.active` | 不变（`aria-current="page"` 也在） |

## 工具栏

| 旧 | 新 |
| --- | --- |
| 页面自己的页签 / 分段（`tablist`） | 入口的并列部分在工具栏：`navigation[name=本区页签]` 里的 `link`，当前项 `aria-current="page"` |
| 书架页签 `课本` `文学` `电影手册` + 右上 `书库` 按钮 | 页签 `课本` `文学` `电影手册` `书库`（`#/library/books`） |
| 练习页签 `语法` `听` `说` `写` `考试` `阶梯任务`（或更早的 `工具` 页） | `语法与错题`（`#/practice`）`流利度`（`#/practice/fluency`）`写与说`（`#/practice/output`）`阶梯任务`（`#/tasks`）`考试与参考`（`#/exams`） |
| 我的页签 `进步` `听` `说` `读` `写` `错题` `取舍`（更早：`流利度` `阅读` `语法` `任务` `标记` `修剪`） | 页签 `进步`（`#/me`）`词汇` `例句` `档案`（`#/me/archive`）；档案里用 `tablist[name=记录分类]` 选 `听` `说` `读` `写` `错题` `取舍` |
| `#/me?tab=错题` 等 | 仍可用，会转到 `#/me/archive?tab=错题` |
| 页内返回：`回到书库`、`返回课本`、`返回专项`、`回到今天`（页内链接） | 工具栏左端唯一的返回：`link[name=返回{来源}]`（如 `返回今天`、`返回课本`、`返回目录`、`返回文学`、`返回电影手册`、`返回书库`、`返回盲听`、`返回语法与错题`、`返回流利度`、`返回写与说`、`返回考试与参考`、`返回档案`），`⌘[` 同效 |

## 今天

| 旧 | 新 |
| --- | --- |
| `.rd-today`、`还想学`、小组件区（`自定义`、拖动排序） | 没有小组件。左边主线一局，右边本本猪节奏、复利回访、每日一句（见 `src/v3/pages/Today.tsx`） |
| 打开今天即请求 `/api/listening/next` | 只请求 `/api/listening/next?preview=1`（不写学习文件夹） |
| 四条线竖排路径 `tablist[name=四条线]`（`aria-orientation=vertical`）、`.v8-path` | 仍是 `tablist[name=四条线]`，改横排（`aria-orientation=horizontal`，`.v8-step-rail`）；`tab` 的类名 `.v8-stop` / `.v8-stop-name` / `.v8-stop-progress` 不变。四条线的内容并排在 `.v8-deck` 里，只有当前一条是 `tabpanel`，其余 `inert` + `aria-hidden`：按文字找元素要先取 `getByRole('tabpanel')` |
| 做完后标题 `今天这一局做完了`，四条线仍在 | 做完后卡片换成结算：`heading[name=/今天这一局落印了/]`、`link[name=读一篇电影手册]`、`link[name=听一期电台盲听]`、`link[name=看本月进步]`；四条线要点 `button[name=加练一组]`（没有加练时是 `看四条线`）才出现，`button[name=看今天的结算]` 回结算。预览参数 `?session=done` / `?session=open` 照旧 |
| （无） | 三天以上没学：卡片换成 `region[name=回到上次进度]`，`button[name=继续上一局]`、`link[name=先热身]`（去 `#/fluency?mode=conjugation`）、`button[name=看四条线]`。预览参数 `?away=1` |
| 没有任何学习记录的第一天：四条线卡片顶部标签 `{级别} 起点 · 第 1 天` | 卡片换成 `region[name=第一天]`：`heading[name=从 {级别} 第一单元开始]`、`list[name=第一局的步骤]`（输入 / 语言聚焦 / 输出三步，各带本局真实数量）、`button[name=开始]`（唯一主按钮，进本局第一条线）、`button[name=看四条线]`、`link[name=调整起点]`。四条线（`tablist[name=四条线]`）要先点「看四条线」。有了任何一条学习记录就不再出现。预览参数 `?first=1`。结算、回到上次进度、第一天三张卡的类名是 `.v8-today-state`（不再用 `.v8-settle`，那是练习小结的横幅） |
| `navigation[name=今天还能做]` 四到五行：电台、读书、电影手册、（导入杂志）、阶梯任务 | 同名 `navigation`，三项：`读书 · 文学`（读过后是 `继续阅读 · 文学`）、`今天的一篇 · 电影手册`（书库有当天的导入杂志文章时换成 `今天的一篇 · {杂志名}`）、`今日电台 · 盲听`。阶梯任务不在今天页，在 练习 › 阶梯任务 |
| `region[name=/本本猪/]`（`.v8-today-pig`） | 同名 `region`（`.v8-rhythm`）：连续天数、听说读写四点、近 14 天、`link[name=月历 ›]` 去 `#/me` |
| 每日一句独立一区 | 在 `region[name=今日复利]` 底部；复利里的词是 `button`（类名 `.v8-token`），点开 `dialog[name={词} 的释义]` |

## 书架与书库

| 旧 | 新 |
| --- | --- |
| `.lib-item`、`#/library/books/:id` 整页 | 书库是书架的页签，一页内选中一行；`#/library/books/:id` 只表示选中哪本 |
| 书库分类 `radiogroup[name=书库分类]` 在工具栏 | 同名 `radiogroup` 在页内列表上方；工具栏右端只有 `button[name=导入…]` |
| 书架三个页签：封面是 `link`，点了就打开；`region[name=其余课本]` / `其余文学` / `各期` | 封面是 `button`（`aria-pressed` 表示选中），在 `list[name=全部课本]` / `全部文学` / `全部电影手册` 里；选中后右栏 `complementary[name={书名} 里面]` 显示里面的内容，打开用右栏或顶部条里的 `link`（双击封面也打开）。顶部条仍是 `region[name=正在读]`，里面 `link[name=/^(继续读|打开) {书名}/]` |
| 课本的单元行 `list[name=单元]` 里是 `link`（整行） | `list[name=单元]` 里每个单元一张卡：标题 `link` 去单元第一页，`list[name=各步]` 里每步一个 `link`（未开放的是纯文字），文字是 输入 / 聚焦 / 词汇 / 输出 / 流利 / 测验 |
| 文学「读到这里」摘录在顶部条里 | 在右栏（`aria-label=读到这里`）；导入的书右栏是 `list[name=章节]`；右栏底部 `link` 文字是 `进入阅读` 或 `继续读` |
| 电影手册：左边本期文章 `list[name=本期文章]`，右边各期 `button` | 左边各期封面 `button`，右栏 `list[name=本期文章]` 和 `link[name=从第一篇读]` |
| 工具栏 `link[name=书库]` | 没有了，书库是第四个页签；工具栏右端是 `searchbox[name=筛选书名或作者]` |

## 转场

所有页面切换（左栏入口、页签、层级）都是左右推移，不再有上下推移。断言转场方向或等待动画的用例按 280 毫秒横向推移改。

## 阅读页（文学 / 电影手册 / 导入杂志 / 课本翻页 / 导入教材）

| 旧 | 新 |
| --- | --- |
| 页头右侧 `.page5-head-right` 里的按钮（出题练习、本期目录、更多、上一页/下一页、放大、章节选择、从头读） | 这些按钮在窗口工具栏 `header.topbar .v8-toolbar-actions` 里；按角色和名称查找不变（`getByRole('button', { name: '出题练习' })`）。页头只剩标题和说明行 |
| 页头 `.rd-focus-enter`「专注」在 `.page5-head-right` | 「专注」在工具栏；专注时工具栏整体隐藏，只剩 `.rd-focus-exit`「退出专注」 |
| （无） | 工具栏「速查」按钮 `.v8-quick` → `dialog[aria-label="动词与时态速查"]`（`radiogroup` 速查内容：动词变位 / 时态速查） |
| 段落正文是纯文本（加例句标记 `.example3-mark`） | 词汇库已有的词包在 `span.v8-kept[role=button][data-word=<词 id>]` 里；点开是 `dialog[aria-label="<词> 的释义"]`：右上角 `button[name=关闭]`；底部是「已在词库」（文字 `.v8-word-kept`）或 `button[name=加入词库]`（加完变 `status`「已加入词库」）、「AI 语境翻译」、动词的 `button.v8-word-flip`「看变位」（`aria-pressed`，在浮层内换成 `dl[aria-label="<动词> 现在时变位"]`，再点「看释义」换回，不开速查）。没有释义时写「本机暂无释义，点下方「AI 语境翻译」结合当前段获取」（不放 AI 的页面只写「本机暂无释义」）。识别文字（祖先带 `data-accuracy="ocr"` 或 `ocr-verified`）的浮层多一行 `form.v8-word-fix`：`textbox[name=修正识别文字]` + `button[name=修正原文]`，只存本机。段落 `textContent` 不变 |
| 段落右键菜单：朗读本段 / 讲解本段 | 多一项「动词与时态速查」；选中 1–3 个词右键也有 |
| 边注 `ul.rd-note > li`（每段一组，绝对定位） | 类名不变，一段一张卡片；课本翻页的边注卡片从右上移到左上 |

## 盲听

| 旧 | 新 |
| --- | --- |
| 目录在 练习 › 工具 的页签里；`navigation[name=节目与单元]` 一列里同时有 RFI 节目和课本单元 | 目录是左栏「盲听」（`#/listening`）。工具栏 `radiogroup[name=盲听来源]`：`课本音轨` / `RFI 电台` / `Édito 听写`（也可用 `?tab=rfi`、`?tab=edito`、`?group=rfi`、`?edito=<kind>` 直接打开）；左列 `navigation[name=单元]` / `RFI 节目` / `Édito B2`，行是 `button[aria-pressed]` |
| 音轨行是 `link`，点了直接开始；成绩写在同一行文字里（`大意 + 听写 · 上次 4/5`） | 音轨行是 `button.v8-track[data-track][aria-pressed]`（在 `region[name=单元音轨]` 的 `list[name=音轨列表]` 里），点了只是选中，双击才打开；成绩是行尾标签 `上次 4 / 5` 或 `没练过` |
| 开始入口在各区里：`link[name=开始每日盲听]` → `#/listening?mode=practice` | 开始入口都在右栏 `complementary[name=就绪]`：课本 `link[name=开始盲听]`（`…&questions=new`，或重做时 `#/listening?repeat=<key>&questions=redo`）、`link[name=先只听]`（`…&listen=1`）、`radio[name=重做上次的题]` / `出一组新题`；RFI `link[name=开始每日盲听]` → `#/listening?mode=practice&questions=auto`、`link[name=开始Journal en français facile]`；Édito `link[name=开始听写]` |
| 从目录进入总是先到「选择题组」页，点 `button[name=出一组新题]` | 带 `questions=new` 直接出题；`questions=auto` 只在已有上一组题时才出现「选择题组」页；不带参数（今天主线、旧链接）照旧先选 |
| 结果页 `button[name=完成]` 回 `#/practice`；每日盲听已交卷结果页 `link[name=完成]` → `#/practice` | 从今天来：`button[name=完成，回到今天]`；其余：`button[name=完成，回盲听目录]`，课本回 `#/listening`，RFI 回 `#/listening?tab=rfi`；已交卷结果页 `link[name=完成]` → `#/listening?tab=rfi` |
| （无） | 做题中工具栏有 `list[name=盲听步骤]`：第 1 遍 / 复述 / 答题 / 重听 / 原文复盘（当前一步 `aria-current=step`） |
| （无） | 音轨右键菜单：`先只听（不答题）` / `重出一组新题` / `查看上次原文复盘`；RFI 听过的一期：`重做这组题` / `重出一组新题` / `查看原文复盘`（没有对应数据的项不出现） |
| 做题页返回按钮文字「练习」/「工具」 | 「盲听」；目录页本身没有返回按钮 |

## 我的（进步 / 词汇 / 例句 / 档案）

| 旧 | 新 |
| --- | --- |
| 进步页左栏 `complementary[name=打卡和收藏]`：本本猪、月历（不可点）、听说读写四条、`navigation[name=收藏]` | 没有左栏。左列 `region[name=/^打卡月历/]`：`group[name={M} 月打卡月历]` 里每天一个 `button[name={M} 月 {D} 日]`（没有记录的是 `{M} 月 {D} 日，没有记录`，`aria-pressed` 表示选中；未来日期是 `span[aria-disabled=true]`），`button[name=上个月]` / `下个月`；选中那天的记录在 `region[name={M} 月 {D} 日的记录]`（每类一行 `listitem`，没有的类不出现；整天没有时文字 `{M} 月 {D} 日没有学习记录`）。词汇、例句数量在工具栏右端（`本月 N 天 · N 词 · N 例句`） |
| `region[name=对比]` 里表格行名 `查词` / `语法正确率` / `变位正确率` / `听力正确率` / `每百词纠正` | 行名 `阅读查词密度` / `语法首次正确率` / `变位速答正确率` / `盲听正确率` / `口语「基本对」` / `写作每百词纠正`；`heading[name=一个月前 → 现在]` 不变 |
| 写作、口语上下两块同时显示，各有 `button[name=展开全文]` | `region[name=前后产出对照]` 里 `radiogroup[name=对照内容]`（写作 / 口语）一次看一种；`figure[name=一个月前]` / `第一周` / `现在` 不变；没有「展开全文」；写作底部 `link[name=看批改 ›]` |
| 档案的分类 `tablist[name=记录分类]` 在工具栏：听 说 读 写 错题 取舍 | 同名 `tablist` 在页内，第一项多了 `全部`（默认，`list[name=按天的记录]`）；右端 `link[name=重做错题]`（有错题且不在错题页签时） |
| 词汇页顶部一行：搜索、筛选、排序、`radiogroup[name=词汇筛选]`（全部 / 星标）、`N 个词条`、`button[name=导入词汇]` | 搜索、`button[name=只看星标]`（`aria-pressed`）、筛选、排序在列表上方；`N 个词条`、`button[name=导入词汇]`、`button[name=速查]` 在工具栏。详情里 `link[name=打开动词库]` 改名 `变位表`（在标题行右端）。右键菜单多了 `加星标` / `取消星标`、`查动词变位` |
| 例句页顶部一行：`radiogroup[name=例句筛选]`（全部 / 收藏）、`combobox[name=出处类型]`、统计、`button[name=/例句回想/]` | `combobox[name=出处类型]`、`button[name=只看收藏]`（`aria-pressed`）、`button[name=/例句回想/]` 在列表上方；统计和 `button[name=回到例句库]` 在工具栏 |

## 设置浮层

| 旧 | 新 |
| --- | --- |
| 分组 `region[name=外观]` / `语音` / `AI 服务` / `学习记录` / `资料来源` / `关于` | `region[name=外观与动效]` / `语音与朗读` / `AI 服务` / `学习记录与备份` / `资料来源与关于`（版本行名 `Parcours 版本`） |
| 行名 `皮肤`（普通 / 蜡笔）、`动效`、`划词翻译、段落讲解`、`出题、重新讲解`；`button[name=再看一遍引导]` | 行名 `界面风格`（雾纸 / 蜡笔，`radiogroup[name=皮肤]` 不变）、`动效模式`（`radiogroup[name=动效]` 不变）、`划词翻译与段落讲解`、`出题、批改与重新讲解`；`button[name=再看一遍]` |
| `radiogroup[name=出题服务]`：DeepSeek / Claude / Codex；`combobox[name=推理强度]`（Codex 推理强度） | 只有 DeepSeek / Claude。没有 Codex 推理强度行，页面不再请求 `/api/ai/codex/status`。以前选了 Codex 的档案：两个选项都不选中，行下 `alert` 文字 `以前选的 Codex 不再提供，请重选一个服务。`，不自动保存；`combobox[name=Claude 推理强度]` 只在选了 Claude 时出现 |

## 练习（语法与错题 / 流利度 / 写与说 / 阶梯任务 / 考试与参考）

| 旧 | 新 |
| --- | --- |
| 语法页三列，每个等级一个 `region[name={等级} 语法点]` 同时显示；`link[name=重做答错的 N 题]` 在工具栏 | 一次看一个等级：页内 `radiogroup[name=等级]`（默认主线当前等级，`?point=` 时是该语法点的等级），下面一个 `region[name={等级} 语法点]`；语法点行的可访问名多了行尾标签（`到期 N ›` / `稳固 ›` / `继续 ›` / `开始 ›`）；`link[name=重做答错的 N 题]` 在页内右上 |
| （无） | 右栏 `complementary[name=待重做错题]`：最近答错的题（上次答案 → 正确答案），底部 `Unité N 单元测验 · {状态}` 和可测时的 `link[name=进入测验]`（`#/session?source=quiz&book=…&unit=…&from=practice`，测完回练习） |
| 流利度页右栏 `region[name=待重做的变位]`，`link[name=专门练这些]` 是按钮样式 | `complementary[name=最近答错的变位]`，`link[name=专门练这些 ›]`；练习行名：`变位速答` / `语块回想` / `跟读` / `重复朗读` / `4 / 3 / 2 限时复述`（行尾标签 `开始 ›` 或 `到期 N ›`） |
| 写与说页右栏 `region[name=写过的习作]`（习作列表） | 右栏 `complementary[name=作文题目与答辩材料]`：下一份答辩材料 + 全部作文题（`link[name=写：{题目}]` → `#/writing?mode=exam&sujet=<id>`）；写过的习作改从 `link[name=写过的习作 ›]` 去 档案 › 写 |
| 每页工具栏右端按钮 `速查` | 练习五个页签和动词表、时态表上是 `button[name=动词与时态速查]`（阅读页仍是 `速查`） |
| 阶梯任务顶部：等级下拉、`link[name=返回练习]`、`link[name=任务记录]` | 等级下拉和进度文字在左，右端只有 `link[name=历史记录 ›]`（→ 档案 › 写）；没有「返回练习」（它本来就是练习的页签） |
| 考试样题顶部一行：`radiogroup[name=等级]`、`radiogroup[name=分类]`、对象下拉、`link[name={id} 模拟考]` | 顶部左端 `radiogroup[name=考试与参考]`（考试样题 / 动词表 / 时态表，分别是 `#/exams`、`#/verbs`、`#/tenses`），右端对象下拉；等级和分类两个 `radiogroup` 在样题列表上方；模拟考按钮在样题详情标题右侧，可访问名不变（`{id} 模拟考` / `{id} 继续模拟考`），文字是「开始模拟考」/「继续模拟考」 |
| 动词页、时态页是「考试与参考」下一层，工具栏有返回按钮 `考试与参考` | 和考试样题并列，没有返回按钮，用 `radiogroup[name=考试与参考]` 切换；动词搜索框（`searchbox[name=搜索动词]`）和时态的 `radiogroup[name=等级]` 在索引列上方 |
| 词汇页的 `link[name=变位表]` → `#/verbs/<动词>` | → `#/verbs/<动词>?from=words`：侧栏停在「我的」，工具栏返回按钮是 `词汇`，页内不出现「考试与参考」切换 |

## 过程页（一局练习 / 变位速答 / 语块回想 / 跟读 / 重复朗读 / 复述 / 写作 / 口语答辩 / 考试分项）

| 旧 | 新 |
| --- | --- |
| 一局练习：题目上方 `p.note3`「到期复习 · A1 · 换了题型（上次是选择题）」、`p.point`「再做一次 · A1」 | 题目上方一行 `p.v8-kicker`：题型标签（`习作改错` / `到期复习` / `再做一次` / `查过的词` / `选择题` / `填空题` / `写出完整形式` / `单元测验`）+ 语法点 · 等级 · 换题型说明 |
| 一局练习：判定 `.feedback3`（对了 / 不对、正确答案、讲解、「这题有问题」表单）在右栏 | 在题目卡内、答案下方；右栏 `complementary[name=本组]` 只有进度条（`ol.v8-dots`，`aria-label=第 n 题，共 N 题`）、「这一组练什么」和答过的题 |
| 一局练习小结按钮 `回到工具` | `回到练习`；单元测验从练习进入（`&from=practice`）时小结按钮是 `回到练习`，否则 `回到今天` |
| 一局练习、变位速答、写作页工具栏无速查 | 工具栏右端 `button[name=动词与时态速查]` |
| 变位速答：页内标题行右端 `button[name=结束]` | `结束` 在题目卡底栏左端；右栏 `complementary[name=本轮]`（反应计时、10 格进度、本轮动词） |
| 变位无效时 `link[name=打开动词库]` | `link[name=打开动词表]`（仍是 `#/verbs`） |
| 语块回想：标题行右端 `.page5-info`「1 / 3 个 · 到期 1 · 新 2 · 限时 4.3 秒」，表单内 `timer[name=本张用时]` | 右栏 `region[name=提示与反馈]` 内：`回忆节奏` + `限时 X 秒` 标签、`timer[name=本张用时]`、`.v8-rail-note`「第 1 / 3 个 · 到期 1 · 新 2」；出处是 `[aria-label=语块出处]` 的 span（在 `p.v8-kicker` 里） |
| 跟读 / 重复朗读：标题行右端 `.page5-info`（等级 · 篇名 · n / N） | 这些在卡内第一行 `p.v8-kicker`；工具栏中间显示 `跟读 · n / N 句`、`重复朗读 · 第 n / 3 遍` |
| 流利度各练习结束后 `link[name=回到练习]` → `#/practice` | → `#/practice/fluency`；4/3/2 复述保存后也回 `#/practice/fluency` |
| 写作：标题行「仿写一段 / 写一篇作文」+ 右端「A1 · 短文」；字数说明和暂存说明在文本框下方 | 写作时标题只留给读屏（`heading[name=仿写一段]` 仍在）；等级 · 文体 · 词数是右栏标题里的标签；`#writing-count`「n / N 词 · 写到 M 词可以交给 AI 批改」在底栏左端；暂存说明「已暂存在本窗口，关闭 App 后不保留」在文本框上方右端 |
| 写作保存后回 `#/practice`；`button[name=请 Codex 再批改一遍]`、「约 40 秒」 | 回 `#/practice/output`；再批改按钮只按 DeepSeek / Claude 命名；档案里存的是 Codex 时不出现再批改按钮，显示「以前选的 Codex 不再提供…」 |
| 口语答辩：页内标题「读材料，准备陈述」等可见；保存后回 `#/practice` | 标题只留给读屏（`heading` 名称不变）；工具栏里 `list[name=答辩步骤]` 四步（准备陈述 / 录音与转写 / 考官追问 / 小结，当前步 `aria-current=step`）；保存后回 `#/practice/output` |
| 考试分项、模拟考、写作 / 口语分项 | 结构和可访问名称不变，只换了样式（`exams8.css`） |

## AI

| 旧 | 新 |
| --- | --- |
| 页内顶栏左端 `button[name=对话]` 菜单：`menuitem[name=新对话]`、最近对话 `menuitemradio[name={标题}]`、`menuitem[name=删除当前对话…]` | 左栏 `navigation[name=对话]`：`button[name=新建对话]`、近期对话每条一个 `button`（名称含标题、日期、消息数，当前对话 `aria-current`）、打开某个对话后底部 `button[name=删除当前对话…]`；确认仍是 `alertdialog[name=删除对话]`，在左栏底部 |
| 模型选择 `button[name=DeepSeek › deepseek-v4-pro]` 在页内顶栏右端 | 同名按钮在窗口工具栏左端，旁边一句「只发送本页输入，不携带学习记录」；工具栏右端新增 `button[name=整理新杂志 / 书…]`（和输入框旁的 `+` 一样打开文件选择） |
| 模型菜单底部「Codex 不可用：…」；已存 Codex 的档案继续显示 Codex | 菜单里不出现 Codex；已存 Codex 的档案：按钮显示 `选择模型`，输入框上方一句「以前选的 Codex 不再提供，请在工具栏里重选一个模型。」，输入框和发送不可用，不自动改用别的服务 |
| 空对话提示「只发送你在这里打的字，学习记录不会带上。」 | 「问一个法语问题，或把 PDF / EPUB 整理成书库里的杂志或书。」（隐私说明移到工具栏） |
| 发送 / 停止是圆形图标按钮（`aria-label`） | 文字按钮 `button[name=发送]` / `button[name=停止]` |

## 起点、主线学完、数据安全提示（12-07，合入 #10 和 #6 之后）

| 旧（main） | 新 |
| --- | --- |
| 设置 › `region[name=学习记录]` 里的 `radiogroup[name=主线起点]` | 设置浮层 `region[name=起点与目标]` 里的 `radiogroup[name=主线起点]`（A1 / A2 / B1 / B2，行为不变）；备份和恢复所在分区名是 `学习记录与备份` |
| 设置（演示模式）`slider[name=玻璃色调]` | 已去掉（只有演示预览读它，不是应用设置） |
| 今天，主线学完：一句「主线已学完。」+ `link[name=阶梯任务]`、`link[name=考试]`、`link[name=书架]` | `region[name=主线已学完]`：三行（精读一篇 `link[name=开始读]`、电台盲听 `link[name=去盲听]`、在读的书 `link[name=接着读]` 或 `打开`），底部 `link[name=阶梯任务]`（`#/tasks`）、`link[name=考试样题]`（`#/exams`）、`link[name=去书架]`（`#/library`）；这时页面上没有 `navigation[name=今天还能做]`。预览地址 `?mainline=done` |
| 今天，第一天：卡片右上是单元测验状态 | 第一天（没有任何学习记录）右上是 `link[name=调整起点]`（`#/settings`，打开设置浮层）；起点高于 A1 时卡片里多一行「起点以下的 N 个单元在课本目录里标为「已跳过」…」 |
| 今天，四条线的详情：音轨行、语块行 | 多一行课本页：`link[name=第 N 页]` / `第 N 页，看过`（`#/library/textbooks/<book>/<key>`），输入线行尾「看过 n / N」 |
| 课本单书目录页里起点以下单元的 `已跳过` | 书架 › 课本右栏的单元卡片标签 `已跳过`；整本都在起点以下的书，封面下的说明以「起点以下 · 已跳过」开头。单书目录页（`#/library/textbooks/<id>`）仍有 `已跳过` |
| 页面顶部 `status`（待保存记录，`button[name=现在重试]`、`button[name=放弃被拒收的记录]`） | 位置和名称不变，改成一条浅红底提示条；设置浮层打开时浮层顶部也有同一条 |
| 设置「保存位置」行的说明里写损坏文件 | 同一句话，在该行下面单独一行（`status`），红字 |
| 引导页就绪检查：已存 Codex 的档案显示 `region[name=Codex]` 和 Codex 登录状态 | 显示 `region[name=出题服务]`，状态「以前选的 Codex 不再提供，请重选一个服务。」，不再请求 `/api/ai/codex/status`；其它卡片的「可在设置里改用…」不再列 Codex |

## 实看意见后的改动（12-07）

| 旧 | 新 |
| --- | --- |
| 阶梯任务作答页：稿子下面依次是 `#task-length`「40–60 词 · 最多 6000 字符」、`N 词 · N 句 · 长度(还不)符合要求`、每条语块「…：已找到 / 还没有找到」、重合说明、「检查只作提醒…」；按钮下面一句「点击批改后会发送…」 | 稿子下面一行 `p.tasks10-check-line`：「40–60 词 · 现在 N 词 · N 句」+ 只在不满足时出现的标签（`长度还不符合要求`、`还没用上：语块甲、语块乙`、`N 处连续 8 词与材料重合`），都满足时一个标签 `检查没有发现问题`；稿子为空时只有要求。原来的逐条内容在 `details > summary[检查详情]` 里（文字不变，「长度符合要求」那句末尾多了「· 最多 6000 字符」），要先点开才可见。「点击批改后会发送…」在按钮行右端的 `details > summary[会发送什么]` 里。`#task-length` 没有了，文本框 `aria-describedby=task-checks` |
| 阶梯任务：`button[name=请 Codex 再批改一遍]`（档案里存的是 Codex 时） | 不出现再批改按钮；「会发送什么」里多一句「以前选的 Codex 不再提供…」 |
| 右键菜单底色半透明（演示模式里尤其明显） | 近乎不透明的浅色底；演示模式不再给菜单套演示玻璃层（`data-ui-glass` 不会出现在 `.menu1-surface` 上） |
| 换页签只有点按和触控板双指横扫 | 另可在页面上按住横向拖动（锁轴 10px 且横向大于纵向 1.25 倍；拖过宽度 20% 或快于 0.45 px/ms 松手换页签，否则弹回）；双指横扫的阈值也改成 20%。只在有页签的一级页面生效，拖动起点在输入框、滑杆、今天页四条线卡片内时不触发 |
| 我的 › 进步：当天记录卡、前后对照卡撑满剩余高度 | 高度随内容；窗口矮时卡内滚动 |

## 补看后的改动（12-07 第二批）

- 考试分项页，开始答题之前：答题卡不再是空面板，列出每个练习的题数和分值（`ul.exam6-outline > li`，例如「练习 1」「4 题 · 15 分」）。面板仍是 `region[name=答题卡]`，「开始答题」按钮和开始后的答题卡结构没有变。
- 练习三个页签的左侧列表面板（`section.v8-hub`）和右侧面板（`.v8-practice-side`）高度随内容走，超出窗口时在面板内滚动。选择器、文案、路由都没变。
- 练习过程页（单元测验、变位、语块、跟读、复述、口语）的题目卡片高度随内容走（下限 340px），写作编辑页除外。选择器没变。
- 口语结构检查（`.speaking3-structure`）只改了样式。追问一步里考官问题和录音区的 React key 分开了（原来同为题号，控制台有重复 key 警告），行为不变。

## 小项与留到下一轮的事（12-07 第三批）

- 单元测验进不去时的状态页（保存失败、题库没准备好、不适用、题目不可用）：页面内的离开链接不再写死「回到今天」，去向和测验本身一致——带 `from=practice` 时是「回到练习」→ `/practice`，否则「回到今天」→ `/`。容器加了 `.rd-drill-status`，出错时「重试」和离开链接在同一行（`p.row3`）。
- 考试作文 · 选题：列表改成和练习列表一样的白色面板；`PagedList` 的 `rowHeight` 由 88 改为 72，所以每页行数会多一行左右（1280×800 下 8 行，1024×720 下 7 行，总页数随之变化）。行内文案、「写这题」链接和 `list[name=作文题目]` 没变。
- 今天 › 今日复利的「已改对」一行：能在随 App 发布的题库里查到的题，会在句子后面带语法点名称，例如「2 道旧错题今天一次改对 · 复合过去时：助动词与配合」；超过两个语法点时写成「A、B 等 N 个语法点」。题库查不到的题（单元练习、习作改错句）只计数不列名。
- 留到下一轮、这一轮没有做也没有放假入口的：
  - 虚线词第 3 级（按查词事件判断）和读取查词事件的接口；现在虚线词只有第 1、2 级。
  - 虚线词第 4 级。
  - 词条跳回原文出处、例句行内修改。
  - 今天页的预计分钟数、变位反应时间的跨天平均：记录里没有可用的数据，页面上不显示。

## 外壳 token、色板和补漏（12-07 第四批；`tests/e2e/` 从这一批起随界面一起改）

外壳（`src/v3/ui/v8.css` 的 `:root`）：

| 项 | 值 | 说明 |
| --- | --- | --- |
| 侧栏宽 `--sidebar-w` | 196px；视口宽 ≤ 1120px 时 172px | 旧值 232 / 200 |
| 侧栏收起 `--sidebar-collapsed-w` | 56px | 只留图标 |
| 窗口间隙 `--gap-window` | 6px | 主区上、右、下各 6px，左边贴侧栏：`侧栏宽 + 主区宽 + 6 = 视口宽` |
| 主区圆角 `--r-workspace` | 16px | |
| 工具栏高 `--topbar-h` | 46px | |
| 侧栏开关 `.sidebar-toggle` | 28 × 28px，圆角 8px | 展开时在侧栏右上（`left: 侧栏宽 − 42px`）；收起时移到工具栏左端（`left: max(64px, 红绿灯右缘 + 8px)`）。同一个按钮，移动不重挂载 |
| 侧栏宽度和开关移动的时间 | 240ms，`cubic-bezier(0.32, 0.72, 0, 1)` | `--shell-duration` / `--shell-ease`（`buttonMotion.css`）与 `--dur-slide` / `--ease-shell`（`v8.css`）现在是同一组值；之前宽度实际是 0.3s ease-in-out，和开关对不上。`v4-shell.spec.ts` 的断言改成 `{ duration: '0.24s', easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }` |
| 主区底色 | `--paper` #faf9f7 | `.workspace`、`.main3` |
| 页面底层 | 没有原生毛玻璃时：`--mist-base` 加三处径向渐变（html 和 body）；`html[data-native-vibrancy='on']` 时 html、body 透明，由窗口材质透出（`shell.css`） | 之前 v8 用 `!important` 一律涂底，把 App 里的窗口材质盖住了 |

色板（前景色加深到 4.5:1 以上，底色没有变深）：

| token | 旧 | 新 | 最浅的对比（在哪个底上） |
| --- | --- | --- | --- |
| `--faint` | #938f88 | #6e6b65 | 4.7（`--surface` #f3f1ec） |
| `--oat` | #8a775e | #766650 | 4.7（`--oat-soft` #f2ece2） |
| `--sage` | #5a7264 | #566c5f | 4.7（今天页缩略块 #e8ebe9） |
| `--mauve` | #71687d | #6c6377 | 4.75（今天页缩略块 #ebeaed） |
| `--rose` | #9a635e | #8c5a56 | 4.76（`--rose-soft` #f4e9e7） |

`--muted` #66635e、`--slate` #4e5f6e、`--ink-2` 本来就够，没有动。标签、药丸、`<mark>`、错题反馈、今天页缩略块都用这些 token，没有逐处改。

地址和页面：

- `/#/library` 没有自己的页面，转到上次停留的页签，首次是 `/#/library/textbooks`。旧的书架总览页（三列卡片 `.rd-shelf-three`、`a.rd-shelf-card`）已经没有了。
- 电影手册页签（`/#/library/cahiers`）是各期的书架；当天的文章从今天页「今天的一篇 · 电影手册」进，或直接开文章地址 `/#/library/cahiers/<articleId>`。带 `?issue=` 的旧地址仍然打开那一期的阅读页。
- 动词页搜索框：`searchbox[name=搜索动词]`，placeholder「搜索法语动词」。词汇页是 `searchbox[name=搜索词汇]`。书架筛选是 `searchbox[name=筛选书名或作者]`，placeholder 同名。
- 例句页列表行（`ul[name=例句列表] > li > button.rd-row`）：行里是例句原文加一行小字出处（`sourceLabel`），所以按钮的可访问名是「例句原文 + 出处」，不再只是原文；按名字找行时用包含匹配或 `lang=fr` 的那一段。

今天页读不到主线时（`/api/learn/mainline/catalogue` 失败，或单元练习读取失败）：

- 学习记录读得到：整页照常，主线位置换成 `region[name=核心一局]`（`.v8-today-stalled`），里面是 `alert`（原因 +「重试」）；页面顶部不再另放报错条。`region[name=今日复利]`（含 `region[name=今日例句]`）、`complementary[name=节奏与复利]`、`navigation[name=今天还能做]` 都在。主线还在读的时候，这张卡片里是 `status`「正在读取学习记录…」。
- 学习记录本身读不到：和以前一样，只有顶部的 `alert` 或 `status`。

今天页四条线卡片的高度：

- `.v8-deck` 的高度跟当前这一条（`tabpanel`）的内容走，换一条线时卡片随横推一起变高或变矮；高度写在 `.v8-deck` 的行内 `style.height` 上，由 `PushDeck` 量出来。窗口矮到放不下时，卡片只占列里剩下的高度，这一条自己的列表在卡片里滚动。要量卡片高度的断言先等横推结束（`waitForAnimationsSettled`）。

## 第二审核修复（2026-12-07）

| 旧 | 新 |
| --- | --- |
| 横滑未松手时 `.v8-peek` 里挂着目标页的真实组件（会发请求） | `.v8-peek` 是离开那一页时留下的静态拷贝（`aria-hidden`、`inert`），没去过的页是空白页；松手确认后才挂真实页面（`tests/e2e/redesign-review.spec.ts`） |
| 页内 `link[href="/settings"]`（`检查语音设置`、`设置 › AI 服务`、`去整理`、`去设置里整理`、`调整起点`、`到设置安装转写模型`）切路由到 `#/settings` 再跳回 | 同名 `link`，`href="#/settings"`；单击原地打开 `dialog[name=设置]`，地址不变，页面不重建。写作页 / 阶梯任务写作的「以前选的 Codex 不再提供」提示里的「设置 › AI 服务」也是这种链接 |
| 今日复利「到期复习」读 `model.due`（当天主线局的语言聚焦题数）和只在复述任务上的 `dueChunks`；语言聚焦做完后「去改」「去复习」消失 | 读 `plan.dueReviews`（全量到期语法题 + 当前范围到期语块）；行内按钮总在：`去改`、`去复习`（语法和语块都有时是 `复习语法` + `复习语块`）。语言聚焦未做完时指向它，做完后语法 / 改错指向 `#/session?mode=today`，语块指向 `#/fluency?mode=chunks&due=1`。复利里的词，浮层状态写「{明天 / 后天 / M 月 D 日}进复习」 |
| 虚线词 `.v8-kept` 只在文学、电影手册、导入杂志的段落里 | 另有：内置课本文字层（`.textbook3-line` 里）、导入课本页（`#/library/textbooks/imported/:id/pages/:page`）、盲听完成后的原文复盘（`[data-transcript-reading]`）、Édito 听写的原文（只有本机释义和朗读，浮层里没有 `AI 语境翻译`）。复习队列里的词（`records.wordReviews`）先匹配；词库里不存在的复习词也会加虚线。浮层的「看变位」不再依赖页面有没有动词速查（`QuickLookup`），是动词就有 |
| 从今天进流利度 / 语块 / 复述 / 热身 / 到期语块 / 课本页 / 文学阅读，侧栏落到 `练习` 或 `书架`，返回胶囊是 `返回流利度` / `返回目录` / `返回文学` | 这些入口的地址带 `from=today`（主线文学仍是 `source=today`）：`#/fluency?mode=chunks&due=1&from=today`、`#/fluency?mode=conjugation&from=today`、`#/retell?…&from=today`、`#/library/textbooks/:book/:page?…&from=today`、`#/library/literature/:id?paragraph=N&from=today`；侧栏 `今天` 为 `aria-current`，返回胶囊 `返回今天`。流利度 / 语块做完的主按钮同为「回到今天」 |
| 书架 › 课本 的单元步骤（语言聚焦、输出、流利度、测验）侧栏落到 `今天`，返回胶囊 `返回今天`；测验小结「回到今天」 | 步骤链接带 `from=shelf&back=/library/textbooks/:book`；侧栏 `书架`，返回胶囊 `返回目录`（回该课本目录），测验 / 语言聚焦小结按钮「回到目录」。练习 › 语法与错题底部的「进入测验」仍是 `from=practice` |
| 复述页选择阶段的「返回」→ `#/practice` | 页内没有「返回」了，只用工具栏胶囊：自由练 `返回流利度` → `#/practice/fluency`；主线复述 `返回今天` → `#/` |
| 档案里存着 `generationService: 'codex'` 时，`请 Codex 再估一次 / 给建议`、材料练习 `开始出题` / `换一组`、`出写作题和口语题`、段落讲解标记后重新讲解、盲听出题、书库 `发送并整理` / `发送并补全`、口语 `检查结构，开始追问` 照常可点并发请求 | 这些按钮不出现，原处是一句「以前选的 Codex 不再提供。在「设置 › AI 服务」里重选一个服务后，…」（其中 `link[name=设置 › AI 服务]` 原地打开设置），不发请求、不换服务；首次 DeepSeek 请求、本机缓存读取、`先只听`、`跳过分析和追问` 不受影响。`tests/e2e/reading.spec.ts` 的重新讲解改用 Claude（`Claude 重新讲解`），另加一条 Codex 不发送的用例 |
| 系统「减少动态效果」只关掉各组件 `@media (prefers-reduced-motion)` 里写到的动画；设置 › 动效 › 减少（`html[data-reduced-motion=on]`）把所有过渡压到 0.01ms，连设置浮层的 150ms 淡入也没了 | 两种来源都在 `<html>` 上写 `data-reduced-motion="on"`（系统设置变化时跟着改），走同一套降级：不位移、不缩放；设置浮层和遮罩 `animation: v8-fade 150ms`、PushDeck 面板、控件和菜单内容保留 150ms 淡入（`tests/e2e/redesign-review.spec.ts`「reduced motion」两条）。默认 e2e 上下文是 `reducedMotion: 'reduce'`，所以 e2e 里 `html` 默认带这个属性 |
| `#/me?tab=词汇`、`#/me?tab=例句` 落在「我的 › 进步」 | 分别重定向到 `#/words`、`#/examples`（其他旧页签照旧进 `#/me/archive?tab=…`） |
| 听力结果页「回到我的听力记录」→ `#/me?tab=听`（再跳一次） | 直接 `#/me/archive?tab=听` |
| 侧栏收起 / 展开时 `.nav-label` 的过渡被 `ui/buttonMotion.css` 的 `opacity var(--duration-sm)` 盖掉 | 按 `ui/v8.css`：展开时 90ms、延迟 110ms 再出现；收起时 70ms 立即淡出（`tests/e2e/redesign-review.spec.ts`） |
| 例句库右键菜单：朗读、收藏、补翻译、复制 | 另有 `menuitem[name=删除例句]`，点开是菜单里的 `group[name=确认删除例句]`（`确认删除` / `保留例句`），与详情里的「删除」同一条 `remove` 记录 |
| 考试分项、模拟考页内 `link[name=返回考试样题]` → `#/exams?level=…&exam=…` | 页内没有了。工具栏胶囊 `link[name=返回考试与参考]` → `#/exams?exam=<id>`；列表按这套题自己的等级和分类（样题 / 备考书）打开并选中它 |
| Édito 听写页内 `link[name=返回盲听]`；Édito 书页 `link[name=返回课本]`；导入课本目录 `link[name=回到课本]`；课本阅读页「更多」里的 `link[name=返回目录]`；电影手册阅读页「更多」里的 `link[name=书架]`；口语答辩准备阶段的 `link[name=返回]` | 页内都没有了，只用工具栏胶囊：`返回盲听`（→ `#/listening?edito=student` 或 `…=workbook`，回到这本书的音轨）、`返回课本`、`返回目录`、`返回电影手册`、`返回写与说` / `返回今天` / 材料来源。读不到书、没有这一页等出错状态里的返回链接保留 |
| Édito 听写、考试分项、模拟考的工具栏中间是空的 | Édito 听写 `本机逐词听写 · 边听边写`（对照后 `· 对照转录`）；考试听力 / 阅读作答中 `听力 · 已答 N / M 题`；写作 `写作 · 已写 N / M 题`；口语 `口语 · 准备发言` / `口语作答`；模拟考 `模拟考 · 听力 · 剩余 mm:ss`（暂停时 `· 已暂停`，两项之间 `模拟考 · N / 4 已交`）。交卷后、开始前不报步骤 |
| 模拟考页头 `timer[name=本项剩余时间]` 是看得见的「剩余 mm:ss」 | 仍在页头，但只给读屏（`.sr-only`）；看得见的倒计时在工具栏中间 |
| 播放被限制时（模拟考暂停、盲听未交卷），「模拟考已暂停或本段播放次数已用完」/「交卷后可以继续听」常驻在播放胶囊下方，盖住页头右侧按钮 | 同一段文字、同一个 `role=status`，改成提示：指针停在播放胶囊上或键盘焦点在里面时才显示（`.rd-notices-hint`，不显示时 `opacity: 0`、不拦点击）。播放失败、进度保存失败的 `role=alert` 仍常驻 |
| 自由练习做完：`再练一组` 是次按钮，`回到练习`（或 `回到我的` / `回到目录`）是主按钮；流利度、语块、复述、口语小结只有一个离开按钮 | 主按钮是继续，离开是次按钮（主按钮总在最后）：一局练习 `link[name=回到练习]` + `button.primary[name=再练一组]`（错题重做全对时反过来，离开是主按钮）；变位 / 跟读 / 朗读小结 `link[name=回到练习]` + `button.primary[name=再来一轮]`（地址多一个 `n=`）；语块小结在还有可练语块时同样；复述小结 `button[name=完成]` + `button.primary[name=再来一轮]`（都先保存，后者回到选内容）；口语小结 `button[name=再练一题]` + `button.primary[name=完成]`。从今天、课本单元步骤、材料出题进来的仍只有一个离开按钮 |
| 盲听结果页底部只有 `button[name=完成，回盲听目录]` | 课本音轨且本单元后面还有出题的音轨时：`button[name=完成，回盲听目录]`（次）+ `button.primary[name=下一条音轨]` → `#/listening?textbook=…&media=<下一条>&questions=auto`（只听的短音轨跳过）。本单元最后一条、RFI 节目、主线盲听不变（RFI 的下一期仍是每日盲听结果页的 `再听一期`） |
| 考试分项、模拟考交卷后页内没有离开按钮 | 页头右侧 `link.primary[name=回到考试与参考]` → `#/exams?exam=<id>`（与工具栏胶囊 `返回考试与参考` 同一去处，名字不同，避免两个同名链接） |
| 练习各页（一局练习、跟读、朗读、口语、复述等）的法语段落没有右键菜单；盲听目录的 `下一期` 行和 Édito 音轨行没有右键菜单；今天页每日一句右键只有 `去例句` | 壳层的法语菜单现在在 `ContextMenuProvider` 里（`App.tsx`），所有页面的 `p[lang=fr]` 都有：未选中 `朗读本段`（带空格线 `____` / `……` 的题干不出），选中 1–3 个词 `翻译` / `朗读` / `加入词汇库`（或 `收藏为例句`）/ `复制`；`[data-reading-tools]`、`[data-no-model]`（Édito）里不出。`下一期`：`开始盲听` / `先只听（不答题）` / `查看上次原文复盘`（没听过就没有第三项）。Édito 音轨：`先只听`（工具栏播放器）/ `开始听写`。每日一句：`看中文`（或 `收起中文`）/ `朗读` / `收藏`（或 `取消收藏`）/ `拷贝例句` / `去例句`，都是点卡片上同一个按钮；句子里有选中的词时让给壳层的法语菜单。里层区域在当前位置给不出可用项时，菜单交给外层区域（以前是不出菜单） |
| 进出下一级页面：底页降到 `opacity .35` 留在下面，新页不淡入 | 底页 95ms 淡到 0，新页 180ms 淡入（返回时反过来）；位移仍是 280ms、底页 -24%。页签之间的整页推挤不变（离开页 .35） |
| 指针按住横拖只在页签之间有效；双指横扫一有横向位移就跟手；拖完的点击保护 0ms | 二级页从空白处向右拖 = 返回（过 20% 宽或快甩）；按在文字上起拖、向左拖都不接管。双指横扫累计横向 18px 后才跟手（`SWIPE_LEAD`，PageStage 与 PushDeck 相同）。点击保护 60ms。PushDeck 换页后锁 420ms，惯性事件还在来就顺延到最后一个事件后 180ms |

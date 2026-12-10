# 旧样式表清理后留下的规则（12-07 第一轮，12-09 第二轮）

范围：`pages5 / pages7 / drills7 / tools7 / library7 / contents7 / me7 / exams7 / ai.css`（下称九个文件），以及 12-09 补上的 `examples7 / tasks7 / listening7 / words7.css`（下称四个文件）。

## 12-07 第一轮

九个文件清理前共 1080 条规则，删掉 362 条：

- 280 条：选择器里要求的类名在 `src/` 的源码里已经不存在（不含测试文件）。
- 82 条：在演示模式约 290 个页面状态（77 个地址 × 1280、1024、蜡笔皮肤，加 23 组点开后的状态）里匹配到了元素，逐条关掉后计算样式没有变化，并且它声明的每个属性在同一元素上都有别的规则声明。

删完后对照过两组计算样式快照：演示模式同样的 290 个状态，以及正式构建在空档案下的同一批地址。除了计时条、转圈、隐藏的滑块这类随时间变的值，没有差别。

留下 718 条：332 条量出来还在起作用，386 条拿不准（其中 205 条在所有状态里都没匹配到元素）。

## 12-09 第二轮

这一轮又删 28 条、收窄 2 条，没有搬动仍起作用的那一层。

**九个文件：删 24 条，收窄 2 条。** 都来自「没匹配到元素」的 205 条，逐条对过源码：

- 12 条的类名其实已经不在源码里。第一轮把 `exam5-${tab}` 这类拼出来的 **id** 当成了类名前缀，所以 `.exam5-catalogue`、`.exam5-entries`、`.exam5-list`、`.exam5-select`（4 条）、`.exam5-compact-actions`（2 条）、`.exam5-list-page`（共 10 条）被当作还在；`.main3:has(> .rd-today)` 和 `.main3:has(> .rd-me)` 同理（`rd-me` 只是 `rd-meaning` 之类的一段）。
- 6 条只出现在没人引用的组件里：`ConjugationTable`（`.page5-fixed .word3-table` 3 条）和 `TasksPracticeLink`（`.page5-fixed .points3` 3 条）有定义、没有任何地方使用。
- 6 条从结构上不可能匹配：`.page5-index-row[aria-current / aria-pressed]`（唯一的用处是作文题目列表里一个不带这两个属性的 `div`）；`.history5-list .list5 > li` 2 条和 `.paged5 .list5 > li > a` 2 条（`.list5` 只由 `PagedList` 输出，`PagedList` 只在作文题目页用，行里是 `li > div`，记录页的 `HistoryList` 输出的是 `.m7-list`）；`.listening3 > .filter5`（`FilterTabs` 只在考试页用）。
- 收窄 2 条：`.rd-books-status[data-state="failed"], .rd-books-error` 去掉前一半，减弱动效那条里的 `.rd-track::after, .rd-stop::after` 去掉，都是类名已不存在。

205 条里其余 181 条留下。它们对应的组件都还在用，只是要有真实数据、出错、空档案或做到某一步才出现：盲听的逐词对照和复述、AI 页的对话和文件卡、书库的导入失败与回收、考试的口语笔语评分、课本进度警告、各页的错误提示等。演示数据到不了这些状态，不等于它们不会出现。阅读页工具栏按钮那几条（`.reader5 .page5-head-right .btn3` 等）也留下：按钮平时传送到窗口工具栏里，但工具栏节点还没挂上的那一帧会留在原处。

**四个文件：210 条删 4 条，留 206 条。**

- 4 条类名已不在源码里：`.w7-row-title`（3 条）、`.w7-facts`。
- 4 条量出无作用、但只在演示数据上量过，删过又放回（同下一条的理由），仍留着：`.e7 .example3-list`、`.e7 .example3-row`、`.w7-head`、`.w7 .word3-edit .w7-actions`。
- `tasks7.css` 的 `.t7 .tasks10-rung`、`.t7 .tasks10-requirements` 删过又放回（PR #15 审查）：`.tasks10-requirements` 只在任务载入后出现，演示状态没覆盖到，删掉会让 `tasks.css` 的 `margin-block: 20px` 生效；两条都留着。
- 没删的同类候选：`.t7 .rd-detail .btn3` 量出来也无作用，但它选的是公共按钮类，按第一轮的规矩留下。四个文件里其余的规则没有逐条列在本文。按这一轮的量法：42 条还在起作用；102 条在演示状态里没匹配到元素（多是出错、编辑、导入、答题结果这类状态，没有逐条对源码）；42 条匹配到了、量不出作用但没删（选中裸标签或公共类、带状态属性或结构伪类、见过的状态不足 5 个，或有属性别处没有声明）；11 条是悬停焦点，3 条是伪元素。

**这一轮的量法和第一轮的差别。** 状态是重新爬的：演示模式 90 个地址 × 1280、1024、蜡笔皮肤，加 62 个点开后的状态（设置浮层、列表选中第一二行、练习页点主按钮），共 332 个。覆盖面比第一轮窄一些（比如例句库的选中态没点到），所以「量出无作用就删」只用在四个新文件上，九个旧文件里第一轮标为「量不出作用但没删」的 108 条这一轮没有再动。删改前后各拍了一遍全部元素（含画出来的 `::before`、`::after`）的完整计算样式：改动前连拍两遍确认本身稳定（332 个状态里 1 个因元素数量自己会变而排除），改动后 331 个状态与改动前逐元素逐属性相同。**没有做**正式构建在空档案下的对照。规则条数按 PostCSS 解析后的样式规则数（不含 `@keyframes` 里的帧），和第一轮的数法差 4 条：按这个数法九个文件第一轮后是 722 条，现在 698 条。

**还没清的同类残留**（不在这两轮的范围里）：`app3.css` 的 `.points3` 一组、`words.css` 的 `.word3-table` 一组、`exams.css` 的 `.exam5-entries`、`.exam5-list`、`.exam5-list-page`、`.exam5-select`，以及 `skins/crayon.css` 里给旧今天页画的 `.rd-track`、`.rd-stop`、`.rd-dot`、`.rd-today` 等。

## 九个文件里仍然拿不准的规则

332 条仍起作用的旧层没有并入 `*8.css`：它们和 v8 规则靠加载顺序与 `html:root` 前缀分出先后，挪文件会改变先后，要逐页重量，这一轮没有做。其余拿不准的按原因列在下面：

| 原因 | 条数 |
| --- | --- |
| 在所有看过的状态里都没匹配到元素（类名在源码里还有） | 181 |
| 匹配到了、量不出作用，但没删 | 108 |
| 悬停、焦点、按下状态，没法自动量 | 62 |
| 媒体条件在 1280 / 1024 下没触发 | 6 |
| 伪元素，没法自动量 | 5 |

「量不出作用但没删」的四种情况：别处没有规则声明同样的属性（多半是和默认值碰巧相同）；选中的是裸标签（`p`、`h2`、`input` 这类，范围不封闭）；公共的提示和反馈类（`.note3`、`.feedback3`、`.error3` 等，出现的状态比演示数据多）；只在一个状态里见过。空档案下的对照证实过这类规则确实会漏：`.rd-exam p` 和 `.m7-panel .note3` 在演示数据里量不出作用，在空状态页面上是起作用的。

### `src/v3/pages/pages7.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（26）：

- `html:root .main3 .page5-head:has(h1[data-rd-repeats]):not(:has(.page5-subtitle, .page5-head-right > :is(a, button, select, label, form, div:not(.page5-info))))`
- `.main3 .rd-read .page5-head-right .btn3`
- `.main3 .rd-read .material5-layout .reader-article`
- `.main3 .rd-read .material5-layout .rd-margin`
- `.main3 .rd-read .reader-scan-note`
- `.main3 .rd-read .explanation3 > .btn3[aria-expanded="true"]`
- `.main3 .rd-read .explanation3-body:not([hidden])`
- `.rd-focus-exit`
- `.main3 .rd-read[data-focus] :is(.page5-head, .notes7c, .reader-note, .reader-meta, .reader-byline, .reader-scan-note, .textbook5-keyboard)`
- `.main3 .rd-read[data-focus] .reading3-paragraph:not([data-rd-current])`
- `.main3 .rd-read[data-focus] .rd-margin .rd-note:not([data-current])`
- `.main3 .rd-read[data-focus] .reader-main`
- `.main3 .rd-settings-group > h2`
- `.rd-settings-row small.error3`
- `.rd-settings-more textarea`
- `.main3 .rd-settings select`
- `.rd-settings input[type="range"]`
- `.main3 .rd-settings .rd-settings-secret`
- `.rd-settings-restore`
- `.rd-settings-restore p`
- `.rd-settings-restore small`
- `.rd-settings-restore .rd-settings-actions`
- `.topbar:has(> .rd-player)`
- `.topbar > .rd-player`
- `.rd-notices button`
- `.rd-icon`

悬停、焦点、按下状态，没法自动量（14）：

- `html:root .main3 .page3 :is(input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"]), textarea, select):focus-visible`
- `.main3 .rd-read .explanation3 > .btn3:hover`
- `.rd-focus-exit:hover`
- `.rd-focus-exit:focus-visible`
- `.rd-seg button:focus-visible`
- `.rd-seg button[aria-checked="true"]:focus-visible`
- `.rd-play:hover:not(:disabled), .rd-transport-play:hover:not(:disabled)`
- `.rd-play:active:not(:disabled), .rd-transport-play:active:not(:disabled)`
- `.rd-player :is(.rd-play, .rd-title):focus-visible`
- `.rd-player .rd-play:focus-visible`
- `.rd-icon:hover`
- `.rd-scrub:hover:not(:disabled)::-webkit-slider-thumb`
- `.rd-skip:hover:not(:disabled)`
- `.rd-panel :is(.rd-skip, .rd-transport-play, .rd-speed button, .rd-icon):focus-visible, .rd-scrub:focus-visible`

伪元素，没法自动量（2）：

- `.rd-scrub::-webkit-slider-runnable-track`
- `.rd-scrub::-webkit-slider-thumb`

媒体条件在 1280 / 1024 下没触发（3）：

- `@media (prefers-reduced-motion: reduce) .main3 .rd-read .reading3-paragraph, .rd-note`
- `@media (prefers-reduced-motion: reduce) .rd-capsule-fill`（12-09 去掉了已不存在的 `.rd-track`、`.rd-stop`）
- `@media (prefers-reduced-transparency: reduce) .rd-capsule, .rd-panel`

匹配到了、量不出作用，但没删（10）：

- `html:root .main3 .page5-head h1:not([lang="fr"])` — 选中的是裸标签，范围不封闭
- `html:root .main3 .page5-fixed .filter5 button` — 选中的是裸标签，范围不封闭
- `html:root .main3 .page3 :is(input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"]), textarea)` — 选中的是裸标签，范围不封闭
- `html:root .main3 .page3 :is(input, textarea)::placeholder` — 别处没有规则声明同样的属性
- `.rd-note b` — 选中的是裸标签，范围不封闭
- `.rd-book-notes` — 只在一个状态里见过
- `.rd-margin` — 别处没有规则声明同样的属性
- `.rd-settings-row + .rd-settings-row, .rd-settings-rows > * + *, .rd-settings .rd-settings-rows fieldset > * + :is(div, .row3)` — 选中的是裸标签，范围不封闭
- `.rd-settings-row small, .rd-settings .rd-settings-rows fieldset .note3` — 选中的是裸标签，范围不封闭
- `.rd-panel[hidden]` — 别处没有规则声明同样的属性

### `src/v3/pages/tools7.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（3）：

- `.rd-empty`
- `.rd-facts dd:not([lang])`
- `.rd-line a`

悬停、焦点、按下状态，没法自动量（9）：

- `.rd-search:focus-within`
- `.rd-row:hover`
- `.rd-row:focus-visible`
- `.rd-detail h2:focus`
- `html:root .main3 .rd-detail .notes7c .notes7c-trigger:focus-visible`
- `.main3 .rd-tool .speak5-button:hover`
- `.rd-conj [data-menu-form]:hover`
- `.rd-conj [data-menu-form]:focus-visible`
- `.rd-row-pair > :is(.btn3, .rd-result):focus-visible`

伪元素，没法自动量（1）：

- `.rd-search input::-webkit-search-cancel-button`

匹配到了、量不出作用，但没删（9）：

- `.rd-verbs .rd-row[lang="fr"] > span` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-detail h3` — 选中的是裸标签，范围不封闭
- `.rd-conj tbody tr > *` — 选中的是裸标签，范围不封闭
- `.rd-prose p` — 选中的是裸标签，范围不封闭
- `.rd-prose [lang="fr"]` — 选中的是裸标签，范围不封闭
- `.rd-prose del` — 选中的是裸标签，范围不封闭
- `.rd-sections td` — 选中的是裸标签，范围不封闭
- `.rd-sections tr + tr > *` — 选中的是裸标签，范围不封闭
- `.rd-sections .rd-score span` — 别处没有规则声明同样的属性

### `src/v3/pages/drills7.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（16）：

- `html:root .app3 .main3 .rd-drill input[type="checkbox"]:checked`
- `html:root .app3 .main3 .rd-drill input[type="checkbox"]:checked::before`
- `html:root .app3 .main3 .rd-drill .prompt3 .hint`
- `html:root .app3 .main3 .page3.rd-drill .prompt3 input`
- `html:root .app3 .main3 .rd-drill .writing3-connector-help`
- `html:root .app3 .main3 .rd-drill .writing3-connector-help [lang="fr"]`
- `html:root .app3 .main3 .rd-drill .score`
- `html:root .app3 .main3 .rd-drill .speaking3-clock`
- `html:root .app3 .main3 .rd-drill .fluency3-timer`
- `html:root .app3 .main3 .rd-drill .workspace5 > .panel5 .feedback3`
- `html:root .app3 .main3 .rd-drill .feedback3.is-right .verdict`
- `html:root .app3 .main3 .rd-drill .fluency3-times li`
- `html:root .app3 .main3 .rd-drill .fluency3-times li > span`
- `html:root .app3 .main3 .rd-drill .fluency3-times small`
- `html:root .app3 .main3 .rd-drill audio`
- `html:root .app3 .main3 .rd-drill .fluency3-covered`

悬停、焦点、按下状态，没法自动量（8）：

- `html:root .app3 .main3 .rd-drill > .page5-head h1:focus`
- `html:root .app3 .main3 .rd-drill .writing3-connecteurs .btn3:hover:not(:disabled)`
- `html:root .app3 .main3 .rd-drill :is(button, a, summary):focus-visible`
- `html:root .app3 .main3 .rd-drill :is(input, textarea, select):focus-visible`
- `html:root .app3 .main3 .rd-drill input[type="checkbox"]:focus-visible`
- `html:root .app3 .main3 .rd-drill .accents3 button:hover:not(:disabled)`
- `html:root .app3 .main3 .rd-drill .accents3 button:focus-visible`
- `html:root .app3 .main3 .rd-drill .page5-scroll:focus-visible`

伪元素，没法自动量（1）：

- `html:root .app3 .main3 .rd-drill :is(.page5-scroll, .session5-scroll)::-webkit-scrollbar`

匹配到了、量不出作用，但没删（42）：

- `html:root .app3 .main3 .rd-drill p` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill :is(input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"]), textarea)` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill :is(input, textarea)[lang="fr"]` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .page3.rd-drill textarea` — 别处没有规则声明同样的属性
- `html:root .app3 .main3 .rd-drill :is(input, textarea):disabled` — 别处没有规则声明同样的属性
- `html:root .app3 .main3 .rd-drill select` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill :is(input, textarea)::placeholder` — 别处没有规则声明同样的属性
- `html:root .app3 .main3 .rd-drill .form3 > input` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .accents3 button` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .page5-footer :is(p, .row3)` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .writing3-editor .page5-scroll > form` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .page3.writing3-editor .page5-scroll > form textarea` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill :is(h2, h3)` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill h3` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill h2[lang="fr"]` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill :is(.ask, .point, .kicker, .writing3-label)` — 别处没有规则声明同样的属性
- `html:root .app3 .main3 .rd-drill :is(.prompt3, .what)[lang="fr"], html:root .app3 .main3 .rd-drill .fluency3-question [lang="fr"]` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill :is(.speaking3-title, .fluency3-text h2)` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill.fluency3 .form3 input` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .writing3-blocks h3` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .writing3-outline label` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .writing3-outline input` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .writing3-corrections p` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .paged5` — 别处没有规则声明同样的属性
- `html:root .app3 .main3 .rd-drill .list5 > li:last-child` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .page5-index-row small` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .speaking3-select select` — 别处没有规则声明同样的属性
- `html:root .app3 .main3 .rd-drill .speaking3-structure ol` — 选中的是裸标签，范围不封闭
- `html:root .app3 .main3 .rd-drill .next3` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .fluency3-sentence .prompt3[lang="fr"]` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill :is(.note3, .sub)` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill :is(.prompt3, .what, .fluency3-question)` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .number5` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .feedback3` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .feedback3 .verdict` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .feedback3 .why` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .feedback3 .mine` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill :is(.missed3, .days3, .writing3-corrections)` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .missed3 .zh` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .missed3 .fr` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .fluency3-sentence .prompt3` — 公共的提示、反馈类
- `html:root .app3 .main3 .rd-drill .writing5-result-actions .note3` — 公共的提示、反馈类

### `src/v3/pages/me7.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（4）：

- `html:root .main3 .m7 .missed3 .fr, html:root .main3 .m7 .missed3 [lang="fr"], html:root .main3 .m7 .example3-fr`
- `html:root .main3 .m7 .missed3 .zh`
- `html:root .main3 .m7 .m7-panel .btn3`
- `html:root .main3 .m7 .m7-panel .row3`

悬停、焦点、按下状态，没法自动量（3）：

- `.m7-tabs button:hover`
- `.m7-tabs button:focus-visible`
- `.m7-scroll:focus-visible`

匹配到了、量不出作用，但没删（7）：

- `.m7-tabs button[aria-selected="true"]` — 选中的是裸标签，范围不封闭
- `.m7-scroll > :first-child, .m7-scroll > section:first-child > :first-child` — 别处没有规则声明同样的属性
- `html:root .main3 .m7 .m7-panel h2` — 选中的是裸标签，范围不封闭
- `html:root .main3 .m7 .m7-panel h3` — 选中的是裸标签，范围不封闭
- `html:root .main3 .m7 .m7-panel h3 a` — 选中的是裸标签，范围不封闭
- `.m7-panel p` — 选中的是裸标签，范围不封闭
- `html:root .main3 .m7 .m7-panel .note3` — 公共的提示、反馈类

### `src/v3/textbook/contents7.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（6）：

- `html:root .main3 .c7 .textbook3-warning`
- `html:root .main3 .c7 .textbook3-warning .btn3`
- `html:root .main3 .c7 .textbook3-unit-steps .btn3`
- `.c7 .textbook3-media-list:empty`
- `.c7 .rd-detail > .textbook3-media-list:first-of-type`
- `.textbook3-overlay .error3`

### `src/v3/ai/ai.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（43）：

- `.ai-delete`
- `.ai-delete p`
- `.ai-error`
- `.ai-no-model`
- `.ai-no-model a`
- `.ai-menu-button:disabled`
- `.ai-menu-value[data-unusable]`
- `.menu1-surface.ai-menu-surface`
- `.menu1-surface.ai-menu-surface[data-align="end"]`
- `.ai-menu-surface .menu1-item[aria-checked="true"]::after`
- `.ai-menu-label`
- `.ai-menu-note`
- `.ai-menu-note.is-error`
- `.ai-msg`
- `.ai-msg :is(p, ul, ol)`
- `.ai-msg :is(p, ul, ol) + :is(p, ul, ol)`
- `.ai-msg :is(ul, ol)`
- `.ai-msg [lang="fr"]`
- `.ai-msg.is-user`
- `.ai-msg.is-reply`
- `.ai-msg-meta`
- `.ai-typing`
- `.ai-msg .ai-error`
- `.ai-refusal`
- `.ai-composer-note`
- `.ai-icon-button:disabled`
- `.ai-file`
- `.ai-file-head`
- `.ai-file-name`
- `.ai-file-meta`
- `.ai-file-close`
- `.ai-file-actions, .ai-file-row`
- `.ai-file-row`
- `.ai-file-note, .ai-file-sends`
- `.ai-file-sends`
- `.ai-file-note.is-error`
- `.ai-file-note.is-done`
- `.ai-file-note a`
- `.ai-file-confirm`
- `.ai-file-steps`
- `.ai-file-steps li + li::before`
- `.ai-file-steps li[aria-current="step"]`
- `.ai-file-note a.ai-file-secondary`

悬停、焦点、按下状态，没法自动量（9）：

- `.ai-menu-button:hover:not(:disabled), .ai-menu-button[aria-expanded="true"]`
- `.ai-menu-button:focus-visible`
- `.ai-menu-surface .menu1-item:hover, .ai-menu-surface .menu1-item:focus`
- `.ai-thread:focus-visible`
- `.ai-input:focus-within`
- `html:root .main3 .page3 .ai-input textarea:focus-visible`
- `.ai-icon-button:hover:not(:disabled)`
- `.ai-icon-button:focus-visible`
- `.ai-file-close:focus-visible`

### `src/v3/pages/library7.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（40）：

- `.rd-books-notice.is-failed`
- `.rd-books-empty`
- `.rd-books-rows`
- `.rd-books-row`
- `.rd-books-row + .rd-books-row`
- `.rd-books-main`
- `.rd-books-title`
- `.rd-books-meta`
- `.rd-books-error`（原来和 `.rd-books-status[data-state="failed"]` 并列，后者类名已不在源码里，12-09 去掉）
- `.rd-books-error`
- `.rd-books-ask`
- `.rd-books-actions`
- `.main3 .rd-books .rd-books-actions select`
- `.rd-books-trash`
- `.rd-books-trash > summary`
- `.rd-books-trash[open] > summary`
- `.rd-books-row.is-removed .rd-books-ask`
- `.rd-imported-contents`
- `.rd-imported-contents a`
- `.rd-imported-tags`
- `.rd-imported-tags span`
- `.rd-imported-page`
- `.rd-imported-page + .rd-imported-page`
- `.rd-imported-contents li + li`
- `.lib-row-status[data-state="failed"], .lib-row-error, .lib-error`
- `.lib-row-error`
- `.lib-row.is-removed .lib-row-line`
- `.lib-row.is-removed .lib-panel-text`
- `.lib-panel`
- `.lib-panel-text`
- `.lib-panel-actions`
- `.lib-edit`
- `.lib-field`
- `.lib-field.is-title`
- `.lib-field.is-author`
- `.main3 .lib-field input`
- `.lib-edit-note`
- `.main3 .lib-item-text h1`
- `.main3 .lib-toc-section > h2`
- `.lib-toc-empty`

悬停、焦点、按下状态，没法自动量（10）：

- `.rd-books-list:focus-visible`
- `a.rd-books-title:hover`
- `a.rd-books-title:focus-visible`
- `.rd-books-trash > summary:focus-visible`
- `.rd-imported-contents a.rd-books-row:hover`
- `.rd-imported-contents a.rd-books-row:focus-visible`
- `.lib-row-link:hover .lib-row-title`
- `.lib-row-link:focus-visible`
- `.lib-item-text h1:focus`
- `.lib-toc:focus-visible`

媒体条件在 1280 / 1024 下没触发（1）：

- `@media (prefers-reduced-motion: reduce) .lib-cover img`

匹配到了、量不出作用，但没删（1）：

- `.lib-toc-rows > li + li` — 选中的是裸标签，范围不封闭

### `src/v3/exams/exams7.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（16）：

- `html:root .main3 .rd-exam input[type="checkbox"]:checked`
- `html:root .main3 .rd-exam input[type="checkbox"]:checked::before`
- `html:root .main3 .rd-exam .exam6-audio`
- `html:root .main3 .rd-exam .exam6-audio select`
- `html:root .main3 .rd-exam .exam5-error`
- `html:root .main3 .rd-exam .mock6-summary`
- `html:root .main3 .rd-exam .exam6-card h3 > .btn3.quiet:disabled`
- `html:root .main3 .rd-exam > .filter5`
- `html:root .main3 .rd-exam .exam5-material-notes .note3`
- `html:root .main3 .rd-exam .prep6-transcripts`
- `html:root .main3 .rd-exam .prep6-transcripts summary`
- `html:root .main3 .rd-exam.mock6-page .exam6-answer textarea`
- `html:root .main3 .rd-exam .exam6-production-review .row3`
- `html:root .main3 .rd-exam .exam6-production-review h4`
- `html:root .main3 .rd-exam .exam6-production-review :is(ul, ol)`
- `html:root .main3 .rd-exam .exam6-criterion`

悬停、焦点、按下状态，没法自动量（7）：

- `html:root .main3 .rd-exam :is(h1, h2, h3):focus`
- `html:root .main3 .rd-exam :is(button, a, input, textarea, select, [tabindex]):focus-visible`
- `html:root .main3 .rd-exam .filter5 button:focus-visible`
- `html:root .main3 .rd-exam .exam6-image:focus-visible`
- `html:root .main3 .rd-exam .exam6-answer fieldset > .row3 > .btn3:hover`
- `html:root .main3 .rd-exam .exam6-answer fieldset > .row3 > .btn3:focus-visible`
- `html:root .main3 .rd-exam .accents3 button:hover`

伪元素，没法自动量（1）：

- `html:root .main3 .rd-exam :is(.exam6-card, .mock6-intro-scroll, .mock6-paused, .prep6-transcripts)::-webkit-scrollbar`

匹配到了、量不出作用，但没删（13）：

- `html:root .main3 .rd-exam .page5-info label` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam .panel5 > h2, html:root .main3 .rd-exam .exam6-card h2` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam .exam6-card h3` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam .mock6-intro` — 别处没有规则声明同样的属性
- `html:root .main3 .rd-exam p` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam :is(.exam6-answer, .exam6-production-review, .prep6-transcripts) [lang="fr"]:not(textarea, button, select)` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam :is(textarea, input:not([type="checkbox"], [type="radio"], [type="range"]))` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam textarea:not([lang])` — 选中的是裸标签，范围不封闭
- `html:root .main3 .app3 .rd-exam select, html:root .app3 .main3 .rd-exam select` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam .filter5 button[aria-selected="true"]` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam .exam6-answer h3` — 选中的是裸标签，范围不封闭
- `html:root .main3 .rd-exam .error3` — 公共的提示、反馈类
- `html:root .main3 .rd-exam .exam6-correct` — 公共的提示、反馈类

### `src/v3/pages/pages5.css`

在所有看过的状态里都没匹配到元素（类名在源码里还有）（27）：

- `.main3 input[type='checkbox']:checked`
- `.main3 input[type='checkbox']:checked::before`
- `.speak5-error`
- `.page5-stack > .page5-stack`
- `.main3:has(> .textbook3-book) > :not(.textbook3-book)`
- `.textbook3-reader .page5-head-right > .btn3, .cahiers5 .page5-head-right > .btn3`
- `.textbook3-reader .page5-head-right .btn3`
- `.reader5 .reader-main > .pager5`
- `.reader5 .page5-head-right .btn3`
- `.reader5 .reader-contents`
- `.listening5-columns .listening3-transcript`
- `.listening5-columns .options3 > button`
- `.listening5-sentence input`
- `.listening3 .speaking3-turn textarea`
- `.listening3 .speaking3-turn audio`
- `.listening5-word-diff`
- `.listening5-word`
- `.listening5-word.is-wrong, .listening5-word.is-missing, .listening5-word.is-extra`
- `.listening5-source-word`
- `.listening5-source-word.is-missing`
- `.listening5-source-word.is-extra`
- `.listening3 mark .listening5-source-word`
- `.page5-fixed.speaking3 .speaking3-clock`
- `.textbook3-warning`
- `.listening5-retell`
- `.listening5-retell-actions`
- `.listening5-retell-actions > p`

悬停、焦点、按下状态，没法自动量（2）：

- `.main3 :is(select, input[type='checkbox']):focus-visible`
- `.listening3 .speaking3-turn textarea:focus-visible`

媒体条件在 1280 / 1024 下没触发（2）：

- `@media (forced-colors: active) .main3 select, .main3 input[type='checkbox']`
- `@media (forced-colors: active) .main3 input[type='checkbox']::before`

匹配到了、量不出作用，但没删（26）：

- `.page5-fixed` — 别处没有规则声明同样的属性
- `.page5-scroll > :first-child` — 别处没有规则声明同样的属性
- `.page5-columns h2, .page5-columns h3` — 选中的是裸标签，范围不封闭
- `.page5-columns section + section` — 选中的是裸标签，范围不封闭
- `.page5-columns p` — 选中的是裸标签，范围不封闭
- `.page5-index-row > span` — 选中的是裸标签，范围不封闭
- `.page5-index-row small` — 选中的是裸标签，范围不封闭
- `.paged5 .list5 > li` — 选中的是裸标签，范围不封闭
- `.page5-fixed .filter5 button` — 选中的是裸标签，范围不封闭
- `.page5-fixed input[type='search']` — 选中的是裸标签，范围不封闭
- `.textbook3-reader .page5-head h1` — 选中的是裸标签，范围不封闭
- `.textbook3-side` — 别处没有规则声明同样的属性
- `.reader5 .reader-page` — 别处没有规则声明同样的属性
- `.page5-fixed .summary3` — 别处没有规则声明同样的属性
- `.page5-fixed .card3` — 别处没有规则声明同样的属性
- `.page5-fixed .page5-footer :is(p, .row3)` — 选中的是裸标签，范围不封闭
- `.writing3 .page5-head-right label` — 选中的是裸标签，范围不封闭
- `.page5-head h1[lang='fr']` — 选中的是裸标签，范围不封闭
- `.cahiers5 .reader-main` — 别处没有规则声明同样的属性
- `.page5-fixed.fluency3 .form3 .fluency3-question, .page5-fixed.fluency3 .fluency3-question [lang='fr']` — 选中的是裸标签，范围不封闭
- `.page5-fixed.fluency3 .form3 input` — 选中的是裸标签，范围不封闭
- `.page5-fixed .feedback3` — 公共的提示、反馈类
- `.page5-fixed .fluency3-sentence .prompt3` — 公共的提示、反馈类
- `.page5-fixed .page5-footer .row3` — 公共的提示、反馈类
- `.writing5-result-actions .btn3` — 公共的提示、反馈类
- `.writing5-result-actions .note3` — 公共的提示、反馈类

# 语法点清单与缺口表

写于 2026-12-09，12-10 补入 Google Drive 上的两本参考语法，Claude。这是「语法补全」的第一阶段产物：只盘点，没有改题库、代码和内容库。用户确认清单后再进第二阶段（先补 `points.json`，再按批补题）。

## 1. 结论

- 清单共 **97 个语法点**：A1 30、A2 18、B1 22、B2 27（盘点时的分法；12-10 用户定把两个点挪到 B1 以后是 B1 24、B2 25，见第 7 节，以 `points.json` 为准）。其中 21 个已在 `content/grammar/points.json` 里（共 400 道自编题），**76 个是新的**。
- 最大的缺口是 **A1：30 个点全部没有自编题**，练习页「语法与错题」因此连 A1 这一档都不显示。
- 其次是 **B2：课本 12 个单元里有 18 个语法项目题库没有对应的点**（虚拟式过去时、观点动词的语式、否定与限制、被动的其他说法、推测、论证连接词等）。
- A2、B1 缺的主要是「不是时态」的那一半：否定、疑问、泛指词、副词、逻辑关系、双代词、过去分词与前置宾语的配合。现有 21 个点几乎全是时态和代词。
- 按建议数量补齐，要新写约 **1 080 道题**（现在 400 道）。数量是我的建议，见第 4 节每行的「建议补」。
- 语法书一共查到 4 种：内容库里的 Grammaire progressive 中级（完整）和 `Grammaire essentielle B1.pdf`（只有 4 页摘页）；Google Drive「法语/语法」里另有两本内容库没有的参考语法，《巴黎索邦大学法语语法教程》和毛意忠《法语现代语法》。后两本只读了目录，对照后补了 5 个点，见 2.3 和 4.6。

## 2. 读了什么

### 2.1 仓库内（都是完整读的）

| 文件 | 内容 |
| --- | --- |
| `content/grammar/points.json` | 21 个可出题的语法点：A2 6、B1 8、B2 7 |
| `content/grammar/topics.json` | 43 个主题：A1 21、A2 8、B1 7、B2 7 |
| `content/grammar/topic-map.json` | 21 个语法点到主题的对应 |
| `content/grammar/batch-01..04.json` | 400 道题，全部 `online`。题型：choice 135、cloze 203、form 62 |
| `content/mainline/units-grammar*.json` | 四册 L'atelier 的「Tableau des contenus」语法栏，按单元抄录（10-29、11-04 整理） |
| `docs/learning-system-v3.md` 3.1 | 语法进阶表，`points.json` 的依据 |
| `src/learn/unitExercises.mjs`、`bundledTopics.mjs`、`grammarTopics.mjs`、`src/v3/learn/bank.ts`、`src/v3/pages/Practice.tsx`、`scripts/content/check.mjs` | 题库怎么被读、怎么校验 |

### 2.2 内容库 `~/Documents/Parcours 内容库/`（只读，没有改）

| 来源 | 读到的范围 | 说明 |
| --- | --- | --- |
| `textbooks/latelier-a1、a2、b1、b2` | 书末语法提要各页的小标题（A1 p.144–156、A2 p.144–156、B1 p.184–198、B2 p.191–196），和目录栏对照 | 小标题是从 OCR 文本里按行筛的，B1 那几页筛出来的很少，只当旁证。正文各单元没有逐页读 |
| `textbooks/*-cahier` | 只看了目录结构 | A1 练习册有文本，B1、B2 练习册没有文本层。练习册按课本单元走，没有当作独立的语法来源 |
| `books/gp-intermediaire` | `toc.json` 全部 52 章 + 8 个 bilan/附录、`topic-map.json` 40 条、`bank.json` 624 题的章节归属 | 题目内容没有逐题读 |
| `acfle/` | `exercises.json` 1 254 条按页面汇总（141 个页面）、`topic-map.json` 36 条 | 任务里写的是 644 条，文件里实际是 1 254 条；按 `verifiedAcfle` 的口径可出题的是 1 227 条。题目内容没有逐题读 |
| `personal/资料/Notes sur le français(A1.1-A1.2).pdf` | 162 页全部提取了文字，看了每页开头三行来定位语法条目 | 和 `personal/笔记/Notes sur le français A1.pdf` 是同一个文件。大部分是课堂词汇，语法条目约 40 页 |
| `personal/资料/Grammaire essentielle B1.pdf` | 4 页，全读 | **只有 p.70–71「主有代词」一课和两页练习**，不是整本书。文字层是坏的 OCR |
| `personal/笔记/Notes sur le français A2.html` | 只做了关键词扫读，没有页码 | 任务没点名这一份，顺手查的。内容跟 L'atelier A2 走，没有课本以外的语法点 |

仓库根的 `我的材料-教材与笔记/` 只列了文件名：里面的语法书也只有 Grammaire progressive 中级和它的答案册，其余是词汇书、DELF 备考书和课本。

### 2.3 Google Drive「法语/语法」（12-10 补查，只读）

Drive 已同步在本机（`~/Library/CloudStorage/GoogleDrive-…/我的云端硬盘/法语/语法`），19 个文件。按书名在整个 Drive 里搜过 grammaire、grammar、语法、conjugaison、Bescherelle、exercices，语法书只有这个文件夹里的。课本、词汇书、Édito、笔记和内容库里的是同一批；内容库没有的是两本参考语法：

| 书 | 读到的范围 | 说明 |
| --- | --- | --- |
| 《巴黎索邦大学法语语法教程——全新法语语法》（Delatour 等著，毛意忠译，上海译文），372 页 | PDF 书签目录：5 部分 35 章，部分小节 | 扫描件，没有文字层，正文没有读。下文写「索 ch.N」，页码是 PDF 页，不是印刷页 |
| 毛意忠《法语现代语法》修订版（上海译文 2008），429 页 | 目录 6 页（PDF p.8–13），用本机文字识别读出：14 章及各节 | 扫描件，没有文字层，也没有书签，正文没有读。下文写「毛 ch.N」，页码是目录上的印刷页，识别可能有个别错字 |

这两本是按词类和句法编排的参考语法，不分等级。它们的作用是查漏：每一章都对到清单里的点上（4.6），对不上的就是漏的。

### 2.4 CEFR 大纲

没有读文件，也没有联网查。「CEFR」一栏是我按通行的 A1–B2 法语语法大纲凭记忆核对的，属于判断。

## 3. 数据结构和读法

- **主题**（`topics.json`）：跨来源的归类键，等级是这个主题最早出现的等级。自编题、ac-fle 题、语法书题都通过各自的 `topic-map.json` 挂到主题上，用于到期复习时换题型（`src/v3/learn/rotation.ts`）和单元测验选题（`src/learn/utility.mjs`）。主题本身不在界面上列出来。
- **语法点**（`points.json`）：练习页左栏列的就是它，一行一个点，按等级分段。等级分段是从 `points.json` 里出现过的等级算出来的，所以 **没有 A1 的点，就没有 A1 这一档**。
- **题目**（`batch-XX.json` 的 `items`）：`id`、`point`、`level`、`type`（`choice` / `cloze` / `form`）、`prompt`、`options`、`hint`、`answer`、`accept`、`verb`（变位题用，规则程序核对）、`explanationZh`、`source`、`author`、`status`、`review`。只有 `status: "online"` 的进练习。
- 两条硬约束（从代码读到的）：
  - `scripts/content/check.mjs` 要求题目的 `level` 等于它所挂语法点的 `level`。所以 A1 的题必须挂在 A1 的点上，不能往现有 A2 点里塞。
  - `validateTopicMap` 要求 `points.json` 的每个点在 `topic-map.json` 里都有一行，漏一个整份映射就失效。新加的点要同时加映射，没有合适主题的要先加主题。
- 练习页只读 `points.json` 和四个批次文件。内容库里的语法书题和 ac-fle 题只出现在单元练习和换题型里，**不会出现在练习页的语法点下面**。所以下表「自编题」为 0 的点，在练习页上就是没有题，哪怕内容库里有几十道同主题的题。

## 4. 全量清单

读表说明：

- **来源**一栏都是从文件读到的，除了标「设计稿」（`learning-system-v3.md` 3.1）和「CEFR」（我的判断）的。缩写：AT = L'atelier（U 是单元，「书末」是书末语法提要的页码）；GP = Grammaire progressive 中级（章号、印刷页，括号里是内容库里这一章的题数）；AF = ac-fle；NA1 = A1 笔记 PDF 的页码；NA2 = A2 笔记（无页码）；GE = Grammaire essentielle B1 摘页。
- **主题**是 `topics.json` 里现有的键；写「新」的是现在没有合适主题、要新加的。
- **现有**是 `points.json` 里的语法点和自编题数；「—」表示没有。
- **语法点的键名、拆分方式、建议补的题数都是我的判断。**

### 4.1 A1（30 个点，全部没有自编题）

| # | 语法点（建议键名） | 来源 | 主题 | 现有 | 建议补 |
| --- | --- | --- | --- | --- | --- |
| 1 | être、avoir、s'appeler 现在时；主语代词、on（`present-etre-avoir`） | AT-A1 U0–1；AT-A2 U0；GP ch.1 p.8–11 (1)、ch.11 p.48–53 (15)；NA1 p.3、14 | present-indicatif | — | 15 |
| 2 | -er 动词现在时，含 manger、voyager、nettoyer 一类拼写变化（`present-er`） | AT-A1 U4；AT-A2 U0–1；GP ch.16 p.74–79 (12)；NA1 p.36、75 | present-indicatif | — | 20 |
| 3 | 常用不规则动词现在时：aller、faire、venir、prendre、vouloir、pouvoir、devoir、boire、mettre（`present-irreguliers-a1`） | AT-A1 U2–6 动词栏；GP ch.23 p.102–103 (7)、ch.26 p.108–121 (59)；NA1 p.37、66、83、89 | present-indicatif | —（A2 有同名点，见 5.1） | 20 |
| 4 | 否定：ne…pas、ne…plus、pas de（`negation-base`） | AT-A1 U1、U2、U5；书末 p.144；GP ch.3 p.18–21 (16) | negation | — | 15 |
| 5 | 疑问：语调、est-ce que、qu'est-ce que、quel、疑问词（`interrogation-base`） | AT-A1 U1、U3、U6；AT-A2 U0；书末 p.145；GP ch.3、ch.33 p.148–151 (30)；NA1 p.5、18–20、57–61、107 | interrogation | — | 20 |
| 6 | 名词的阴阳性和单复数（`noms-genre-nombre`） | AT-A1 书末 p.147；GP ch.4 p.22–31 (54，与冠词同章)；NA1 p.12、21–24；AF（Pluriel S ou X 等，未映射） | articles-noms | — | 15 |
| 7 | 定冠词、不定冠词，含国名前的冠词（`articles-definis-indefinis`） | AT-A1 U1、U2；书末 p.146；GP ch.4；NA1 p.25 | articles-noms | — | 15 |
| 8 | 缩合冠词 au、aux、du、des（`articles-contractes`） | AT-A1 U2、U3；GP ch.4；NA1 p.33、38、69 | articles-noms | — | 12 |
| 9 | 部分冠词与数量：du、de la、pas de、un kilo de、beaucoup de（`partitifs-quantite`） | AT-A1 U4；书末 p.152；GP ch.19 p.86–89 (2)；AF（2 页各 1 题） | quantite | — | 20 |
| 10 | c'est 与 il est（`c-est-il-est`） | GP ch.5 p.32–35 (0)；NA1 p.31；索 ch.4；CEFR。课本目录没有单列 | c-est-il-est | — | 12 |
| 11 | il y a；无人称 il（il fait、il pleut）；c'était、il y avait（`il-y-a-impersonnels`） | AT-A1 U5；GP ch.9 p.42–43 (8，未映射)；NA1 p.50 | 新 | — | 10 |
| 12 | 形容词性数配合，含国籍形容词（`adjectif-accord`） | AT-A1 U1、U3、U6；书末 p.148；GP ch.2 p.12–17 (46)；AF 多页；NA1 p.12、23–24、119 | adjectif-accord | — | 20 |
| 13 | 形容词的位置，含 bel、nouvel、vieil（`adjectif-place`） | AT-A1 U8；AT-A2 U5；GP ch.12 p.54–57 (12)；AF（30）；NA1 p.68、157–159 | adjectif-place | — | 12 |
| 14 | 主有形容词 mon、ton、son…（`possessifs-adjectifs`） | AT-A1 U2、U7；书末 p.146；GP ch.6 p.36–37 (8)、ch.7 p.38–39 (7)；AF；NA1 p.26 | possessifs | — | 15 |
| 15 | 指示形容词 ce、cet、cette、ces（`demonstratifs-adjectifs`） | AT-A1 U4；书末 p.146；GP ch.8 p.40–41 (0)；AF（11，其中 10 题盲做结果不明） | demonstratifs | — | 10 |
| 16 | 指示代词 celui-ci、celle-ci、celui de、celui qui（`pronoms-demonstratifs`） | AT-A1 U8；书末 p.149；GP ch.8；NA1 p.149 | demonstratifs | — | 12 |
| 17 | 城市和国家前的介词 à、en、au、aux、de、du（`prepositions-pays-villes`） | AT-A1 U3；书末 p.150；GP ch.10 p.44–47 (12)、ch.21 p.94–95 (22)；NA1 p.54、69–70 | prepositions-lieu | — | 15 |
| 18 | 方位介词 sur、sous、devant、à côté de、chez；交通方式 en / à（`prepositions-lieu`） | AT-A1 U3；书末 p.150–151；GP ch.10、ch.21、ch.25 p.106–107 (4) | prepositions-lieu | — | 12 |
| 19 | 重读人称代词 moi、toi、lui…（`pronoms-toniques`） | AT-A1 U0、U7；书末 p.149；GP ch.29 p.132–133 (15)；NA1 p.135 | pronoms-toniques | — | 12 |
| 20 | 最近将来时（`futur-proche`） | AT-A1 U4；书末 p.154；GP ch.39 p.166–173 (18)；AF（10）；NA1 p.48 | futur-proche | — | 15 |
| 21 | 最近过去时 venir de、être en train de（`passe-recent-en-train-de`） | AT-A1 U7；AT-A2 U0；书末 p.154；GP ch.46 p.222–223 (4)；NA1 p.129 | periphrases-verbales | — | 12 |
| 22 | 用 avoir 的复合过去时、过去分词形式、否定式（`passe-compose-avoir`） | AT-A1 U5；书末 p.155；GP ch.40 p.174–197 (36)；NA1 p.92–95 | passe-compose | — | 20 |
| 23 | 用 être 的复合过去时：位移动词、代词式动词，和主语配合（`passe-compose-etre`） | AT-A1 U5、U7；GP ch.40；NA1 p.113 | passe-compose | —（A2 有相近的点，见 5.1） | 15 |
| 24 | 代词式动词现在时（`verbes-pronominaux`） | AT-A1 U6；书末 p.149；GP ch.27 p.122–123 (3)；NA1 p.110–113 | verbes-pronominaux | — | 15 |
| 25 | pouvoir、devoir、vouloir、il faut + 不定式（`modaux-infinitif`） | AT-A1 U6；AT-A2 U4；NA1 p.55、83 | infinitif-apres-verbe | —（A2 有相近的点，见 5.1） | 10 |
| 26 | 宾语代词 le、la、les 和表地点的 y 入门（`pronoms-cod-y-a1`） | AT-A1 U3、U7；书末 p.149；GP ch.24 p.104–105 (5)、ch.28；NA1 p.15、17、67、128、152–153 | pronoms-complements | — | 12 |
| 27 | 比较级 plus / moins / aussi … que、meilleur、mieux（`comparaison`） | AT-A1 U7；AT-A2 U3；书末 p.152；GP ch.22 p.96–101 (21)；NA1 p.79、132；NA2 | comparaison | — | 15 |
| 28 | 命令式肯定与否定（`imperatif`） | AT-A1 U8；书末 p.155；GP ch.30 p.134–135 (4)；NA1 p.145–146 | imperatif | — | 15 |
| 29 | 关系代词 qui、que、où（`relatifs-qui-que-ou`） | AT-A1 U8；AT-A2 U2；书末 p.149；GP ch.32 p.140–147 (36)；NA1 p.150–151；NA2 | relatifs-simples | — | 15 |
| 30 | 语法同音词 a / à、et / est、on / ont、son / sont、ou / où（`homophones-grammaticaux`） | 只有 AF（met / mes / mais 10 题；拼写测验 23 题未映射） | homophones-grammaticaux | — | 12 |

### 4.2 A2（18 个点：现有 6，新 12）

| # | 语法点（键名） | 来源 | 主题 | 现有 | 建议补 |
| --- | --- | --- | --- | --- | --- |
| 1 | 高频不规则动词现在时（`present-irreguliers`） | 设计稿；AT-A2 U0–7 动词栏；GP ch.26 | present-indicatif | 14 | 6 |
| 2 | 复合过去时：助动词与配合（`passe-compose-auxiliaire-accord`） | AT-A2 U2；书末 p.152；GP ch.40；NA2 | passe-compose | 18 | 5 |
| 3 | 未完成过去时（`imparfait-formation`）。现有 8 题全是构成，建议加描写和习惯的用法题 | AT-A2 U2；GP ch.43 p.206–213 (17)；NA2 | imparfait | 8 | 15 |
| 4 | 简单将来时（`futur-simple`） | AT-A2 U1；GP ch.47 p.224–227 (8)；NA2 | futur-simple | 10 | 10 |
| 5 | 直接与间接宾语代词、y、en（`pronoms-complements`） | AT-A2 U1、U4、U5；书末 p.148–149；GP ch.20 p.90–93 (6)、ch.24、ch.28 p.124–131 (30)；NA2 | pronoms-complements | 34 | 0 |
| 6 | 情态动词和介词后接不定式（`infinitif-apres-verbe`） | 设计稿；AT-A2 U4 | infinitif-apres-verbe | 26 | 0 |
| 7 | 命令式里宾语代词的位置（`imperatif-pronoms`） | AT-A2 U3、U8；书末 p.153；NA2 | imperatif | — | 12 |
| 8 | 倒装疑问、lequel（`interrogation-inversion-lequel`） | AT-A2 U3、U6；GP ch.33 | interrogation | — | 12 |
| 9 | 否定：ne…jamais、rien、personne、aucun、ne…que（`negation-complexe`） | AT-A2 U5；GP ch.34 p.152–155 (14) | negation | — | 15 |
| 10 | 最高级（`superlatif`） | AT-A2 U6；书末 p.147；GP ch.22 | comparaison | — | 12 |
| 11 | -ment 副词的构成和位置，频率副词的位置（`adverbes-ment`） | AT-A1 U4；AT-A2 U6；书末 p.147–148；GP ch.18 p.82–85 (3)；AF 多页；NA2 | adverbe | — | 15 |
| 12 | 泛指词 quelques、chaque、tout、plusieurs、quelqu'un、quelque chose（`indefinis`） | AT-A2 U7；GP ch.15 p.68–71 (4)；AF（17） | indefinis | — | 15 |
| 13 | 时间标记 depuis、pendant、il y a、dans、en（`indicateurs-temps`） | AT-A1 U8；AT-A2 U4；A1 书末 p.151；GP ch.17 p.80–81 (0)、ch.41 p.198–203 (8)；NA1 p.155；设计稿（列在 B1） | expression-temps | — | 15 |
| 14 | 原因、结果、目的：parce que、comme、car、donc、alors、pour、afin de（`cause-consequence-but-a2`） | AT-A2 U7、U8；书末 p.150；GP ch.52 p.250–255 (1)；NA1 p.76 | relations-logiques | — | 15 |
| 15 | si + 现在时的条件句（`si-present`） | AT-A2 U8；GP ch.50 p.232–237 (5) | conditionnel-hypothese | — | 12 |
| 16 | 条件式表礼貌、愿望、建议（`conditionnel-politesse`） | AT-A2 U8；GP ch.31 p.136–137 (3) | conditionnel-hypothese | —（B1 `conditionnel-present` 有重叠，见 5.1） | 10 |
| 17 | 动词 + à / de + 名词：parler de、penser à、s'intéresser à（`verbes-prepositions`） | GP ch.37 p.160–163 (14，未映射)；AT-A2 书末 p.156 | 新 | — | 15 |
| 18 | 感叹句：quel … !、que / comme / qu'est-ce que … !（`exclamation`） | 索 ch.24；毛 ch.3 §3 p.40、ch.11 §1-4）p.275；AT-A1 书末 p.144 | 新 | — | 10 |

### 4.3 B1（22 个点：现有 8，新 14）

| # | 语法点（键名） | 来源 | 主题 | 现有 | 建议补 |
| --- | --- | --- | --- | --- | --- |
| 1 | 叙事中复合过去时与未完成过去时的分工（`passe-compose-imparfait-recit`） | AT-A2 U7；AT-B1 U10；书末 p.194；设计稿 | passe-compose-imparfait | 29 | 0 |
| 2 | 愈过去时（`plus-que-parfait`） | AT-B1 U4、U10；GP ch.44 p.214–215 (0) | plus-que-parfait | 27 | 0 |
| 3 | 条件式现在时与 si + 未完成过去时（`conditionnel-present`） | AT-B1 U7；书末 p.196；GP ch.49 p.230–231 (5)、ch.50 | conditionnel-hypothese | 10 | 12 |
| 4 | 虚拟式现在时：必要、意愿、担心、情感（`subjonctif-present`） | AT-B1 U1、U8；书末 p.193；GP ch.51 p.238–249 (8，未映射) | subjonctif-present | 23 | 5 |
| 5 | 被动语态（`passif`） | AT-B1 U6；GP ch.42 p.204–205 (5，未映射) | passif | 22 | 0 |
| 6 | 副动词与现在分词（`gerondif-participe-present`） | AT-B1 U3、U8；书末 p.195；GP ch.36 p.158–159 (7，未映射)；AF（24） | gerondif-participe-present | 22 | 0 |
| 7 | 关系代词 dont、ce qui、ce que（`relatifs-dont-ce-qui`） | AT-B1 U4；书末 p.186；GP ch.32；NA1 p.39；NA2 | relatifs-simples | 27 | 0 |
| 8 | 间接引语，主句现在时（`discours-indirect-present`） | AT-B1 U5；书末 p.189；GP ch.35 p.156–157 (0) | discours-indirect-present | 16 | 5 |
| 9 | 过去分词与前置直接宾语的配合（`accord-participe-passe-cod`） | AT-B1 U2；AF（「Les accords du verbe」测验 50 题，混合，未映射） | passe-compose | —（A2 点里只有 3 题讲到） | 15 |
| 10 | 位置不同意思不同的形容词：ancien、cher、propre、grand（`adjectif-sens-place`） | AT-B1 U2 | adjectif-place | — | 10 |
| 11 | 泛指形容词与泛指代词的区分：chaque / chacun、quelques / quelques-uns、aucun、certains（`indefinis-pronoms`） | AT-B1 U1；GP ch.15；AF | indefinis | — | 12 |
| 12 | 原因与结果：grâce à、à cause de、puisque、étant donné que、si bien que、tellement … que（`cause-consequence-b1`） | AT-B1 U3；书末 p.191；AF（3 页各 1 题）；设计稿 | relations-logiques | — | 15 |
| 13 | 对立与让步：pourtant、cependant、alors que、malgré、même si、bien que（`opposition-concession-b1`） | AT-B1 U9；设计稿 | relations-logiques | — | 15 |
| 14 | 强调句 c'est … qui / que、ce qui … c'est（`mise-en-relief`） | AT-B1 U5 | mise-en-relief-nominalisation | —（B2 合并点里有 6 题，见 5.1） | 12 |
| 15 | 名词化（`nominalisation`） | AT-B1 U6 | mise-en-relief-nominalisation | —（B2 合并点里有 4 题，见 5.1） | 12 |
| 16 | 双宾语代词的顺序（`doubles-pronoms`） | AT-B1 U10；AT-B2 U11；设计稿 | pronoms-complements | — | 15 |
| 17 | 主有代词 le mien、la tienne、les leurs（`pronoms-possessifs`） | GE p.70–71；索 ch.5；毛 ch.5 §2 p.91；CEFR。课本目录没有单列 | possessifs | — | 12 |
| 18 | 不定式过去时：après avoir / être + 过去分词（`infinitif-passe`） | 索 ch.18；毛 ch.6 §4-5）p.168；设计稿（列在 B2）；CEFR。课本目录没有单列 | 新 | — | 10 |
| 19 | 作形容词或介词用的过去分词：vu、excepté、ci-joint、étant donné（`participe-passe-preposition`） | 只有 AF（21 题） | participe-passe-preposition | — | 0（用 AF 现成题，不写新题） |
| 20 | 无人称结构：il est + 形容词 + de / que、il s'agit de、il vaut mieux（`tournures-impersonnelles`） | 索 ch.13；毛 ch.6 §1-5）；CEFR。课本目录没有单列 | 新 | — | 10 |
| 21 | 冠词的省略和变 de：否定后、数量词后、复数形容词前、职业、sans / avec / en + 名词（`articles-omission`） | 索 ch.3 Ⅴ–Ⅶ；毛 ch.2 §4–5 p.24–30 | articles-noms | — | 12 |
| 22 | 介词的用法：par / pour、en / dans、à / de 引导名词补语、avec / sans（`prepositions-emplois`） | 索 ch.20；毛 ch.8 p.220–247 | 新 | — | 15 |

### 4.4 B2（27 个点：现有 7，新 20）

| # | 语法点（键名） | 来源 | 主题 | 现有 | 建议补 |
| --- | --- | --- | --- | --- | --- |
| 1 | 条件式过去时与 si + 愈过去时（`conditionnel-passe`） | AT-B2 U7；书末 p.196；设计稿 | conditionnel-passe | 14 | 6 |
| 2 | 虚拟式：怀疑、让步、目的、条件（`subjonctif-concession-but`） | AT-B2 U8、U12；设计稿 | subjonctif-concession-but | 16 | 4 |
| 3 | 时态配合与间接引语，主句过去时（`concordance-discours-indirect-passe`） | AT-B1 U9；AT-B2 U12；书末 p.193；GP ch.45 p.216–219 (0) | concordance-discours-indirect-passe | 14 | 6 |
| 4 | 复合关系代词（`relatifs-composes`） | AT-B1 U7；B1 书末 p.186；设计稿 | relatifs-composes | 14 | 6 |
| 5 | 先将来时（`futur-anterieur`） | AT-B2 U4；书末 p.195；GP ch.48 p.228–229 (0) | futur-anterieur | 14 | 6 |
| 6 | 强调句与名词化（`mise-en-relief-nominalisation`） | AT-B2 U2；设计稿 | mise-en-relief-nominalisation | 10 | 0 |
| 7 | 简单过去时，只需认得（`passe-simple-reconnaissance`） | 设计稿；AT-B2 U3 | passe-simple-reconnaissance | 32 | 0 |
| 8 | 虚拟式过去时（`subjonctif-passe`） | AT-B2 U1；书末 p.194；设计稿 | 新 | — | 12 |
| 9 | 观点、怀疑与确定：用直陈式还是虚拟式（`indicatif-ou-subjonctif`） | AT-B2 U5、U11；书末 p.193 | subjonctif-concession-but | —（与现有点部分重叠，见 5.1） | 15 |
| 10 | 关系从句里的虚拟式：je cherche quelqu'un qui sache、le seul qui（`relatives-subjonctif`） | AT-B2 U9；书末 p.195 | 新 | — | 10 |
| 11 | 过去分词配合的复杂情形：代词式动词、en、感官动词和 faire + 不定式（`accord-participe-passe-complexe`） | AT-B2 U3；书末 p.196；设计稿 | passe-compose | — | 12 |
| 12 | 代词 en、y 和中性 le（`pronoms-en-y-le-neutre`） | AT-B2 U3；书末 p.191 | pronoms-complements | — | 12 |
| 13 | 名词替换与代词替换（`reprise-nominale-pronominale`） | AT-B2 U1；书末 p.191；B1 书末 p.188 | 新 | — | 10 |
| 14 | 动形容词与现在分词：fatigant / fatiguant（`adjectif-verbal-participe-present`） | AT-B2 U2；书末 p.195；AF（24 题已映射到副动词主题） | gerondif-participe-present | — | 10 |
| 15 | 原因与结果：sous prétexte que、faute de、d'autant plus que、de sorte que、au point de（`cause-consequence-b2`） | AT-B2 U4；书末 p.191 | relations-logiques | — | 12 |
| 16 | 对立与让步：quoique、avoir beau、quand bien même、en revanche、néanmoins、or（`opposition-concession-b2`） | AT-B2 U8；书末 p.191；设计稿 | relations-logiques | — | 12 |
| 17 | 条件的其他说法：à condition que、à moins que、au cas où、pourvu que、sinon、comme si（`condition-autres-formes`） | AT-B2 U8；书末 p.192 | conditionnel-hypothese | —（与现有点部分重叠，见 5.1） | 12 |
| 18 | 疑问的各种形式：语级、复合倒装、间接疑问（`interrogation-formes-b2`） | AT-B2 U5 | interrogation | — | 10 |
| 19 | 否定与限制：ne…que、ne…guère、ni…ni、多重否定（`negation-restriction`） | AT-B2 U6 | negation | — | 12 |
| 20 | 比较的进阶：de plus en plus、plus … plus、d'autant plus que、davantage、le moindre（`comparaison-b2`） | AT-B2 U6 | comparaison | — | 10 |
| 21 | 被动的其他说法：se faire / se voir + 不定式、on、代词式被动（`passif-autres-formes`） | AT-B2 U7；书末 p.196；设计稿 | passif | — | 12 |
| 22 | 时间的先后与同时：avant que、après + 不定式过去时、dès que、jusqu'à ce que、tant que（`expressions-temps-b2`） | AT-B2 U9 | expression-temps | — | 12 |
| 23 | 推测：il se peut que、sans doute、devoir 表推测、条件式表未证实的消息（`probabilite`） | AT-B2 U10；书末 p.192 | 新 | — | 10 |
| 24 | 补充与论证的连接词：en outre、par ailleurs、d'ailleurs、certes … mais、non seulement … mais aussi（`connecteurs-argumentation`） | AT-B2 U10；书末 p.191–192；AF（2 页 20 题，未映射）；设计稿 | relations-logiques | — | 15 |
| 25 | 复合分词 ayant fait、étant parti（`participe-compose`） | 索 ch.19；毛 ch.6 §4-6）p.177、ch.13 §3 p.328；设计稿；CEFR。课本目录没有单列 | gerondif-participe-present | — | 10 |
| 26 | faire / laisser + 不定式，感官动词 + 不定式（`faire-laisser-infinitif`） | 索 ch.9、ch.18；毛 ch.6 §1-6）p.134、ch.13 §3 p.327 | 新 | — | 12 |
| 27 | 主语和动词的配合：集合名词、la plupart、c'est moi qui、多个主语（`accord-sujet-verbe`） | 索 ch.10；毛 ch.12 §1-3）p.291；AF（「Les accords du verbe」测验 50 题，混合，未映射） | 新 | — | 10 |

### 4.5 小计

| 等级 | 语法点 | 其中现有 | 其中新 | 现有自编题 | 建议补 |
| --- | --- | --- | --- | --- | --- |
| A1 | 30 | 0 | 30 | 0 | 438 |
| A2 | 18 | 6 | 12 | 110 | 194 |
| B1 | 22 | 8 | 14 | 176 | 187 |
| B2 | 27 | 7 | 20 | 114 | 258 |
| 合计 | 97 | 21 | 76 | 400 | 1 077 |

建议补的数量是按这个口径定的（我的判断）：核心的时态和结构每点 20 题，范围窄的 10–15 题，现有的点补到 20 题左右；现有已经超过 20 题的不再补。

需要新加的主题有 12 个：`il-y-a-impersonnels`、`verbes-prepositions`、`exclamation`、`infinitif-passe`、`tournures-impersonnelles`、`prepositions-emplois`、`subjonctif-passe`、`relatives-subjonctif`、`reprise-nominale-pronominale`、`probabilite`、`faire-laisser-infinitif`、`accord-sujet-verbe`。其余 64 个新点都能挂到现有主题上。

### 4.6 两本参考语法的章节对照

只对到章和目录上的节，正文没有读。右栏是清单里对应的点；**加粗**的 5 个是对照这两本以后补进清单的。

| 索邦语法（PDF 页） | 毛意忠（印刷页） | 清单里的点 |
| --- | --- | --- |
| ch.1 名词（p.18 起） | ch.1 名词 p.1–10 | A1 `noms-genre-nombre` |
| ch.2 品质形容词和数词 p.27 | ch.4 形容词 p.59–72；ch.3 §5 数目形容词 p.48–53 | A1 `adjectif-accord`、`adjectif-place`、`comparaison`；A2 `superlatif`；B1 `adjectif-sens-place`。数词不单列（5.4） |
| ch.3 冠词 p.38–48 | ch.2 冠词 p.16–30 | A1 `articles-definis-indefinis`、`articles-contractes`、`partitifs-quantite`；B1 **`articles-omission`** |
| ch.4 指示词 p.50 | ch.3 §2 p.38；ch.5 §3 p.92 | A1 `demonstratifs-adjectifs`、`pronoms-demonstratifs`、`c-est-il-est` |
| ch.5 主有词 p.57 | ch.3 §1 p.36；ch.5 §2 p.91 | A1 `possessifs-adjectifs`；B1 `pronoms-possessifs` |
| ch.6 泛指词 p.61 | ch.3 §4 p.41；ch.5 §6 p.108 | A2 `indefinis`；B1 `indefinis-pronoms` |
| ch.7 人称代词 p.75 | ch.5 §1 p.75–90 | A1 `present-etre-avoir`（主语代词）、`pronoms-toniques`、`pronoms-cod-y-a1`；A2 `pronoms-complements`；B1 `doubles-pronoms`；B2 `pronoms-en-y-le-neutre` |
| ch.8 动词的句法结构 p.93 | ch.6 §1-1）2）p.128–129；ch.12 §2 p.293 | A2 `verbes-prepositions`、`infinitif-apres-verbe` |
| ch.9 助动词和半助动词 p.99 | ch.6 §1-6）p.134 | A1 `futur-proche`、`passe-recent-en-train-de`、`modaux-infinitif`；B2 **`faire-laisser-infinitif`** |
| ch.10 动词和主语的配合 p.104 | ch.12 §1-3）p.291 | B2 **`accord-sujet-verbe`** |
| ch.11 被动式 p.106 | ch.6 §2 p.137 | B1 `passif`；B2 `passif-autres-formes` |
| ch.12 代词式 p.111–114 | ch.6 §1-3）p.130 | A1 `verbes-pronominaux`、`passe-compose-etre`；B2 `accord-participe-passe-complexe` |
| ch.13 无人称结构 p.116 | ch.6 §1-5）p.132 | A1 `il-y-a-impersonnels`；B1 `tournures-impersonnelles` |
| ch.14 直陈式 p.122 | ch.6 §3 p.139、§4-1）p.141 | 各级的现在时、复合过去时、未完成过去时、将来时、愈过去时、先将来时、简单过去时各点 |
| ch.15 虚拟式 p.137 | ch.6 §4-4）p.156 | B1 `subjonctif-present`；B2 `subjonctif-passe`、`subjonctif-concession-but`、`indicatif-ou-subjonctif`、`relatives-subjonctif` |
| ch.16 条件式 p.143 | ch.6 §4-3）p.153 | A2 `conditionnel-politesse`；B1 `conditionnel-present`；B2 `conditionnel-passe`、`probabilite` |
| ch.17 命令式 p.147 | ch.6 §4-2）p.151 | A1 `imperatif`；A2 `imperatif-pronoms` |
| ch.18 不定式 p.150 | ch.6 §4-5）p.168；ch.13 §3 p.327 | A2 `infinitif-apres-verbe`；B1 `infinitif-passe` |
| ch.19 分词式 p.154–157 | ch.6 §4-6）p.177；ch.13 §3 p.328 | B1 `gerondif-participe-present`、`accord-participe-passe-cod`、`participe-passe-preposition`；B2 `adjectif-verbal-participe-present`、`participe-compose` |
| — | ch.6 §4-7）时态配合 p.185 | B2 `concordance-discours-indirect-passe` |
| ch.20 介词 p.162 | ch.8 介词 p.220–247 | A1 `prepositions-pays-villes`、`prepositions-lieu`；B1 **`prepositions-emplois`** |
| ch.21 副词 p.171 | ch.7 副词 p.198–216 | A2 `adverbes-ment`；B2 `comparaison-b2` |
| — | ch.9 连词 p.252–258 | A2 `cause-consequence-but-a2`；B2 `connecteurs-argumentation` |
| ch.22 疑问句 p.182 | ch.11 §1-2）p.270；ch.5 §4 p.98 | A1 `interrogation-base`；A2 `interrogation-inversion-lequel`；B2 `interrogation-formes-b2` |
| ch.23 否定句 p.189 | ch.11 §1-5）p.276 | A1 `negation-base`；A2 `negation-complexe`；B2 `negation-restriction` |
| ch.24 感叹句 p.196 | ch.11 §1-4）p.275；ch.3 §3 p.40 | A2 **`exclamation`** |
| ch.25 强调法 p.199 | ch.12 §4 p.308 | B1 `mise-en-relief`；B2 `mise-en-relief-nominalisation` |
| ch.26 关系从句 p.206 | ch.5 §5 p.102；ch.13 §2-2）p.318 | A1 `relatifs-qui-que-ou`；B1 `relatifs-dont-ce-qui`；B2 `relatifs-composes`、`relatives-subjonctif` |
| ch.27 que 引导的补语从句 p.214 | ch.13 §2-1）p.314 | B1 `subjonctif-present`；B2 `indicatif-ou-subjonctif` |
| ch.28 引语 p.223 | ch.13 §4 p.329 | B1 `discours-indirect-present`；B2 `concordance-discours-indirect-passe` |
| ch.29 原因、ch.30 后果 p.232–241 | ch.14 §1–2 p.344–349 | A2 `cause-consequence-but-a2`；B1 `cause-consequence-b1`；B2 `cause-consequence-b2` |
| ch.31 目的 p.249 | ch.14 §3 p.354 | A2 `cause-consequence-but-a2`；B2 `subjonctif-concession-but` |
| ch.32 时间 p.254 | ch.14 §4 p.357 | A2 `indicateurs-temps`；B2 `expressions-temps-b2` |
| ch.33 对立和让步 p.272 | ch.14 §5 p.366 | B1 `opposition-concession-b1`；B2 `opposition-concession-b2` |
| ch.34 条件和假设 p.283 | ch.14 §6 p.374 | A2 `si-present`；B1 `conditionnel-present`；B2 `conditionnel-passe`、`condition-autres-formes` |
| ch.35 比较 p.293 | ch.14 §7 p.382；ch.4 §7 p.66；ch.7 §3 p.214 | A1 `comparaison`；A2 `superlatif`；B2 `comparaison-b2` |

两本书里没有对到点上的部分，都判断为不单列：毛 ch.10 叹词、ch.11 §2–3 单部句和省略句、ch.12 句子成分分析、ch.13 §5 句型转换；索邦附录「COMME、SI、QUE 一览表」是汇总表，内容分散在上面各点里。

反过来，清单里有 3 个点在这两本的目录上找不到对应的章节，只来自课本或 ac-fle：B1 `nominalisation`、B2 `reprise-nominale-pronominale`、A1 `homophones-grammaticaux`。

## 5. 重复、应合并的点和来源之间的冲突

### 5.1 重复或要拆的点

| 涉及的点 | 情况 | 建议 |
| --- | --- | --- |
| A1 `present-irreguliers-a1` 和 A2 `present-irreguliers` | 同一批动词。因为题目等级必须等于语法点等级，A1 的题没法放进 A2 的点 | 保留两个点：A1 只考课本 A1 出现的 9 个动词，A2 的点继续当复习 |
| A1 `passe-compose-avoir`、`passe-compose-etre` 和 A2 `passe-compose-auxiliaire-accord` | 内容相接。A2 点的 18 题里助动词选择和配合混在一起 | A1 两个点练构成，A2 点只留配合；A2 点现有的题不动 |
| A1 `modaux-infinitif` 和 A2 `infinitif-apres-verbe` | A2 点有 26 题，前半就是情态动词 + 不定式 | 可以不建 A1 这个点，等用户定。建了的话只出 A1 词汇范围内的句子 |
| A1 `pronoms-cod-y-a1` 和 A2 `pronoms-complements` | A2 点 34 题把 COD、COI、y、en 混在一个点里 | A2 点不拆（拆要改 34 道已上线题的归属）；A1 只出 le / la / les 和表地点的 y |
| A2 `conditionnel-politesse` 和 B1 `conditionnel-present` | B1 点的 10 题里有礼貌用法的题 | 新题按用法分开：礼貌和建议进 A2，si + 未完成过去时进 B1 |
| B1 `mise-en-relief`、`nominalisation` 和 B2 `mise-en-relief-nominalisation` | 课本在 B1 第 5、6 单元各教一次，B2 第 2 单元再教强调句。现有合并点 10 题：6 题强调句、4 题名词化 | 新建两个 B1 点；B2 合并点保留，不再补题 |
| B2 `indicatif-ou-subjonctif`、`condition-autres-formes` 和现有 `subjonctif-concession-but` | 现有点已经包含「怀疑」和「条件」两类，16 题 | 新点只出现有点没有的：观点动词肯定否定的对比、au cas où、sinon、comme si。出题时对照现有 16 题去重 |
| B2 的「目的」（AT-B2 U12） | 现有 `subjonctif-concession-but` 已经覆盖 pour que、afin que | 不另建点，在现有点补的 4 题里加 de façon que、de peur que |
| B2 `doubles-pronoms`（AT-B2 U11 再教一次） | 和 B1 的点相同 | 只建 B1 一个点 |

### 5.2 来源之间等级不一致

| 语法点 | 课本 | 题库或设计稿 | CEFR（我的判断） | 建议 |
| --- | --- | --- | --- | --- |
| 指示代词 celui-ci | A1 U8 | — | A2 | 按课本放 A1，只考 celui-ci / celle-ci；celui de、celui qui 的题可以挪到 A2 |
| 关系代词 qui、que | A1 U8，où 在 A2 U2 | 主题标 A1 | A2 | 按课本放 A1 |
| 时间标记 depuis、pendant、il y a | A1 U8、A2 U4 | 设计稿列在 B1 | A2 | 放 A2 |
| 复合过去时与未完成过去时的分工 | A2 U7 | 题库 B1 | A2 末到 B1 | 不动，留在 B1 |
| 条件式表礼貌 | A2 U8 | 题库 B1 | A2 | 新建 A2 点（见 5.1） |
| 强调句、名词化 | B1 U5、U6 | 题库 B2 | B1 | 新建 B1 点（见 5.1） |
| 复合关系代词 | B1 U7 | 题库 B2 | B1 末到 B2 | 等用户定：留在 B2，或把点改成 B1（14 题的 `level` 要一起改） |
| 间接引语，主句过去时 | B1 U9，B2 U12 再教 | 题库 B2 | B1 | 同上，等用户定 |
| 条件式过去时 | B2 U7 | 题库 B2 | B1（表遗憾和责备） | 不动 |
| 不定式过去时 | 目录没有单列 | 设计稿列在 B2 | B1 | 放 B1 |

主题表里有四个主题的等级比挂在它下面的语法点低（`present-indicatif` A1 对 A2 的点、`passe-compose` A1 对 A2、`relatifs-simples` A1 对 B1、`conditionnel-hypothese` A2 对 B1）。这是主题按「最早出现」定级造成的，补上 A1、A2 的点以后就对上了，不用改主题表。

### 5.3 盘点时发现的问题（都没有动）

1. **语法书有 12 章没有进换题型。** `books/gp-intermediaire/toc.json` 里 `units` 为空的章不算题族，所以没有主题映射：ch.9、13、14、35、36、37、38、42、44、45、48、51，共 71 道题。其中 ch.35（间接引语）、36（副动词）、42（被动）、44（愈过去时）、45（过去时间接引语）、48（先将来时）、51（虚拟式）在主题表里有现成的主题。要改的是内容库里的 `toc.json` 和 `topic-map.json`，不在这次范围内。
2. **ac-fle 141 个页面里只有 36 个有主题映射。** 没映射的 105 个里，大部分是词汇、近形词、拼写和「定语还是表语」这类给母语者的语法分析，不该映射；但有约 20 个页面是形容词配合（颜色形容词、复合形容词、nu / demi / semi，合计 100 多题），可以映射到 `adjectif-accord`。
3. **ac-fle 的等级不可靠。** 最基础的形容词配合、指示形容词页面都标成 B1，看起来是站点的默认值。定等级时没有采用它。
4. **`units-grammar-b2.json` 第 9 单元对错了点**（我的判断）：课本写的是「Les propositions relatives au subjonctif」（关系从句里的虚拟式），对到了 `relatifs-composes`（复合关系代词）。这是两件事。补了 `relatives-subjonctif` 以后应该改过来。
5. **`content/README.md` 写「用自己的书出的题只存在本机，不进仓库」**，和 12-03「内容库可以进私有仓库」的决定不一致。第二阶段写的是原创题，不受影响，但这句话过时了。

### 5.4 判断为不单列语法点的条目

| 条目 | 出处 | 理由 |
| --- | --- | --- |
| 数词、序数词、分数 | GP ch.13 p.58–63 (25，未映射)；NA1 p.4、46–47；索 ch.2；毛 ch.3 §5 p.48–53 | 属于词汇 |
| 时刻、日期、星期 | GP ch.14 p.64–67 (0)；NA1 p.41 | 属于词汇和固定说法 |
| 位移动词 aller、venir、retourner、rentrer | GP ch.38 p.164–165 (4，未映射) | 属于词义辨析；助动词的部分已在 `passe-compose-etre` |
| 定语、表语、同位语的辨认 | AF 约 12 个页面 | 给母语者的句法分析，不是学习者的语法点 |
| 形容词配合的特例：颜色、复合形容词、nu / demi | AF 约 20 个页面 | 不写新题，把 AF 现成题映射到 `adjectif-accord` 即可（见 5.3 第 2 条） |
| 词汇、前缀、近形词、书信套语 | AF 约 45 个页面 | 不是语法 |

## 6. 第二阶段开始前要定的事

1. 清单本身：有没有要删、要加、要合并的点。
2. 5.1 里标「等用户定」的 A1 `modaux-infinitif` 建不建；5.2 里复合关系代词和过去时间接引语留在 B2 还是改到 B1。
3. 题量和顺序。约 1 080 题按每批 100 题是 11 批。我建议的顺序：A1 全部（约 440 题）→ A2 新点 → B1 → B2。起草仍交给 DeepSeek，盲做和审核用另一个模型，流程沿用 `content/README.md` 的六步和 `docs/tasks/batch-0X-draft.md` 的任务单格式。原来盲做用的 Codex 已经退订，盲做脚本 `scripts/content/blind-solve.mjs` 要换一个模型，换哪个也要定。
4. 是否另外把内容库里的现成题（语法书 624 题、ac-fle 已映射的题）接到练习页的语法点下面。这要改代码，不在原任务里；接上以后 A1 的题量可以少写一些。
5. Drive 上的两本参考语法要不要并进内容库。它们是没有文字层的扫描件，合计约 320MB；现在只用了目录。并进去以后可以给每个语法点配讲解出处，但要先做文字识别。

## 7. 第二阶段记录（2026-12-10 起）

用户 12-10 的决定：清单确认；按 A1 → A2 → B1 → B2 补；盲做用 Claude Opus 5.5（medium）；`relatifs-composes` 和 `concordance-discours-indirect-passe` 按课本改到 B1；建 A1 的 `modaux-infinitif`；内容库的现成题接到练习页的语法点下面；两本参考语法做全书文字识别后并进内容库。

已经做的：

- `content/grammar/points.json` 列全 97 个点（A1 30、A2 18、B1 24、B2 25），`topics.json` 加 12 个主题，`topic-map.json` 每个点都有对应。4.4 表里第 3、4 行的两个点现在是 B1，`batch-03.json` 里它们的 28 道题也改成了 B1。
- 内容库的现成题按 `content/grammar/library-map.json` 归到语法点下面：GP 中级 41 章、ac-fle 30 页，共 71 个题族。练习页的题数把它们算进去，按点练习时也会出这些题；它们仍然走原来的审核和放置规则（盲做一致、单元已审核、OCR 可疑的不出）。GP 第 20、24、28 章都归到 A2 的 `pronoms-complements`，第 17、25、41 章都归到 `indicateurs-temps`，是按章节标题归的，没有逐题核对。
- 「今天」一局的新题先出学习者当前等级的点，再出相邻等级的，不再从清单第一个点（A1）开始。
- 两本参考语法在内容库 `grammars/`：`sorbonne-grammaire`（372 页）、`mao-grammaire-moderne`（429 页），各有原书 PDF、`ocr.json`、`text.txt`。识别用 macOS Vision（简体中文 + 法语），没有人工校对；法语重音符号常丢，只用来检索和对照。
- 新题 11 批（`batch-05` 到 `batch-15`），共 1092 道，全部上线：A1 438（05–08）、A2 194（09–10）、B1 217（11–12、15）、B2 243（13–14）。加上原有 4 批，自编题共 1492 道（A1 438、A2 304、B1 421、B2 329）。
- 做法（用户 12-10 定「你起草，Opus 子代理盲做」）：Claude Fable 5.2 起草，`check.mjs` 规则检查，Claude Opus 5.5（medium）子代理只拿到题目文件盲做（`blind-solve.mjs --questions` 出题目、`--answers` 收答案），不一致或它指出多解的题逐条写进 `review/grammar-XX.decisions.json`，改过题干或提示的题随下一批重新盲做。审核者和起草者是同一个模型，独立性只来自盲做。
- B2 课本 U9 的 `points` 从 `relatifs-composes` 改成 `relatives-subjonctif` 和 `expressions-temps-b2`。
- 打包脚本（`script/copy_mainline_content.sh`、`script/verify_macos_bundle.sh`）的题库清单加到 `batch-15`。

还差的：

- 97 个点都有自编题，但新点每个只有 10–20 道，够练一两轮；要加量时沿用同一流程。
- DeepSeek 起草脚本 `scripts/content/draft.mjs` 和 `plans/grammar-05.json` 留着没用：钥匙串里两个 DeepSeek 密钥被 401 拒绝，Claude 的密钥只在另一个档案名下。
- 「今天」一局按等级排新题只有单元测试，没有在页面里走过；内容库加了 `grammars/` 后没有重跑打包脚本。

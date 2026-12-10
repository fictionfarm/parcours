# 文学阶梯文本

这里收录文学阶梯用的法语公版作品原文。所有文本均取自法语维基文库（fr.wikisource.org），属于公版（domaine public）。

| 文件 | 作者 | 篇名 | 等级 | 维基文库底本 | 首次发表 |
| --- | --- | --- | --- | --- | --- |
| `daudet-chevre.json` | Alphonse Daudet | La Chèvre de M. Seguin | B1 | *Lettres de mon moulin*，Charpentier 1887 年版（1895 年印刷） | 1866 |
| `maupassant-aux-champs.json` | Guy de Maupassant | Aux champs | B1 | *Contes de la bécasse*，V. Havard 1894 年版 | 1882 |
| `maupassant-parure.json` | Guy de Maupassant | La Parure | B1 | *Contes du jour et de la nuit*，Marpon et Flammarion 1885 年版 | 1884 |
| `verne-ecueil.json` | Jules Verne | Un écueil fuyant | B2 | *Vingt mille lieues sous les mers*，J. Hetzel 1870 年版 | 1869 |

- 每篇的 `source.url` 是实际取文的维基文库页面；`year` 是作品首次发表的年份，不一定等于所选底本的出版年份。
- `work` 标所属作品或集子：《Aux champs》收入 *Contes de la bécasse*，《La Parure》收入 *Contes du jour et de la nuit*；两篇都先在报纸上单独发表。
- Daudet 此篇在维基文库只有一个版本（1887 Charpentier 版，1895 年印刷；文库未收 1869 年初版）。《Aux champs》《La Parure》在文库中也只有一个单篇全文版本，分别为 Havard 1894（文库未收 1883 年初版）和 Flammarion 1885；未采用更晚的合集版本。

## 文本处理

- 正文按维基文库页面逐字录入，保留原拼写、标点和分段，不改写、不现代化。
- 一个来源段落对应 `paragraphs` 里的一项；对话每行独立成段。
- 撇号统一用 `’`。`? ! : ;` 和 `»` 前、`«` 后用不换行空格，同一篇内保持一致。
- 页码、注释编号和注释、插图说明、章节标题、导航等非正文内容未收录；篇名写在 JSON 的 `title` 里。

## 版权

本目录只收公版作品。仍在版权期内的书（加缪、杜拉斯、圣埃克苏佩里等）不放进仓库，只在本机使用。

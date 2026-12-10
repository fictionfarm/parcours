import { JSDOM } from 'jsdom'
import { plainText } from './parse.mjs'
import { digest } from './check-data.mjs'

const fold = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const text = (node) => node.textContent.replace(/\s+/gu, ' ').trim()
export const tally = (rows, field) => rows.reduce((counts, row) => {
  const key = row[field] ?? '未标等级'
  counts[key] = (counts[key] ?? 0) + 1
  return counts
}, {})
export const cell = (value) => String(value ?? '—').replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/\|/gu, '&#124;').replace(/[\r\n]+/gu, ' ')

export const INVENTORY_RULES = [
  '有 H5P 的页面整页跳过。网站首页、分类/标签/分页目录、考试介绍路径及联系、捐款、法律、订阅等服务页优先判为网站页面。',
  '正文优先取 .entry-content，其次 article、main 或页面内容容器，移除导航、页脚、侧栏、脚本、评论和相关推荐。HTML 缺失时使用 JSON text 并标记待核查。',
  '教学页须至少 120 个非空白字符，并有课程/教学工具标签或标题中的教学主题，同时有小标题、规则、要点、例句、表格或至少两个段落。',
  '无标签时，至少 300 个非空白字符、小标题以及要点或例句也可判为讲解课。其余页面判为网站页面并记录待核查标记。',
  '主题先看正文所属 article 的教学主题标签，再看标题和 URL。语法含变位和正字法，词汇含构词、俚语和词表，表达含交际句式和连接词。论证工具按标题区分表达用语与写作口语方法，后者还含文体和文献处理。语音归其他。',
  '等级只采页面标题、等级徽章或正文明确 niveau/niveaux 声明，用 / 合并原页明确提到的等级端点，不补全区间，不从语法难度、全站菜单或外部目录推断。正文的分节等级声明也保留。',
  '正文字数为 Unicode 非空白字符数，另存法语词数。小标题取 h2–h6，排除与主标题相同者。',
  '要点条目数为规则块、非例句列表末级条目、定义项和非例句表格数据行之和。例句数按明确例句容器或例句列中的末级 li/p/br 逻辑行计，避免嵌套重复，属于可复算的结构计数。未标记的行内例句可能漏计。',
]

function topicFor(title, pathname, classes) {
  const tags = classes.join(' '), value = fold(`${title} ${pathname}`).replace(/-/gu, ' ')
  if (/theme-(?:lecon|outil)-phonetique/u.test(tags)) return '其他'
  if (/theme-lecon-stylistique/u.test(tags)) return '写作口语方法'
  if (/theme-outil-argumentation/u.test(tags)) return /exprimer|phrases|expressions/u.test(value) ? '表达' : '写作口语方法'
  if (/theme-outil-(?:communication|connecteurs)/u.test(tags)) return '表达'
  if (/theme-(?:lecon-(?:vocabulaire|formation-mots)|outil-(?:lexique|abreviations|argot|vie-quotidienne))/u.test(tags)) return '词汇'
  if (/theme-(?:lecon|outil)-(?:grammaire|conjugaison|orthographe)/u.test(tags)) return '语法'
  if (/synthese|argumentation|presenter un document|entretien|guide pour|decrire une region/u.test(value)) return '写作口语方法'
  if (/expressions?|exprimer son|questions et reponses|connecteurs/u.test(value)) return '表达'
  if (/\b(?:sons|liaisons?|syllab|prononciation|voyelles)/u.test(value)) return '其他'
  if (/vocabulaire|lexique|glossaire|sigles|abreviations|apocopes/u.test(value)) return '词汇'
  if (/grammaire|accord|adjectif|pronom|verbe|temps|futur|passe|articles?|hypothese|imperatif|auxiliaire|quantite|conjugaison|subjonctif|conditionnel|negation|preposition|genre des noms|accents/u.test(value)) return '语法'
  return '其他'
}

function explicitLevels(title, root, body) {
  const evidence = [], tokens = (s) => [...new Set(s.match(/\b[ABC][12]\b/gu) ?? [])]
  if (tokens(title).length) evidence.push({ kind: 'title', levels: tokens(title) })
  for (const badge of root?.querySelectorAll('.afle-badge-level,.level,[data-level]') ?? []) {
    const levels = tokens(text(badge) + ' ' + (badge.getAttribute('data-level') ?? ''))
    if (levels.length) evidence.push({ kind: 'badge', levels })
  }
  for (const match of body.matchAll(/\bniveaux?\s+(?:(?:de|du|des|allant de)\s+)?([ABC][12](?:\s*(?:[-–—/,à]|et|ou|a)\s*[ABC][12])*)\b/giu)) {
    evidence.push({ kind: 'body-level-statement', levels: tokens(match[1].toUpperCase()) })
  }
  const levels = [...new Set(evidence.flatMap((e) => e.levels))].sort()
  return { level: levels.length ? levels.join('/') : null, levelEvidence: evidence }
}

const exampleSelector = '.afle-exemple,.example,.exemple,[data-example]'
function exampleLines(root) {
  const copy = root.cloneNode(true)
  copy.querySelectorAll('.afle-exemple-label,.example-label').forEach((node) => node.remove())
  const blocks = [...copy.querySelectorAll('li,p')].filter((node) => !node.querySelector('li,p') && text(node))
  return (blocks.length ? blocks : [copy]).reduce((sum, node) => sum + plainText(node.innerHTML).split('\n').filter((line) => line.trim()).length, 0)
}

export function extractStructure(root, title = '') {
  if (!root) return { headings: [], ruleBlocks: 0, listItems: 0, definitionItems: 0, tableRows: 0, pointCount: 0, exampleCount: 0, exampleBlocks: 0, paragraphs: 0 }
  const headings = [...root.querySelectorAll('h2,h3,h4,h5,h6')].map((node) => ({ depth: Number(node.tagName.slice(1)), text: text(node) }))
    .filter((heading) => heading.text && fold(heading.text) !== fold(title))
  const examples = [...root.querySelectorAll(exampleSelector)].filter((node) => !node.parentElement?.closest(exampleSelector))
  const rules = [...root.querySelectorAll('.afle-regle,.rule,[data-rule]')].filter((node) => !node.parentElement?.closest('.afle-regle,.rule,[data-rule]'))
  const points = [...root.querySelectorAll('li,dd')].filter((node) => text(node) && !node.querySelector('li,dd') && !node.closest(`${exampleSelector},.afle-regle,.rule,[data-rule]`))
  let tableRows = 0, tableExamples = 0
  for (const table of root.querySelectorAll('table')) {
    if (table.closest(exampleSelector)) continue
    const header = [...table.querySelectorAll('tr')].find((row) => row.querySelector('th'))
    const columns = header ? [...header.children].map((node, index) => /exemples?/iu.test(text(node)) ? index : -1).filter((i) => i >= 0) : []
    for (const row of table.querySelectorAll('tr')) {
      if (row === header || !row.querySelector('td')) continue
      tableRows++
      for (const index of columns) if (row.children[index] && text(row.children[index])) tableExamples += exampleLines(row.children[index])
    }
  }
  const listItems = points.filter((node) => node.tagName === 'LI').length, definitionItems = points.length - listItems
  return { headings, ruleBlocks: rules.length, listItems, definitionItems, tableRows,
    pointCount: rules.length + points.length + tableRows,
    exampleCount: examples.reduce((sum, node) => sum + exampleLines(node), tableExamples), exampleBlocks: examples.length,
    paragraphs: [...root.querySelectorAll('p')].filter((node) => text(node)).length }
}

export function classifyPage(page, html = '') {
  if (page.h5p.length) throw new Error('H5P 页面不进入课程清点')
  const url = new URL(page.url), pathname = decodeURIComponent(url.pathname), title = plainText(page.title).replace(/\s*[–—-]\s*AC-FLE\s*$/iu, '')
  const document = JSDOM.fragment(html)
  const root = document.querySelector('.entry-content') ?? document.querySelector('article:not(.afle-cat-card)')
    ?? document.querySelector('main,.page-content,[data-elementor-type="wp-page"]')
  const classes = [...(root?.closest('article')?.classList ?? [])]
  root?.querySelectorAll('script,style,template,iframe,object,nav,header,footer,aside,.sidebar,.related-posts,.comments-area,.breadcrumbs,.afle-post-breadcrumb').forEach((node) => node.remove())
  const levelMetadata = explicitLevels(title, root, root ? plainText(root.innerHTML) : page.text)
  root?.querySelectorAll('.afle-lesson-header').forEach((node) => node.remove())
  const body = root ? plainText(root.innerHTML) : page.text.trim()
  const structure = extractStructure(root, title), characterCount = [...body.replace(/\s/gu, '')].length
  const wordCount = (body.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu) ?? []).length
  const topic = topicFor(title, pathname, classes), titleHint = /lecon|cours|grammaire|vocabulaire|lexique|glossaire|expressions?|regle|pronoms?|verbes?|adjectifs?|synthese|argumentation|abreviations|sigles|presenter|decrire|questions|hypothese|imperatif|auxiliaire|quantite|syllab|sons|liaisons?/u.test(fold(`${title} ${pathname}`))
  const sitePath = /^\/(?:$|category(?:\/|$)|tag(?:\/|$)|page(?:\/|$)|examens(?:\/|$)|exercices\/?$|lecons\/?$|boite-a-outils\/?$)/u.test(pathname)
  const service = /^(?:contact|formulaire de contact|compte donateur|confirmation de don|le don a echoue|informations legales|politique de|termes et conditions|newsletter|page d['’ ]exemple)/u.test(fold(title))
  const tagged = classes.some((c) => ['afle-lesson', 'afle-outils', 'category-lecons'].includes(c) || c.startsWith('tag-theme-'))
  const structured = structure.headings.length + structure.pointCount + structure.exampleCount > 0 || structure.paragraphs >= 2
  let kind = 'website', rule = 'insufficient-teaching-evidence'
  if (sitePath || service) rule = sitePath ? 'site-directory-or-exam' : 'site-service'
  else if (characterCount >= 120 && (tagged || titleHint) && (structured || (!root && body.split('\n').filter(Boolean).length >= 2))) {
    kind = 'lesson'; rule = tagged ? 'tagged-teaching-content' : 'title-and-teaching-structure'
  } else if (characterCount >= 300 && structure.headings.length && (structure.pointCount || structure.exampleCount)) {
    kind = 'lesson'; rule = 'teaching-structure'
  }
  const flags = []
  if (!root) flags.push('body-from-json-text')
  if (rule === 'insufficient-teaching-evidence') flags.push('classification-needs-review')
  if (kind === 'lesson' && !structure.exampleCount) flags.push('no-explicit-example-markup')
  if (/[\u0400-\u04ff]|Ã|Â|�/u.test(title)) flags.push('title-encoding-needs-review')
  const sourceType = classes.includes('afle-lesson') ? 'lesson-tag' : classes.includes('afle-outils') ? 'tool-tag' : kind === 'lesson' ? 'legacy-or-untagged' : 'website'
  const row = { id: `acfle-lesson:${digest(url.href).slice(0, 24)}`, url: url.href, title, kind, rule, sourceType,
    reason: `${rule}。正文 ${characterCount} 字符，小标题 ${structure.headings.length}、要点 ${structure.pointCount}、例句条目 ${structure.exampleCount}。${tagged ? '有教学标签' : '无教学标签'}，${titleHint ? '标题/URL 有教学主题' : '标题/URL 无教学主题'}。`,
    ...levelMetadata, topic: kind === 'lesson' ? topic : null, characterCount, wordCount, structure, flags, body }
  return { ...row, lessonFingerprint: digest(JSON.stringify(row)) }
}

export function inventoryDocument(pages, inputs, skippedH5p) {
  const lessons = pages.filter((page) => page.kind === 'lesson')
  return { schemaVersion: 1, sourceFingerprint: digest(JSON.stringify([inputs, pages])), inputs, rules: INVENTORY_RULES,
    counts: { total: pages.length + skippedH5p, skippedH5p, withoutH5p: pages.length, lessons: lessons.length, websites: pages.length - lessons.length,
      levels: tally(lessons, 'level'), topics: tally(lessons, 'topic'), sourceTypes: tally(lessons, 'sourceType') }, pages }
}

export function inventoryMarkdown(inventory) {
  return ['# 课程清点（私有元数据）', '', ...INVENTORY_RULES.map((rule) => `- ${rule}`), '',
    '| 类型 | 标题 | URL | 等级 | 主题 | 正文字符 | 法语词数 | 判定理由 |', '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...inventory.pages.map((p) => `| ${[p.kind, p.title, p.url, p.level, p.topic, p.characterCount, p.wordCount, p.reason].map(cell).join(' | ')} |`), ''].join('\n')
}

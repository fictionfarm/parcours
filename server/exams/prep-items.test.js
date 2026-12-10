// @vitest-environment node
// All sentences and coordinates are authored fixtures.
import { expect, it } from 'vitest'
import { questionItems, questionMarker, judgementRows } from '../../scripts/content/books/prep/questions.mjs'
import { parseAnswers, closedAnswer, pairActivities, splitPages } from '../../scripts/content/books/prep/parse.mjs'
import { handwritingCandidates } from '../../scripts/content/books/prep/annotations.mjs'

const line = (text, index, extra = {}) => ({ id: `fixture-${index}`, pdfPage: 1, confidence: 1, bbox: { x: 80, y: 80 + index * 30, width: 400, height: 20 }, text, ...extra })
const lines = (text) => text.split('\n').map((text, i) => line(text, i))
const ids = (items) => items.map((item) => item.number)
const range = (role) => ({ role, from: 1, to: 2, section: 'co', part: 'part-1', mode: role === 'questions' ? 'exercises' : 'answers', locked: true })
const page = (role, pdfPage, rows) => ({ role, pdfPage, width: 1000, height: 1000, lines: rows })
const pair = (questions, answers) => pairActivities(
  [{ key: 'co:part-1:1', section: 'co', part: 'part-1', number: '1', pages: [1], items: questions }],
  [{ key: 'co:part-1:1', section: 'co', part: 'part-1', number: '1', pages: [1], text: answers, items: parseAnswers(answers) }],
)[0]

it.each(['•', '.', ')', '-'])('题号支持 %s，字母选项保持在题内', (separator) => {
  const items = questionItems(lines(`1${separator} Choisissez une forme.\na. Un cube\nb. Une bille\n2${separator} Choisissez une couleur.\na. Bleu\nb. Vert`))
  expect(ids(items)).toEqual(['1', '2'])
  expect(items.map((i) => i.type)).toEqual(['choice', 'choice'])
  expect(items[0].options).toEqual(['A', 'B'])
})
it('同活动可混用编号分隔符，行中数字、年份和小数均不作题号', () => {
  expect(ids(questionItems(lines('En 2077, un cube arrive.\n2077. Une date fictive.\n1 • Choisissez.\na. Bleu\nb. Vert\n2. Notez une couleur.\n3) Notez un objet.\n4- Expliquez.')))).toEqual(['1', '2', '3', '4'])
  expect(questionMarker('Un texte avec 2. dedans')).toBeNull()
  expect(questionMarker('2006. Une année inventée')).toBeNull()
})
it('题号递增，重复、倒序、断档保留待审且不补号', () => {
  const items = questionItems(lines('1. Notez une bille.\n1. Notez un disque.\n3. Notez une règle.\n2. Notez un cube.'))
  expect(ids(items)).toEqual(['1', '3'])
  expect(items.every((i) => i.uncertain)).toBe(true)
  expect(items[0].issues.map((i) => i.reason)).toEqual(['non-increasing-item', 'missing-item-marker', 'non-increasing-item'])
})
it('大写裸字母和方框都是选项，选项文本完整保留', () => {
  const items = questionItems(lines('1. Choisissez.\nA Un cube\nB Une bille\nC Un disque\n2. Cochez une case.\n☐ Bleu\n☐ Vert\n☐ Rose'))
  expect(ids(items)).toEqual(['1', '2'])
  expect(items.map((i) => i.options)).toEqual([['A', 'B', 'C'], ['A', 'B', 'C']])
  expect(items[1].optionText.map((o) => o.text)).toEqual(['Bleu', 'Vert', 'Rose'])
})
it('普通选项即使含数字或多个填空符号也不增添小题', () => {
  expect(ids(questionItems(lines('1 • Cochez la bonne réponse.\na. 1. cube - 2. bille\nb. 1. bille - 2. cube\n2 • Cochez.\na. ___\nb. ___')))).toEqual(['1', '2'])
})
it('同页跨两栏、跨页连续编号走 splitPages 正常入口', () => {
  const left = [1, 2, 3].map((n) => line(`${n} • Notez une forme.`, n, { bbox: { x: 60, y: 150 + n * 80, width: 320, height: 20 } }))
  const right = [4, 5, 6].map((n) => line(`${n} • Notez une couleur.`, n, { bbox: { x: 560, y: 150 + (n - 3) * 80, width: 320, height: 20 } }))
  const result = splitPages('abc-delf-b2', [page('questions', 1, [line('Activité 1', 0, { bbox: { x: 60, y: 80, width: 800, height: 20 } }), ...right.reverse(), ...left.reverse()]), page('questions', 2, [line('7 • Notez un animal.', 7, { pdfPage: 2 })])], { ranges: [range('questions')] })
  expect(ids(result.activities[0].items)).toEqual(['1', '2', '3', '4', '5', '6', '7'])
  expect(result.activities[0].pages).toEqual([1, 2])
})
it('数字判断表保留父题号、解释行和 NSP 选项', () => {
  const rows = lines('1 • Notez un objet.\n2 • Cochez VRAI ou FAUX et justifiez.\nVrai / Faux / On ne sait pas\n1. Le cube vole.\nJustification :\n2. La bille chante.\nJustification :\n3 • Notez une couleur.')
  const items = questionItems(rows)
  expect(ids(items)).toEqual(['1', '2.1', '2.2', '3'])
  expect(items[1]).toMatchObject({ type: 'judgement', options: ['Vrai', 'Faux', 'On ne sait pas'] })
  expect(items[1].text).toContain('Justification')
  const result = pair(items, '1. Un cube.\n2. 1. Faux. Explication inventée.\n2. Vrai. Autre explication.\n3. Bleu.')
  expect(result.status).toBe('paired')
  expect(result.items.slice(1, 3).map((i) => i.answer)).toEqual(['Faux', 'Vrai'])
})
it('句点主编号的缩进判断表同样保留父题号', () => {
  const rows = lines('1. Notez un objet.\n2. Cochez Vrai ou Faux.\n1. Le cube roule.\n2. La bille vole.\n3. Notez une couleur.')
  rows[2].bbox.x = 110; rows[3].bbox.x = 110
  expect(ids(questionItems(rows))).toEqual(['1', '2.1', '2.2', '3'])
})
it('字母判断表按父题号加字母，并且判断范围不污染相邻单选题', () => {
  const items = questionItems(lines('1 • Choisissez une forme.\na. Cube\nb. Bille\n2 • Cochez Vrai ou Faux.\na. Le cube vole.\nb. La bille chante.\n3 • Choisissez une couleur.\na. Bleu\nb. Rose'))
  expect(ids(items)).toEqual(['1', '2.a', '2.b', '3'])
  expect(items.map((i) => i.type)).toEqual(['choice', 'judgement', 'judgement', 'choice'])
  expect(pair(items, '1. a - 2. Vrai : a - Faux : b - 3. b').status).toBe('paired')
})
it('不带主编号的字母判断表沿用字母题号', () => {
  const items = questionItems(lines('Vrai / Faux\na. La bille vole.\nb. Le cube chante.'))
  expect(ids(items)).toEqual(['a', 'b'])
  expect(pair(items, 'Vrai : b - Faux : a').status).toBe('paired')
})
it('无编号判断表按实际行分小项，缩进续行不另算题', () => {
  const rows = [line('3 • Cochez Vrai ou Faux.', 0), line('Vrai', 1, { bbox: { x: 700, y: 120, width: 60, height: 20 } }), line('Faux', 2, { bbox: { x: 800, y: 120, width: 60, height: 20 } }), line('Le cube est bleu', 3, { bbox: { x: 90, y: 160, width: 400, height: 20 } }), line('dans notre histoire.', 4, { bbox: { x: 110, y: 185, width: 400, height: 20 } }), line('La bille est rose.', 5, { bbox: { x: 90, y: 235, width: 400, height: 20 } })]
  expect(judgementRows(rows).map((r) => r.length)).toEqual([2, 1])
  expect(ids(questionItems(rows))).toEqual(['3.1', '3.2'])
})
it('重复的 Vrai/Faux 控件不当成一张无编号表', () => {
  const rows = lines('Une phrase.\nVrai\nFaux\nUne autre phrase.\nVrai\nFaux')
  expect(judgementRows(rows)).toEqual([])
})
it('填空字母小项带父题号，单个提示和不确定字母组保留整题自评', () => {
  const items = questionItems(lines('1 • Complétez chaque phrase.\na. Le cube est ___.\nb. La bille est ___.\n2 • Notez une forme.\na. Indication inventée.'))
  expect(ids(items)).toEqual(['1.a', '1.b', '2'])
  expect(items.every((i) => i.type === 'open')).toBe(true)
  expect(pair(items, '1. a. bleu / b. rose\n2. Un disque.').status).toBe('paired')
  const ambiguous = questionItems(lines('1 • Complétez chaque phrase.\na. Un cube ___.\nc. Une bille ___.'))
  expect(ambiguous).toHaveLength(1)
  expect(ambiguous[0]).toMatchObject({ number: '1', type: 'open', uncertain: true })
})
it('主编号和首个字母小项同一行，保留嵌套结构', () => {
  const items = questionItems(lines('1. a. Quel objet vole ?\n☐ Cube\n☐ Bille\nb. Expliquez votre choix.'))
  expect(ids(items)).toEqual(['1.a', '1.b'])
  expect(pair(items, '1. a. Une bille. / b. Elle a des ailes.').status).toBe('paired')
})
it('活动标题同行小题和普通标题附字分开处理', () => {
  const result = splitPages('entrainez-delf-b2', [page('questions', 1, lines('Activité 1 1. Notez un cube.\n2. Notez une bille.\nActivité 2 annotation\n1. Notez une forme.'))], { ranges: [range('questions')] })
  expect(ids(result.activities[0].items)).toEqual(['1', '2'])
  expect(result.activities[0].items[0].lineIds).toContain('fixture-0')
  expect(result.activities[1].heading).toBe('annotation')
})
it('已人工锚定的损坏标题保留同行首题，未锚定的损坏标题不猜活动', () => {
  const input = [page('questions', 1, lines('tivité 7 1. Notez une forme.\n2. Notez une couleur.'))]
  const result = splitPages('entrainez-delf-b2', input, { ranges: [range('questions')], starts: [{ lineId: 'fixture-0', activity: '7' }] })
  expect(ids(result.activities[0].items)).toEqual(['1', '2'])
  expect(result.activities[0].items[0].uncertain).toBe(true)
  expect(splitPages('entrainez-delf-b2', input, { ranges: [range('questions')] }).activities).toEqual([])
})
it('选择词库补全每个字母项仍为填空，每项可换行', () => {
  const items = questionItems(lines('Complétez les phrases. Choisissez des mots dans la liste.\na. Le cube est ___.\nb. La bille est ___.'))
  expect(ids(items)).toEqual(['a', 'b'])
  expect(items.every((i) => i.type === 'open')).toBe(true)
  const wrapped = questionItems(lines('1 • a. Quelle forme se trouve\ndans cette boîte ?\nb. Reformulez la réponse.'))
  expect(ids(wrapped)).toEqual(['1.a', '1.b'])
})
it('页脚不作题号，页底真实小题保留', () => {
  const rows = [line('Activité 1', 0), line('1 • Notez un cube.', 1, { bbox: { x: 80, y: 930, width: 400, height: 20 } }), line('24 • Épreuves types', 2, { bbox: { x: 80, y: 975, width: 200, height: 20 } })]
  const result = splitPages('abc-delf-b2', [page('questions', 1, rows)], { ranges: [range('questions')] })
  expect(ids(result.activities[0].items)).toEqual(['1'])
})
it('答案支持紧凑分隔、漏句点和分号，字母值不变成新题', () => {
  expect(ids(parseAnswers('1a,c-2.b; 3./a.; 4. b'))).toEqual(['1', '2', '3', '4'])
  expect(parseAnswers('1a,c-2.b; 3./a.; 4. b').map((i) => i.answer)).toEqual(['A,C', 'B', 'A', 'B'])
})
it('答案显式重复父题号和省略父题号的嵌套写法得到相同 ID', () => {
  expect(ids(parseAnswers('1. Un cube.\n2. Une bille.\n3. 1. Faux.\n3. 2. Vrai.\n4. Bleu.'))).toEqual(['1', '2', '3.1', '3.2', '4'])
  expect(ids(parseAnswers('1. Un cube.\n2. Une bille.\n3. 1. Faux.\n2. Vrai.\n4. Bleu.'))).toEqual(['1', '2', '3.1', '3.2', '4'])
})
it('空编号答案行不吞掉下一行的题号', () => {
  expect(ids(parseAnswers('1.\n2. Un cube.\n3. Une bille.'))).toEqual(['1', '2', '3'])
  expect(parseAnswers('1.\n2. Un cube.')[0].answer).toBeNull()
})
it('分组判断只作用于自己的父题，普通纠错文本中的数字不成题号', () => {
  expect(ids(parseAnswers('1. a - 2. Vrai : a, c - Faux : b - 3. b'))).toEqual(['1', '2.a', '2.c', '2.b', '3'])
  expect(ids(parseAnswers('Faux : 73 ou 81 objets\nVrai : une autre phrase'))).toEqual(['1'])
})
it('孤立字母答案和正文中的年份、例举数字不硬拆成下级题', () => {
  expect(ids(parseAnswers('1. a.\n2. Une phrase en 2077 avec 4. dedans.\n3. 1. objet imaginaire.'))).toEqual(['1', '2', '3'])
  expect(closedAnswer('F', 'judgement')).toBe('Faux')
  expect(closedAnswer('Faux car ceci est inventé', 'judgement')).toBeNull()
})
it('配对只比较独立解析的 ID，不按另一侧数量补题或切答案', () => {
  const items = questionItems(lines('1 • Choisissez.\na. Cube\nb. Bille\n3 • Notez une forme.'))
  const before = structuredClone(items)
  expect(pair(items, '1. a - 2. b - 3. Un disque.').status).toBe('count-mismatch')
  expect(items).toEqual(before)
  expect(ids(pair(questionItems(lines('Notez trois idées.')), '1. Une bille.\n2. Un cube.\n3. Un disque.').items)).toEqual(['1'])
})
it('空活动不生成默认题，两侧均空也不能 paired，标题同行的完整任务则保留', () => {
  expect(questionItems([])).toEqual([])
  expect(pair([], '1. Un cube.').status).toBe('count-mismatch')
  expect(pair([], '').status).toBe('count-mismatch')
  const result = splitPages('entrainez-delf-b2', [page('questions', 1, lines('Activité 1\nActivité 2 Notez une couleur imaginaire.'))], { ranges: [range('questions')] })
  expect(result.activities[0].items).toEqual([])
  expect(result.activities[1].items[0]).toMatchObject({ number: '1', type: 'open', text: 'Notez une couleur imaginaire.' })
})
it('批注候选覆盖低置信度、页边、栏间、异高与角度，输出不含文字且不排除原行', () => {
  const printed = Array.from({ length: 8 }, (_, i) => line('Authored printed line', i, { bbox: { x: i % 2 ? 560 : 80, y: 100 + i * 70, width: 350, height: 20 } }))
  const input = { ...page('answers', 1, [
    ...printed,
    line('Low confidence authored', 10, { confidence: 0.2 }),
    line('Margin authored', 11, { bbox: { x: 15, y: 200, width: 20, height: 20 } }),
    line('Gutter authored', 12, { bbox: { x: 500, y: 300, width: 30, height: 20 } }),
    line('Tall authored', 13, { bbox: { x: 100, y: 600, width: 60, height: 40 } }),
    line('Slanted authored', 14, { angle: 12 }),
  ]), readingOrder: { columns: 2, gutter: 500 } }
  const before = structuredClone(input)
  const result = handwritingCandidates(input)
  expect(result.candidates.flatMap((c) => c.reasons)).toEqual(expect.arrayContaining(['low-confidence', 'page-margin', 'column-gap', 'unusual-line-height', 'unusual-angle']))
  expect(JSON.stringify(result)).not.toMatch(/authored|Authored/)
  expect(input).toEqual(before)
  expect(handwritingCandidates(page('answers', 1, printed)).angleAvailable).toBe(false)
})

// @vitest-environment node
// All content and geometry below are invented, never copied from private materials.
import { expect, it } from 'vitest'
import { orderPageLines } from '../../scripts/content/books/prep/reading-order.mjs'
import { splitPages, pairActivities } from '../../scripts/content/books/prep/parse.mjs'
import { bindContexts } from '../../scripts/content/books/prep/import.mjs'

const line = (id, text, x = 60, y = 200, width = 320, height = 20) => ({ id, text, bbox: { x, y, width, height }, confidence: 1 })
const page = (lines, role = 'answers', pdfPage = 1) => ({ role, pdfPage, width: 1000, height: 1000, image: '/fixture.png', lines })
const range = { role: 'answers', from: 1, to: 4, section: 'co', part: 'part-1', mode: 'answers', locked: true }
const split = (texts, layout = {}) => splitPages('abc-delf-b2', [page(texts.map((t, i) => line(`l${i}`, t, 60, 100 + i * 25)))], { ranges: [range], ...layout })
it('两栏按通栏分段，每段左后右，乱序续文归回本栏；不改原数组', () => {
  const p = page([
    line('r2', 'Right second', 560, 170), line('l2', 'Left continuation', 60, 175),
    line('r3', 'Right lower', 560, 450), line('l3', 'Left lower', 60, 440),
    line('title', 'Spanning title', 60, 300, 820), line('r1', 'Right first', 560, 100), line('l1', 'Left first', 60, 100),
    line('table', 'Spanning table row', 60, 600, 820), line('l4', 'Left last', 60, 700), line('r4', 'Right last', 560, 700),
  ])
  const before = structuredClone(p), result = orderPageLines(p)
  expect(result.readingOrder.columns).toBe(2)
  expect(result.lines.map((l) => l.id)).toEqual(['l1', 'l2', 'r1', 'r2', 'title', 'l3', 'r3', 'table', 'l4', 'r4'])
  expect(p).toEqual(before)
})
it('单栏页保留行序，少量右侧短标记不触发两栏', () => {
  const p = page([line('b', 'Full body', 60, 200, 800), line('a', 'Short', 60, 100), line('c', 'Margin', 800, 400, 50)])
  expect(orderPageLines(p).readingOrder.columns).toBe(1)
  expect(orderPageLines(p).lines.map((l) => l.id)).toEqual(['b', 'a', 'c'])
})
it('标题杂字不妨碍编号；仅标待核对，不自动删除或信任', () => {
  const d = split(['Activité 10 scribble invented', '1. a', 'Activité 11', '1. b'])
  expect(d.answers.map((a) => a.number)).toEqual(['10', '11'])
  expect(d.headings.pending).toContainEqual(expect.objectContaining({ lineId: 'l0', reason: 'heading-trailing-text' }))
  expect(d.answers[0].uncertain).toBe(true)
})
it('唯一相邻编号可推断缺号和明显错号，保留原行', () => {
  for (const title of ['Activité', 'Activité 1']) {
    const d = split(['Activité 10', '1. a', title, '1. b', 'Activité 12', '1. c'])
    expect(d.answers.map((a) => a.number)).toEqual(['10', '11', '12'])
    expect(d.answers[1].inferred).toBe(true)
    expect(d.headings.inferred).toEqual([expect.objectContaining({ number: '11', lineId: 'l2', previous: 10, next: 12 })])
    expect(d.pages[0].lines[2].text).toBe(title)
  }
})
it('相邻不唯一、连续缺号和跨部分不推断；缺标题报告页、栏与前后活动', () => {
  const ambiguous = split(['Activité 10', 'Activité', '1. a', 'Activité 14'])
  expect(ambiguous.headings.inferred).toHaveLength(0)
  expect(ambiguous.headings.pending[0].reason).toBe('ambiguous-missing-number')
  expect(ambiguous.answers[0].text).toBe('')
  expect(split(['Activité 10', 'Activité', 'Activité', 'Activité 13']).headings.inferred).toHaveLength(0)
  expect(split(['Activité 10', 'Activité', 'Activité 12'], { ranges: [range], starts: [{ lineId: 'l2', part: 'part-2' }] }).headings.inferred).toHaveLength(0)
  expect(split(['Activité 10', '1. a', 'Activité 12']).headings.pending).toContainEqual(expect.objectContaining({ reason: 'missing-activity-heading', pdfPage: 1, column: 'single', previous: '10', next: '12', previousLineId: 'l0', lineId: 'l2', missing: [11] }))
})
it('textCorrections 在切分前应用并保留原文和依据，拒绝失效/重复行号', () => {
  const d = split(['Unnumbered authored heading', '1. a'], { textCorrections: [{ lineId: 'l0', text: 'Activité 17', evidence: 'authored correction' }] })
  expect(d.answers[0].number).toBe('17')
  expect(d.pages[0].lines[0]).toMatchObject({ originalText: 'Unnumbered authored heading', textCorrection: { evidence: 'authored correction' } })
  expect(() => split(['x'], { textCorrections: [{ lineId: 'missing', text: 'x', evidence: 'x' }] })).toThrow('textCorrections')
  expect(() => split(['x'], { textCorrections: [{ lineId: 'l0', text: 'x' }] })).toThrow('textCorrections')
})
it('starts.activity 从正文行新建活动且保留该行；resume 续接唯一旧活动', () => {
  const d = split(['Activité 10', '1. a', '1. b', '2. c'], { starts: [{ lineId: 'l2', activity: '11' }, { lineId: 'l3', resume: 'co:part-1:10' }] })
  expect(d.answers.map((a) => [a.number, a.items.map((i) => i.number)])).toEqual([['10', ['1', '2']], ['11', ['1']]])
  expect(d.answers[0].resumedAt[0].lineId).toBe('l3')
  expect(() => split(['1. a'], { starts: [{ lineId: 'l0', resume: 'co:part-1:7' }] })).toThrow('resume')
  expect(() => split(['Activité 10', 'Activité 10', '1. a'], { starts: [{ lineId: 'l2', resume: 'co:part-1:10' }] })).toThrow('resume')
})
it('同页分界在页范围内跨页延续；新范围与 ignore 阻止跨区泄漏', () => {
  const d = splitPages('abc-delf-b2', [page([line('a', 'Activité 10'), line('b', 'Activité 11')]), page([line('c', '1. a')], 'answers', 2), page([line('d', 'Excluded authored body')], 'answers', 3)], { ranges: [{ ...range, to: 2 }, { role: 'answers', from: 3, to: 3, mode: 'ignore', locked: true }], starts: [{ lineId: 'b', part: 'part-2' }] })
  expect(d.answers[1]).toMatchObject({ key: 'co:part-2:11', pages: [1, 2], text: '1. a' })
})
const activity = (section, part, number) => ({ section, part, number, key: `${section}:${part}:${number}`, pages: [1], text: '1. a', items: [{ number: '1', type: 'choice', reference: 'a', options: ['A', 'B'] }] })
it('Entraînez 按听读和活动号配对，部分取题目；ABC 保持部分边界', () => {
  const q = activity('co', 'part-3', '18'), a = activity('co', 'part-1', '18')
  expect(pairActivities([q], [a], 'entrainez-delf-b2')[0]).toMatchObject({ status: 'paired', key: q.key, answer: { part: 'part-3', sourceKey: a.key } })
  expect(pairActivities([q], [a], 'abc-delf-b2').map((p) => p.status)).toEqual(['no-answer', 'no-exercise'])
  expect(pairActivities([q], [activity('ce', 'part-1', '18')], 'entrainez-delf-b2').map((p) => p.status)).toEqual(['no-answer', 'no-exercise'])
})
it('全书编号重复报冲突，只有单边重复也不猜配对；原文重复同样报冲突', () => {
  const q = activity('co', 'part-3', '18'), a = activity('co', 'part-1', '18')
  for (const [qs, as] of [[[q, { ...q, part: 'sample' }], [a]], [[q], [a, a]], [[], [a, a]]]) {
    expect(pairActivities(qs, as, 'entrainez-delf-b2')[0].items.every((i) => i.answer === null && !i.reference)).toBe(true)
    expect(pairActivities(qs, as, 'entrainez-delf-b2')[0]).toMatchObject({ status: 'count-mismatch', conflict: 'duplicate-activity-number', answer: null })
  }
  const pairs = pairActivities([q], [a], 'entrainez-delf-b2'), p = page([line('p', 'Invented transcript')])
  const passage = { ...a, mode: 'transcript', activities: ['18'], lines: p.lines, role: 'answers', boundary: 'next-document' }
  const linked = bindContexts('entrainez-delf-b2', pairs, [passage], [p], { audio: [] })
  expect(linked.contexts[0].text).toBe('Invented transcript')
  expect(bindContexts('abc-delf-b2', pairs, [passage], [p], { audio: [] }).contexts[0].text).toBe('')
  const conflict = bindContexts('entrainez-delf-b2', pairs, [passage, passage], [p], { audio: [] })
  expect(conflict.contexts[0]).toMatchObject({ text: '', complete: false, reason: 'duplicate-transcript-activity' })
})

it('项目符号和紧连数字的活动标题仍识别；普通句子与复数分区标题不误切', () => {
  const d = split(['• Activité10', '1. a', '> Activité 11', '1. b', 'Activités de préparation', 'Body referring to Activité 12'])
  expect(d.answers.map((a) => a.number)).toEqual(['10', '11'])
})
it('resume 可引用本轮已推断的活动；跨页继续后只生成一个答案块', () => {
  const d = split(['Activité 10', 'Activité', '1. a', 'Activité 12', '1. b', '2. c'], { starts: [{ lineId: 'l5', resume: 'co:part-1:11' }] })
  expect(d.answers[1]).toMatchObject({ number: '11', inferred: true })
  expect(d.answers[1].items.map((i) => i.number)).toEqual(['1', '2'])
})

it('被 OCR 拆成单元格的通栏表头也构成边界，保留全部 ID 和各栏续文', () => {
  const p = page([
    ...[100, 140, 180].flatMap((y, i) => [line(`left${i}`, 'Invented left', 60, y), line(`right${i}`, 'Invented right', 560, y)]),
    line('cell3', 'Column three', 800, 300, 100), line('cell1', 'Column one', 60, 302, 100), line('cell2', 'Column two', 480, 301, 100),
    line('after-left', 'Following left', 60, 450), line('after-right', 'Following right', 560, 450),
  ])
  const d = orderPageLines(p)
  expect(d.lines.map((l) => l.id)).toEqual(['left0', 'left1', 'left2', 'right0', 'right1', 'right2', 'cell1', 'cell2', 'cell3', 'after-left', 'after-right'])
  expect(new Set(d.lines.map((l) => l.id)).size).toBe(p.lines.length)
})

it('两栏正文旁的短批注不误判成通栏表格', () => {
  const p = page([
    ...[100, 200, 300].flatMap((y, i) => [line(`l${i}`, 'Left authored body', 60, y), line(`r${i}`, 'Right authored body', 560, y)]),
    line('l-title', 'Authored left heading', 60, 150, 90), line('l-note', 'Note', 160, 150, 80),
    line('r-title', 'Authored right heading', 560, 150, 90), line('r-note', 'Note', 660, 150, 90),
  ])
  expect(orderPageLines(p).readingOrder.spans).toEqual([])
  expect(orderPageLines(p).lines.map((l) => l.id)).toEqual(['l0', 'l-title', 'l-note', 'l1', 'l2', 'r0', 'r-title', 'r-note', 'r1', 'r2'])
})

it('多列窄表头横跨栏缝可识别；相邻栏正文加表格不合并', () => {
  const body = [100, 180, 500].flatMap((y, i) => [line(`left${i}`, 'Left', 60, y), line(`right${i}`, 'Right', 560, y)])
  const cells = [60, 240, 420, 600, 780].map((x, i) => line(`c${i}`, 'Authored cell', x, 300, 100))
  expect(orderPageLines(page([...body, ...cells])).readingOrder.spanRows).toHaveLength(1)
  const beside = [line('body', 'Authored prose beside separate table', 60, 300, 320), ...[560, 650, 740, 830].map((x, i) => line(`cell${i}`, 'Cell', x, 300, 60))]
  expect(orderPageLines(page([...body, ...beside])).readingOrder.spanRows).toHaveLength(0)
})

it('相邻页范围仍属同一部分时，编号断档跨范围继续报告', () => {
  const d = splitPages('abc-delf-b2', [page([line('a', 'Activité 10')]), page([line('b', 'Activité 12')], 'answers', 2)], { ranges: [{ ...range, to: 1 }, { ...range, from: 2, to: 2 }] })
  expect(d.headings.pending).toContainEqual(expect.objectContaining({ reason: 'missing-activity-heading', previous: '10', next: '12', previousPdfPage: 1, pdfPage: 2 }))
})

import { listeningResultUrl } from './listening'
import { clockLabel } from './speaking'
import { localDate } from './schedule'
import type { LearnRecords } from './types'

/* 我的 › 进步: what one calendar day holds, kind by kind, read straight from the records.
   A kind with nothing on that day gives no line at all (never « 写作：0 篇 »). */

export interface DayLine { kind: '课本' | '语法' | '盲听' | '阅读' | '流利度' | '写作' | '口语' | '阶梯任务'; text: string; /** Where the record itself can be opened, when it can. */ to?: string; lang?: 'fr' }
/** The tag colour each kind is shown in. */
export const DAY_TONES: Record<DayLine['kind'], string> = { 课本: 'slate', 语法: 'slate', 盲听: 'mauve', 阅读: 'oat', 流利度: 'sage', 写作: 'slate', 口语: 'mauve', 阶梯任务: 'sage' }
export interface DayNames {
  /** What a reading document is called (a literature text, an imported book). */
  reading: (docId: string) => string
  writing: (record: LearnRecords['writing'][number]) => string
  speaking: (documentId: string) => string
}

const on = <T extends { at: string }>(list: T[] | undefined, day: string) => (list ?? []).filter((record) => Number.isFinite(Date.parse(record.at)) && localDate(record.at) === day)
const percent = (part: number, whole: number) => `${Math.round(part / whole * 100)}%`

export function daySummary(records: LearnRecords, day: string, names: DayNames): DayLine[] {
  const lines: DayLine[] = []

  // 1. The textbook pages turned, by book and unit, and the mainline round.
  const units = new Map<string, { label: string; pages: Set<number | string> }>()
  for (const view of on(records.textbook, day)) {
    const ref = view.sourceRef, key = `${ref.id}\u0000${ref.unit ?? ''}`
    const entry = units.get(key) ?? { label: `${ref.label}${ref.unit != null ? ` · U${ref.unit}` : ''}`, pages: new Set() }
    entry.pages.add(ref.page ?? view.at)
    units.set(key, entry)
  }
  const mainline = on(records.mainline, day)
  const round = mainline.some((event) => event.type === 'core-complete')
  const quizzes = mainline.flatMap((event) => event.type === 'quiz-finished' ? [`单元测验 ${event.correct}/${event.total}${event.passed ? ' 通过' : ''}`] : [])
  const done = [round && '完成一局主线', ...quizzes].filter(Boolean).join('，')
  if (units.size > 0) lines.push({ kind: '课本', text: `${[...units.values()].map((unit) => `${unit.label}（翻看 ${unit.pages.size} 页）`).join('、')}${done ? ` · ${done}` : ''}` })
  else if (done) lines.push({ kind: '课本', text: done })

  // 2. Grammar: first answers only, and the earlier mistakes put right that day.
  const firsts = records.attempts.filter((attempt) => attempt.kind === 'first')
  const answered = on(firsts, day)
  if (answered.length > 0) {
    const right = answered.filter((attempt) => attempt.correct)
    const fixed = new Set(right.filter((attempt) => {
      const before = firsts.filter((old) => old.itemId === attempt.itemId && Date.parse(old.at) < Date.parse(attempt.at)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1)
      return before !== undefined && !before.correct
    }).map((attempt) => attempt.itemId)).size
    lines.push({ kind: '语法', text: `完成 ${answered.length} 题（对 ${right.length} 题 · ${percent(right.length, answered.length)}）${fixed > 0 ? `，改对 ${fixed} 道旧错题` : ''}` })
  }

  // 3. Blind listening and dictation, a line each.
  for (const record of on(records.listening, day)) {
    const parts = [record.total > 0 && `${record.correct}/${record.total} 题`, record.gaps ? `填空 ${record.gapsCorrect ?? 0}/${record.gaps}` : '', record.retell && record.retell.mode !== 'skipped' && '有复述'].filter(Boolean)
    lines.push({ kind: '盲听', text: `${record.title}${parts.length ? `（${parts.join(' · ')}）` : ''}`, to: listeningResultUrl(record.sessionId) })
  }

  // 4. Reading, by document.
  const docs = new Map<string, { from: number; to: number; words: number; lookups: number }>()
  for (const record of on(records.reading, day)) {
    const entry = docs.get(record.docId) ?? { from: record.from, to: record.to, words: 0, lookups: 0 }
    docs.set(record.docId, { from: Math.min(entry.from, record.from), to: Math.max(entry.to, record.to), words: entry.words + record.words, lookups: entry.lookups + record.lookups })
  }
  for (const [docId, entry] of docs)
    lines.push({ kind: '阅读', text: `${names.reading(docId)}（第 ${entry.from === entry.to ? entry.from : `${entry.from}–${entry.to}`} 段 · ${entry.words} 词${entry.lookups > 0 ? ` · 查词 ${entry.lookups} 次` : ''}）` })

  // 5. Fluency, by kind of drill.
  const fluency = on(records.fluency, day)
  const conjugations = fluency.filter((record) => record.kind === 'conjugation'), chunks = fluency.filter((record) => record.kind === 'chunk')
  const shadows = fluency.filter((record) => record.kind === 'shadow'), rereads = fluency.filter((record) => record.kind === 'reread'), retells = fluency.filter((record) => record.kind === 'retell')
  const drills = [
    conjugations.length > 0 && `变位 ${conjugations.length} 题（${percent(conjugations.filter((record) => record.correct).length, conjugations.length)}）`,
    chunks.length > 0 && `语块回想 ${chunks.length} 组`,
    shadows.length > 0 && `跟读 ${shadows.reduce((sum, record) => sum + record.sentences, 0)} 句`,
    rereads.length > 0 && `重复朗读 ${rereads.length} 遍`,
    retells.length > 0 && `4/3/2 复述 ${retells.length} 轮`,
  ].filter(Boolean)
  if (drills.length > 0) lines.push({ kind: '流利度', text: drills.join('、') })

  // 6. Writing, then speaking.
  for (const record of on(records.writing, day)) {
    const accepted = record.corrections.filter((correction) => correction.accepted).length
    lines.push({ kind: '写作', text: `${names.writing(record)} · ${record.words} 词（纠正 ${record.corrections.length} 处${accepted > 0 ? `，接受 ${accepted} 处` : ''}）`, to: `/writing?piece=${encodeURIComponent(record.sessionId)}` })
  }
  for (const record of on(records.speaking, day))
    lines.push({ kind: '口语', text: `${names.speaking(record.documentId)} · ${clockLabel(record.seconds)}${record.followUps.length > 0 ? `（追问 ${record.followUps.length} 轮）` : ''}` })

  // 7. Ladder tasks: a rung passed, or worked on.
  const rungs = new Map<string, { rung: number; passed: boolean }>()
  for (const event of on(records.tasks, day)) {
    const key = `${event.ladderId}\u0000${event.rung}`
    rungs.set(key, { rung: event.rung, passed: (rungs.get(key)?.passed ?? false) || event.type === 'completed' })
  }
  for (const { rung, passed } of rungs.values()) lines.push({ kind: '阶梯任务', text: passed ? `通过第 ${rung} 级` : `做到第 ${rung} 级` })

  return lines
}

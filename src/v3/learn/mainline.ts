import { itemExcluded, practiceExclusions, materialWithdrawn } from '@/learn/pruning.mjs'
import prompts from '../../../content/mainline/prompts.json'
import { QUANTITIES } from './quantities'
import { levelOf } from '@/learn/unitSteps.mjs'
import { unitProgress, type UnitProgress } from '@/learn/mainline.mjs'
import type { CoreTask, SessionCandidates, SessionSelection } from '@/learn/coreSession.mjs'
import type { Textbook } from '../textbook/types'
import type { Chunk, LearnRecords } from './types'
import { CHUNK_MAINLINE_SIZE } from '@/learn/chunks.mjs'
import { planChunks } from './chunks'
import { BANK } from './bank'
import { exercisePool, unitFluencyVerbs, unitSyllabus } from '@/learn/unitExercises.mjs'
import { itemStates } from './schedule'
import { nextSujet, SUJETS, writingReviewItems } from './writing'
import { nextSpeakingDocument, SPEAKING_DOCUMENTS } from './speaking'
import { importedReadingSection, LITERATURE, type ImportedReadingText } from './reading'
import { todayInput, textbookListeningUrl } from './listening'
import { availableTenses } from './fluency'
import { rotateReviews } from './rotation'
import { wordReviewItems } from './wordReviews'

export function unitPrompt(bookId: string, unit: string) {
  const units = prompts.units as Record<string, Record<string, { write: string; speak: string }>>
  return units[bookId]?.[unit]
}
export function candidatesFor(current: UnitProgress, records: LearnRecords, today: string, mode: 'core' | 'extra' = 'core', chunks: Chunk[] = [], studiedUnits: UnitProgress[] = [], imported: ImportedReadingText[] = []): SessionCandidates {
  const { level, bookId, unit } = current, quantity = QUANTITIES[level], prompt = unitPrompt(bookId, unit)
  const states = itemStates(records.attempts), flagged = practiceExclusions(records.flags.map((f) => f.itemId), records.pruning)
  const pool = exercisePool(records, bookId, unit, level)
  const reviews = writingReviewItems(records.writing)
  // Words looked up twice (查两次进复习) are due from their queue day, then by their own answers.
  const all = [...new Map([...BANK, ...pool, ...reviews, ...wordReviewItems(records)].map((item) => [item.id, item])).values()]
  const due = all.filter((i) => !flagged.has(i.id) && !itemExcluded(records.pruning, i.id) && (states.get(i.id)?.dueOn ?? i.correction?.availableOn ?? i.word?.availableOn ?? '9999') <= today)
  const eligible = current.exercises.filter((i) => !flagged.has(i.id) && !itemExcluded(records.pruning, i.id))
  const attempted = new Set(records.attempts.filter((a) => a.kind === 'first' && (a.rotation || (a.unitRef ?? a.sourceRef)?.id === bookId && (a.unitRef ?? a.sourceRef)?.unit === unit)).map((a) => a.itemId))
  const fresh = eligible.filter((item) => !attempted.has(item.id))
  // Once all unit items have been seen, offer another group without pretending it is new.
  const repeat = [...eligible].sort((a, b) => (states.get(a.id)?.lastAt ?? '').localeCompare(states.get(b.id)?.lastAt ?? ''))
  const remaining = Math.max(0, current.focusTarget - current.exercisesDone)
  const itemIds = (mode === 'extra' ? fresh.length ? fresh : repeat : fresh).slice(0, mode === 'extra' ? 10 : Math.min(10, remaining)).map((item) => item.id)
  const rotation = rotateReviews({ reviewIds: due.map((i) => i.id).filter((id) => !itemIds.includes(id)), itemIds,
    pool: [...BANK, ...pool], attempts: records.attempts, flagged, today, level, decisions: records.pruning })
  const syllabus = unitSyllabus(bookId, unit)
  // Organised 书库 imports at this level join after the bundled texts, one unread section at a time; a finished
  // or withdrawn import leaves the rotation. Without imports the rotation is the bundled one alone.
  const texts: { id: string; title: string; from: number; to: number }[] = [
    ...LITERATURE.filter((doc) => doc.level === level && !materialWithdrawn(records.pruning, 'literature', doc.id))
      .map((doc) => ({ id: doc.id, title: doc.title, from: 1, to: doc.paragraphs.length })),
    ...imported.filter((doc) => doc.level === level && !LITERATURE.some((bundled) => bundled.id === doc.id) && !materialWithdrawn(records.pruning, 'literature', doc.id))
      .flatMap((doc) => { const section = importedReadingSection(doc, records.reading, level); return section ? [{ id: doc.id, title: doc.title, ...section }] : [] }),
  ]
  const latestRead = [...records.reading].reverse().find((r) => texts.some((doc) => doc.id === r.docId))
  const article = texts[(texts.findIndex((doc) => doc.id === latestRead?.docId) + 1) % texts.length]
  const input: SessionCandidates['input'] = article && todayInput(records.reading, records.listening, new Date(`${today}T12:00:00`)) === 'reading'
    ? { kind: 'reading', itemId: article.id, title: article.title, from: article.from, to: article.to }
    : level === 'A1' ? { kind: 'unavailable', reason: '本单元输入已完成' }
      : { kind: 'listening', sourceId: level === 'A2' ? 'rfi-nouvelles-12-bis' : 'rfi-journal-facile', title: level === 'A2' ? 'Des nouvelles du 12 bis' : 'Journal en français facile' }
  const writingPool = SUJETS.filter((s) => s.level === level), speakingPool = SPEAKING_DOCUMENTS.filter((s) => s.level === level)
  const writing = nextSujet(records.writing, writingPool) ?? writingPool[records.writing.length % writingPool.length]
  const speaking = nextSpeakingDocument(records.speaking, speakingPool) ?? speakingPool[records.speaking.length % speakingPool.length]
  return {
    chunkIds: planChunks({ chunks, records: records.fluency, today, scope: { bookId, unit, level, studiedUnits, decisions: records.pruning }, size: CHUNK_MAINLINE_SIZE }).items.map((c) => c.id),
    ...rotation, itemIds,
    exerciseKinds: Object.fromEntries(eligible.map((item) => [item.id, item.exerciseKind])),
    exerciseSources: Object.fromEntries(eligible.map((item) => [item.id, item.sourceRef.kind])),
    tenses: syllabus.tenses.length ? syllabus.tenses : availableTenses(records.attempts, BANK, level),
    verbs: unitFluencyVerbs(bookId, unit),
    input,
    writing: { itemId: prompt ? `mainline-${bookId}-${unit}-write` : writing?.id, title: prompt ? `${current.title} · 写作` : writing?.titleFr, prompt: prompt?.write ?? writing?.consigneFr, words: quantity.words },
    speaking: { itemId: prompt ? `mainline-${bookId}-${unit}-speak` : speaking?.id, title: prompt ? `${current.title} · 口语` : speaking?.titleFr, prompt: prompt?.speak ?? speaking?.questionFr, speakingSeconds: quantity.speakingSeconds },
  }
}
export function currentForSession(session: SessionSelection | undefined, books: Textbook[], records: LearnRecords): UnitProgress | undefined {
  const book = books.find((b) => b.id === session?.sourceRef.id)
  const unit = book?.units.find((u) => String(u.unit) === session?.sourceRef.unit)
  return book && unit ? unitProgress(book, unit, books, records, BANK) : undefined
}
export const taskUrl = (task: CoreTask) => {
  const params = new URLSearchParams({ activity: task.activityId, book: task.sourceRef.id, unit: task.sourceRef.unit ?? '' })
  if (task.kind === 'textbook-listening') return textbookListeningUrl(task.bookId!, task.media[0].id, { mode: 'today', ...Object.fromEntries(params) })
  if (task.kind === 'relisten') params.set('relisten', task.media[0].id)
  if (task.kind === 'textbook' || task.kind === 'relisten') return task.pages[0] ? `/library/textbooks/${task.bookId}/${task.pages[0].key}?${params}&from=today` : `/library/textbooks/${task.sourceRef.id}`
  if (task.kind === 'grammar') return `/session?source=today&${params}`
  if (task.kind === 'quiz' || task.kind === 'quiz-review') return `/session?source=${task.kind}&${params}`
  if (task.kind === 'listening') return `/listening?mode=today&source=${task.sourceId}&${params}`
  if (task.kind === 'reading') return `/library/literature/${task.itemId}?source=today&${params}`
  if (task.kind === 'writing' || task.kind === 'speaking') return `/${task.kind}?mode=today&${params}`
  if (task.kind === 'retell') return `/retell?${params}&from=today`
  return `/fluency?mode=conjugation&${params}&from=today`
}
export const taskNames = { input: '输入', focus: '语言聚焦', output: '输出', fluency: '流利度' }
export function taskDescription(task: CoreTask, reviewLevels: string[] = []) {
  if (task.kind === 'textbook-listening') return `本单元盲听一段 · ${task.media[0]?.title ?? `音轨 ${task.media[0]?.piste ?? ''}`}`
  if (task.kind === 'quiz') return `单元测验 · ${task.count} 题`
  if (task.kind === 'quiz-review') return `复习测验错题 ${task.itemIds.length} 道`
  if (task.kind === 'textbook') return `读 ${task.pages.map((p) => `p.${p.page}`).join('、')}${task.media.length ? ` · 听 ${task.media.map((m) => m.piste ? `音轨 ${m.piste}` : m.title ?? m.id).join('、')}` : ''}`
  if (task.kind === 'grammar') {
    const rotated = Object.keys(task.rotations ?? {}).length
    const otherLevels = [...new Set(reviewLevels)].filter((level) => level !== levelOf(task.sourceRef.id)).sort()
    const words = task.reviewIds.filter((id) => id.startsWith('w-')).length
    const including = [...otherLevels.length ? [otherLevels.join('、')] : [], ...words ? [`查过的词 ${words} 个`] : []]
    return `这一轮：本单元 ${task.itemIds.length} 题 · 到期复习 ${task.reviewIds.length} 题${including.length ? `（含 ${including.join('，')}）` : ''}${rotated ? `（其中 ${rotated} 题换了题型）` : ''}${task.pages.length ? ` · La fabrique ${task.pages.map((p) => `p.${p.page}`).join('、')}` : ''}`
  }
  if (task.kind === 'relisten') return `重听本单元音频 · ${task.media[0]?.piste ? `音轨 ${task.media[0].piste}` : task.media[0]?.title ?? ''} · 听到 80%`
  if (task.kind === 'writing') return `写 ${task.words} 词 · ${task.title ?? ''}`
  if (task.kind === 'speaking') return `说 ${task.speakingSeconds} 秒 · ${task.title ?? ''}`
  if (task.kind === 'conjugation') return `变位速答 ${task.count} 题 · ${task.chunkIds?.length ? `语块 ${task.chunkIds.length} 个` : '1 轮'}`
  if (task.kind === 'retell') return `本单元音频 4/3/2 复述 · ${task.media[0]?.title ?? `音轨 ${task.media[0]?.piste ?? ''}`}`
  if (task.kind === 'reading') return `精读《${task.title ?? ''}》第 ${task.from}–${task.to} 段`
  if (task.kind === 'listening') return `RFI 1 段 · ${task.title ?? ''}`
  return task.reason ?? '材料尚未准备好。'
}
export { levelOf }

export function exerciseSummary(items: { exerciseKind: string; source?: string; sourceRef?: { kind: string } }[]) {
  const counts = new Map<string, number>()
  for (const item of items) {
    const name = item.sourceRef?.kind === 'acfle' || item.source === 'acfle' ? 'ac-fle'
      : item.sourceRef?.kind === 'book' || item.source === 'books' || item.source === 'book' ? '练习书'
        : item.exerciseKind === 'conjugation' ? '变位' : item.exerciseKind === 'grammar' ? '语法' : '题库'
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return counts.size ? `本单元题库：${[...counts].map(([name, count]) => `${name} ${count} 题`).join(' · ')}` : '本单元尚无可用练习，等待题库接入。'
}

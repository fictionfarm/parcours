import type { Exam, ExamItem, SectionCode } from './types'
import { sectionNames } from './types'

export const audienceNames: Record<string, string> = { tp: '成人', junior: '青少年', prim: '少儿', pro: '职业' }
export const examNumber = (exam: Exam) => Number(exam.id.match(/-sujet-(\d+)(?:-|$)/u)?.[1] ?? exam.title.match(/样题\s*(\d+)/u)?.[1] ?? NaN)
export const examTitle = (exam: Exam) => exam.category !== 'prep-book' && Number.isFinite(examNumber(exam)) ? `样题 ${examNumber(exam)} · ${audienceNames[exam.audience] ?? exam.audience}` : exam.title
export const examSectionTitle = (exam: Exam, section: SectionCode) => exam.category === 'prep-book' ? exam.title : `${exam.title} · ${sectionNames[section]}`
export const prepItemLabel = (item: Pick<ExamItem, 'exercise' | 'number'>) => item.number === '整组' ? `活动 ${item.exercise} · 整组` : `活动 ${item.exercise} 第 ${item.number} 题`
export const prepSelfLabel = (item: Pick<ExamItem, 'exercise' | 'number'>) => item.number === '整组' ? `活动 ${item.exercise} 整组自评分` : `${prepItemLabel(item)}自评分`

const AUDIENCE_ORDER = Object.keys(audienceNames)
const audienceRank = (exam: Exam) => { const rank = AUDIENCE_ORDER.indexOf(exam.audience); return rank < 0 ? AUDIENCE_ORDER.length : rank }
/** Materials never enter the paper list. Papers read in subject order (样题 1, 2, 3 … 17, by the subject
    number, not the CEFR digit), then by audience; papers without a number follow, by id. */
export function examEntries(exams: Exam[], level: string, audience: string, group: string) {
  const number = (exam: Exam) => { const value = examNumber(exam); return Number.isFinite(value) ? value : Infinity }
  return exams.filter((exam) => exam.level === level && (audience === 'all' || exam.audience === audience)
    && (exam.category ?? 'paper') === group)
    .sort((a, b) => (number(a) === number(b) ? 0 : number(a) < number(b) ? -1 : 1)
      || audienceRank(a) - audienceRank(b)
      || a.id.localeCompare(b.id, 'fr', { numeric: true }))
}

/** 6 rows fit in the 1440×900 catalogue after the header and both filter bars. */
export const EXAM_ROW_HEIGHT = 80

// Answer keys cross out unused matching alternatives with a run of x; whole-exercise references keep that text.
export const readableReference = (text: string) => text.replace(/(?<![\p{L}\p{N}])[xX]{3,}(?:[ \t]+[xX]{2,})*(?![\p{L}\p{N}])/gu, '不对应任何情境')

/** How an answer option reads on the card and in the result: true/false are stored values, not words. */
export const optionLabel = (option: string) => ({ none: '不对应任何情境', true: '是 / Vrai', false: '否 / Faux' }[option] ?? option)
/** A submitted answer as the learner chose it; a justified true/false keeps its reason after the choice. */
export const responseLabel = (item: Pick<ExamItem, 'type'>, response: string) => {
  if (item.type !== 'boolean' && item.type !== 'judgement') return response
  const [choice, ...reason] = response.split('\n')
  const text = reason.join('\n').trim()
  return `${optionLabel(choice)}${text ? `；理由：${text}` : ''}`
}

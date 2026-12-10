import { useNavigate } from 'react-router-dom'
import { Segmented } from '../ui/Segmented'

/* 练习 › 考试与参考 holds three things side by side: the sample papers and the two reference tables.
   Each is its own address; this is the switch between them, at the left of each page's top row. */
const PARTS = [['/exams', '考试样题'], ['/verbs', '动词表'], ['/tenses', '时态表']] as const
export type ReferencePart = typeof PARTS[number][0]

export function ReferenceTabs({ at }: { at: ReferencePart }) {
  const navigate = useNavigate()
  return <Segmented label="考试与参考" items={PARTS} value={at} onChange={(to) => { if (to !== at) void navigate(to) }} />
}

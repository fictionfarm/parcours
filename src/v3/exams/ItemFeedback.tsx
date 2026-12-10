import { readableReference, responseLabel } from './presentation'
import type { ExamResultItem } from './types'

/** Answer-only metadata is available after submission, never on the answer card. */
export function ItemFeedback({ item }: { item: ExamResultItem }) {
  const unmatched = item.type === 'matching' && item.placeholder && item.answer === 'none'
  const matchesNone = item.response === 'none'
  const response = item.response === 'none' ? '不对应任何情境' : item.response ? responseLabel(item, item.response) : '未作答'
  const reference = readableReference(item.reference)
  return <>
    <p>你的作答：{response}</p>
    {unmatched ? <>
      <p>这一项不对应任何情境 · 不计分</p>
      <p className={matchesNone ? 'exam6-correct' : 'error3'}>{matchesNone ? '判断正确' : item.response ? `你选了情境 ${item.response}，这一项不对应任何情境` : '未作答，这一项不对应任何情境'}</p>
    </> : item.auto && <p className={item.correct ? 'exam6-correct' : 'error3'}>{item.correct ? '正确' : '错误'} · {item.points ? `${item.awarded}/${item.points} 分` : '不计分'}</p>}
    <p lang={unmatched ? undefined : 'fr'}>{item.auto || unmatched ? '官方答案' : '参考答案'}：{unmatched ? '不对应任何情境' : (reference === 'true' || reference === 'false' ? responseLabel(item, reference) : reference) || '请看官方答案页'}</p>
  </>
}

import { RETELL_LABELS, type ListeningPoint, type ListeningRetellFeedback } from '../learn/listening'
import type { ListeningRetell } from '../learn/types'

export function ListeningRetellResult({ retell, feedback, points, pending, error, retryDisabled, onRetry, onLocate }: {
  retell?: ListeningRetell; feedback?: ListeningRetellFeedback; points: ListeningPoint[]; pending: boolean; error?: string
  retryDisabled?: boolean; onRetry?: () => void; onLocate: (evidence: string) => void
}) {
  return <section aria-label="复述反馈">
    <h2>复述</h2>
    {!retell ? <p>这条记录没有复述信息。</p> : retell.mode === 'skipped' ? <p>已跳过复述，本次没有复述反馈。</p> : <>
      <p lang="fr" className="speaking3-text">{retell.text}</p>
      {pending && <p role="status">正在对照复述要点，其余答题结果已可查看。</p>}
      {!points.length && <p>{onRetry ? '没有已核对的原文要点，本次只保存复述文字。' : '没有可显示的原文要点。'}</p>}
      {error && <div role="alert"><p className="error3">{error} 其余答题结果不受影响。</p>
        {onRetry && <button type="button" className="btn3" disabled={retryDisabled} onClick={onRetry}>重试复述反馈</button>}</div>}
      {!feedback && retell.points && <p>{Object.entries(RETELL_LABELS).map(([key, label]) => `${label} ${retell.points![key as keyof typeof RETELL_LABELS]}`).join(' · ')}</p>}
      {feedback && <>
        <p role="status">{Object.entries(RETELL_LABELS).map(([key, label]) => `${label} ${feedback.points[key as keyof typeof RETELL_LABELS]}`).join(' · ')}</p>
        {feedback.warnings.map((warning, i) => <p key={i} className="note3">{warning}</p>)}
        <ol className="listening3-results">
          {points.map((point) => {
            const item = feedback.items.find((value) => value.pointId === point.id)
            return item && <li key={point.id}>
              <p>{RETELL_LABELS[item.status]} · {point.summaryZh}</p>
              {item.quote && <blockquote lang="fr">{item.quote}</blockquote>}
              {item.explanationZh && <p>{item.explanationZh}</p>}
              {point.evidence.map((quote, i) => <button key={i} type="button" className="btn3 quiet" onClick={() => onLocate(quote)}>
                定位原文依据{point.evidence.length > 1 ? ` ${i + 1}` : ''}
              </button>)}
            </li>
          })}
        </ol>
      </>}
    </>}
  </section>
}

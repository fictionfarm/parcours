import type { DebateStructure } from '../learn/types'

export function DebateFeedback({ structure }: { structure: DebateStructure }) {
  return <div className="speaking3-structure">
    <p>立场：{structure.position ? '已表明' : '还没有明确表明'}</p>
    {structure.positionFr && <p className="speaking3-quote" lang="fr">{structure.positionFr}</p>}
    <h3>论点</h3>
    {structure.arguments.length ? <ol>{structure.arguments.map((argument, index) => <li key={index}>
      <p>{argument.summaryZh} · {argument.hasExample ? '有例子' : '还没有例子'}</p>
      {argument.evidenceFr && <p className="speaking3-quote" lang="fr">{argument.evidenceFr}</p>}
    </li>)}</ol> : <p className="note3">还没有明确的论点。</p>}
    <p>结论：{structure.conclusion ? '有' : '还没有'}</p>
    <p>衔接词：{structure.connecteurs.length ? <span lang="fr">{structure.connecteurs.join(' · ')}</span> : '还没有'}</p>
    <p>{structure.adviceZh}</p>
    <p className="note3">结构检查由 AI 生成，可能有错。</p>
  </div>
}

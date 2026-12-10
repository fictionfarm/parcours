import { Fragment, type ReactNode } from 'react'
import { Workspace } from '../ui/Workspace'
import { CORRECTION_LABELS, repeatedCorrection } from '../learn/writing'
import { correctionRanges } from '../../../server/writingText.mjs'
import type { WritingCorrection, WritingRecord, WritingStructure } from '../learn/types'

/** Split on all range boundaries so overlapping errors do not duplicate or lose source text. */
export function MarkedWriting({ text, corrections }: { text: string; corrections: WritingCorrection[] }) {
  const ranges = correctionRanges(text, corrections)
  const boundaries = [...new Set([0, text.length, ...ranges.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b)
  return <p className="writing3-text" lang="fr">{boundaries.slice(0, -1).map((start, index) => {
    const active = ranges.filter((range) => range.start <= start && range.end > start)
    const part = text.slice(start, boundaries[index + 1])
    return <Fragment key={start}>
      {ranges.filter((range) => range.start === start).map((range) => <sup className="writing3-number" key={range.index} aria-label={`修改 ${range.index + 1}`}>{range.index + 1}</sup>)}
      {active.length ? <mark>{part}</mark> : part}
    </Fragment>
  })}</p>
}

export function WritingFeedback({ text, corrections, structure, correctedText, daily, history = [], choices, onChoose, disabled = false, footer }: {
  text: string; corrections: WritingCorrection[]; structure: WritingStructure; correctedText?: string; daily: boolean;
  footer?: ReactNode; history?: WritingRecord[]; choices?: (boolean | undefined)[]; onChoose?: (index: number, accepted: boolean) => void; disabled?: boolean
}) {
  return <Workspace label="习作原文" asideLabel="逐条修改与结构" footer={footer} aside={<>
    <h2>逐条修改</h2>
    {corrections.length === 0 && <p className="note3">这次没有列出语言修改，可以直接保存。</p>}
    <ol className="writing3-corrections">{corrections.map((correction, index) => <li key={index}>
      <p className="writing3-change"><span className="writing3-number">{index + 1}</span> <span lang="fr">{correction.original} → {correction.corrected}</span></p>
      <p className="note3">{CORRECTION_LABELS[correction.type]}{repeatedCorrection(correction, history) && ' · 这个错又出现了'}</p>
      <p>{correction.explanationZh}</p>
      {onChoose ? <div className="row3" role="group" aria-label={`第 ${index + 1} 处修改`}>
        <button type="button" className="btn3" aria-pressed={choices?.[index] === true} disabled={disabled} onClick={() => onChoose(index, true)}>接受</button>
        <button type="button" className="btn3" aria-pressed={choices?.[index] === false} disabled={disabled} onClick={() => onChoose(index, false)}>不接受</button>
      </div> : <p className="note3">{choices?.[index] ? '已接受' : '未接受'}</p>}
    </li>)}</ol>
    <section className="writing3-structure" aria-label="结构检查">
      <h2>结构检查</h2>
      <dl>
        <div><dt>提出问题</dt><dd>{daily ? '一段仿写不要求' : structure.problematique ? '有' : '没有'}</dd></div>
        <div><dt>论点</dt><dd>{structure.arguments} 个</dd></div>
        <div><dt>具体例子</dt><dd>{structure.exemples ? '有' : '没有'}</dd></div>
        <div><dt>衔接语块</dt><dd>{structure.connecteurs.length ? <span lang="fr">{structure.connecteurs.join(' · ')}</span> : '没有'}</dd></div>
        <div><dt>结论</dt><dd>{daily ? '一段仿写不要求' : structure.conclusion ? '有' : '没有'}</dd></div>
      </dl>
      <p>{structure.adviceZh}</p>
    </section>
    {correctedText && <details className="writing3-details"><summary className="btn3 quiet">改正后的全文</summary><p className="writing3-text" lang="fr">{correctedText}</p></details>}
  </>}><h2>习作原文</h2><MarkedWriting text={text} corrections={corrections} /></Workspace>
}

import { Fragment, useEffect, useRef } from 'react'
import { transcriptParts, type DictationWord } from '../learn/listening'
import { materialEvidenceRange } from './locate'
import { DottedSlice } from '../reading/DottedWords'
import { useDots } from '../reading/dottedContext'

export function RfiTranscript({ text, blindEvidence, located, dictations = [], label = '官方文稿正文' }: {
  text: string; blindEvidence: string[]; located?: { evidence: string; serial: number }; label?: string
  dictations?: { evidence: string; words: DictationWord[] }[]
}) {
  const target = useRef<HTMLSpanElement>(null)
  // Under <DottedWords> (the finished result's review) the words already kept on this Mac are dotted.
  const dots = useDots(text)
  const plain = (from: number, to: number) => <DottedSlice key={`text-${from}`} text={text} start={from} end={to} dots={dots} />
  const range = located ? materialEvidenceRange(text, located.evidence) : undefined
  useEffect(() => { if (located) target.current?.scrollIntoView({ block: 'center' }) }, [located, text])
  const annotations = dictations.flatMap((dictation) => {
    const range = materialEvidenceRange(text, dictation.evidence)
    if (!range) return []
    const tokens = [...text.slice(range.start, range.end).matchAll(/[\p{L}\p{M}\p{N}]+/gu)]
    let index = 0
    return dictation.words.flatMap((word) => {
      const token = tokens[index]
      const start = token ? range.start + token.index : range.end
      if (word.kind === 'extra') return [{ start, end: start, word }]
      index++
      return token && word.kind !== 'equal' ? [{ start, end: start + token[0].length, word }] : []
    })
  }).sort((a, b) => a.start - b.start)
  const annotated = (start: number, end: number) => {
    let offset = start
    const pieces = []
    for (const [index, entry] of annotations.entries()) {
      if (entry.start < start || entry.start >= end && !(entry.start === text.length && end === text.length)) continue
      if (entry.start > offset) pieces.push(plain(offset, entry.start))
      const label = entry.word.kind === 'extra' ? `多写：${entry.word.actual}` : entry.word.kind === 'missing' ? `漏写：${entry.word.expected}` : `写错：${entry.word.actual}，原文为 ${entry.word.expected}`
      pieces.push(<span key={`${start}:${index}`} role="note" className={`listening5-source-word is-${entry.word.kind}`} data-dictation-status={entry.word.kind} title={label} aria-label={label}>
        {entry.word.kind === 'extra' ? <sup>〔多写 {entry.word.actual}〕</sup> : text.slice(entry.start, Math.min(entry.end, end))}
      </span>)
      offset = Math.min(entry.end, end)
    }
    if (offset < end) pieces.push(plain(offset, end))
    return pieces
  }
  const parts: { text: string; marked: boolean; numbers: number[]; start: number; end: number }[] = []
  for (const part of transcriptParts(text, blindEvidence)) {
    const start = parts.at(-1)?.end ?? 0
    parts.push({ ...part, start, end: start + part.text.length })
  }
  const render = (start: number, end: number) => parts.filter((part) => part.end > start && part.start < end).map((part) => {
    const content = annotated(Math.max(start, part.start), Math.min(end, part.end))
    return part.marked ? <Fragment key={part.start}>{start <= part.start && <sup className="listening3-evidence-number" title={`第 ${part.numbers.join('、')} 题`}>{part.numbers.join('、')}</sup>}
      <mark data-question-numbers={part.numbers.join(',')}>{content}</mark></Fragment> : <Fragment key={part.start}>{content}</Fragment>
  })
  return <><article lang="fr" aria-label={label}><p>{range ? <>{render(0, range.start)}<span ref={target} className="material5-rfi-evidence">{render(range.start, range.end)}</span>{render(range.end, text.length)}</> : render(0, text.length)}</p></article>
    {located && !range && <p role="status" className="note3">当前文稿找不到这句依据，文稿可能已更新，请重新读取或出题。</p>}</>
}

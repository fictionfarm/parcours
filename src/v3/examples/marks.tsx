import { Fragment, useEffect, useRef, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Example } from '@/learn/examples.mjs'
import { sourceKey, type SourceRef } from '@/learn/sourceRef.mjs'
import { anchorRange } from './anchors'

export interface TextRange { start: number; end: number; key: string }

/** A text with its collected examples marked. `dots` are further ranges (words with a note) that
    `dot` wraps; an example's mark runs through them. */
export function ExampleText({ text, sourceRef, examples, dots = [], dot }: {
  text: string; sourceRef?: SourceRef; examples: Example[]; dots?: TextRange[]; dot?: (range: TextRange, children: ReactNode) => ReactNode
}) {
  if (!sourceRef && dots.length === 0) return text
  const marks = !sourceRef ? [] : examples.filter((e) => e.collected && sourceKey(e.sourceRef) === sourceKey(sourceRef))
    .flatMap((example) => { const range = anchorRange(text, example.anchor); return range ? [{ ...range, example }] : [] })
  const stops = [...new Set([0, text.length, ...marks.flatMap(({ start, end }) => [start, end]), ...dots.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b)
  const out: ReactNode[] = []
  let held: { range: TextRange; parts: ReactNode[] } | undefined
  stops.slice(0, -1).forEach((start, index) => {
    const end = stops[index + 1]
    const active = marks.filter((m) => m.start <= start && m.end >= end)
    const className = ['example3-mark', ...new Set(active.map((m) => `is-${m.example.style}`))].join(' ')
    const part = active.length ? <span key={start} className={className} data-example-id={active.map((m) => m.example.exampleId).join(' ')}>{text.slice(start, end)}</span>
      : <Fragment key={start}>{text.slice(start, end)}</Fragment>
    const range = dot && dots.find((d) => d.start <= start && d.end >= end)
    if (held && held.range !== range) { out.push(dot!(held.range, held.parts)); held = undefined }
    if (!range) out.push(part)
    else if (held) held.parts.push(part)
    else held = { range, parts: [part] }
  })
  if (held) out.push(dot!(held.range, held.parts))
  return out
}
/** Mount after the reader content exists; scroll once without changing reading progress. */
export function ExampleLocation() {
  const [params] = useSearchParams()
  const paragraph = params.get('paragraph')
  const marker = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (paragraph === null || !/^\d+$/u.test(paragraph)) return
    const target = marker.current?.closest('article')?.querySelector<HTMLElement>(`[data-paragraph="${paragraph}"]`)
    target?.scrollIntoView({ block: 'center' })
    target?.focus({ preventScroll: true })
  }, [paragraph])
  return <span ref={marker} hidden />
}

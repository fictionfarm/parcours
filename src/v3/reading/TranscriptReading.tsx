import { useRef, type ComponentProps } from 'react'
import type { SourceRef } from '@/learn/sourceRef.mjs'
import { RfiTranscript } from '../materials/RfiTranscript'
import { ReadingTools } from './ReadingTools'
import { DottedWords } from './DottedWords'

/** Only completed listening results mount this opt-in body. */
export function TranscriptReading({
  source,
  ...props
}: ComponentProps<typeof RfiTranscript> & { source?: SourceRef }) {
  const root = useRef<HTMLElement>(null)
  return (
    <section
      tabIndex={0}
      data-transcript-reading
      ref={root}
      data-source-kind={source?.kind ?? 'rfi'}
      data-source-id={source?.id ?? 'transcript'}
      data-source-label={source?.label ?? '听力原文'}
    >
      <ReadingTools root={root} />
      <DottedWords><RfiTranscript {...props} /></DottedWords>
    </section>
  )
}

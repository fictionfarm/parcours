import type { ReactNode } from 'react'
import { blocks, CJK, CJK_RUNS, looksFrench, strip } from './french'

/* The least formatting a reply needs: paragraphs, line breaks, « - » and « 1. » lists, **bold**.
   French is marked lang="fr" so the app-wide selection tools (划词翻译) read it as French:
   a block that is all French gets it on the block, French runs inside Chinese get a span. */

/** Marks the French runs of one piece of text that also holds Chinese. */
function marked(text: string, key: string): ReactNode[] {
  if (!CJK.test(text)) return [text]
  return text.split(CJK_RUNS).filter(Boolean).map((run, index) => {
    const id = `${key}-${index}`
    if (CJK.test(run)) return <span key={id}>{run}</span>
    const trimmed = run.replace(/^[\s:：,，.。;；()（）"“”«»'-]+|[\s:：,，;；()（）"“”«»'-]+$/gu, '')
    return looksFrench(trimmed) ? <span key={id} lang="fr">{run}</span> : <span key={id}>{run}</span>
  })
}

/** One line: **bold** is found first, over the whole line, so its stars never land in different runs;
    then, unless the block is all French (it carries lang="fr"), the French runs in each piece are marked. */
function line(text: string, key: string, blockFrench: boolean): ReactNode[] {
  return text.split(/(\*\*[^*\n]+?\*\*)/u).filter(Boolean).map((part, index) => {
    const id = `${key}-${index}`
    const bold = part.length > 4 && part.startsWith('**') && part.endsWith('**')
    const body = bold ? part.slice(2, -2) : part
    const content = blockFrench ? body : marked(body, id)
    if (bold) return <strong key={id} lang={!blockFrench && !CJK.test(body) && looksFrench(body) ? 'fr' : undefined}>{CJK.test(body) ? content : body}</strong>
    return <span key={id}>{content}</span>
  })
}

/** A message's text as blocks: what the learner typed and the model's reply both go through here. */
export function MessageText({ text }: { text: string }) {
  return <>{blocks(text).map((block, index) => {
    const key = `b${index}`
    if (block.kind === 'p') {
      const french = looksFrench(strip(block.lines.join(' ')))
      return <p key={key} lang={french ? 'fr' : undefined}>{block.lines.map((entry, at) => <span key={at}>{at > 0 && <br />}{line(entry, `${key}-${at}`, french)}</span>)}</p>
    }
    const items = block.items.map((entry, at) => {
      const french = looksFrench(strip(entry))
      return <li key={at} lang={french ? 'fr' : undefined}>{line(entry, `${key}-${at}`, french)}</li>
    })
    return block.kind === 'ol' ? <ol key={key} start={block.start && block.start !== 1 ? block.start : undefined}>{items}</ol> : <ul key={key}>{items}</ul>
  })}</>
}

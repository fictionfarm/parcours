import type { MaterialPosition } from './types'

/** Match the server's quote normalization and keep offsets in the displayed transcript. */
export function materialEvidenceRange(text: string, evidence: string) {
  let normalized = ''
  const spans: [number, number][] = []
  for (const match of text.matchAll(/\s+|[^\s\p{M}]\p{M}*|\p{M}+/gu)) {
    const part = /^\s/u.test(match[0]) ? ' ' : match[0].normalize('NFC').replace(/['ʼ]/gu, '’')
    normalized += part
    for (let i = 0; i < part.length; i++) spans.push([match.index, match.index + match[0].length])
  }
  const wanted = evidence.normalize('NFC').replace(/['ʼ]/gu, '’').replace(/\s+/gu, ' ').trim()
  const at = wanted ? normalized.indexOf(wanted) : -1
  return at < 0 ? undefined : { start: spans[at][0], end: spans[at + wanted.length - 1][1] }
}

/** Highlight the source paragraph/page, without rewriting the reader's text or saved examples.
 * Focus stays on the practice control: moving it into the reader made Tab walk every later paragraph. */
export function locateMaterialEvidence(root: HTMLElement | null, position: MaterialPosition, evidence?: string) {
  root?.querySelectorAll('.material5-located').forEach((element) => element.classList.remove('material5-located'))
  const normalize = (value: string) => value.normalize('NFC').replace(/['ʼ]/gu, '’').replace(/\s+/gu, ' ').trim()
  const matching = evidence ? [...(root?.querySelectorAll<HTMLElement>('.reading3-paragraph') ?? [])]
    .find((element) => normalize(element.querySelector('p')?.textContent ?? '').includes(normalize(evidence))) : undefined
  const target = matching ?? root?.querySelector<HTMLElement>(position.paragraph
    ? `[data-reading-number="${position.paragraph}"]` : `[data-material-page="${position.page}"]`)
  if (!target) return
  target.classList.add('material5-located')
  target.scrollIntoView({ block: 'center' })
}

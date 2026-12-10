import type { CSSProperties } from 'react'

/* Covers are drawn from the title, never taken from the material. A book is a paper cover in a
   muted tone: the author on top, the title in the middle, a short rule at the foot. A magazine is
   a full-colour issue: the number on top, the title at the foot. The same id always gets the same
   tone. Styles: .rd-cover in src/v3/pages/pages7.css. Used by 今天's widgets and the shelves. */
const COVER_TONES = ['#c9b6a5', '#a9b6a1', '#b5a8ba', '#a7b5c0', '#c3a69d', '#bab38f', '#a2b2ae'] as const
function tone(id: string) {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return hash % COVER_TONES.length
}
/** `monogram`: 书库 only (LibraryParts.tsx), a few letters its row-size cover shows instead of the face. */
export function Cover({ id, title, line, kind, monogram }: { id: string; title: string; line?: string; kind: 'book' | 'magazine'; monogram?: string }) {
  const at = tone(id)
  return <span className="rd-cover" data-kind={kind} data-tone={at} style={{ '--cover': COVER_TONES[at] } as CSSProperties} aria-hidden="true">
    {/* The face carries the padding: cqw resolves against the cover only for its descendants. */}
    <span className="rd-cover-face">
      {line && <span className="rd-cover-line">{line}</span>}
      <span className="rd-cover-title" lang="fr">{title}</span>
      {kind === 'book' && <span className="rd-cover-mark" />}
    </span>
    {monogram && <span className="rd-cover-monogram" lang="fr">{monogram}</span>}
  </span>
}

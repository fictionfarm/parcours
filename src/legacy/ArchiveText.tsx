import { useState } from 'react'

import { splitTextPages } from '@/legacy/textPaging'

type PagedTextProps = { text: string; label: string; budget?: number; lineBreakWeight?: number; lang?: string; as?: 'p' | 'h2'; initialPage?: number; page?: number; onPageChange?: (page: number) => void; disabled?: boolean; continuous?: boolean }

function TextSequence({ text, label, budget, lineBreakWeight, lang, as: TextElement = 'p', initialPage = 0, page: controlledPage, onPageChange, disabled = false }: PagedTextProps) {
  const pages = splitTextPages(text, budget, lineBreakWeight)
  const [index, setIndex] = useState(initialPage)
  const requested = controlledPage ?? index
  const page = Math.max(0, Math.min(Number.isSafeInteger(requested) ? requested : 0, pages.length - 1))
  const navigate = (next: number) => { setIndex(next); onPageChange?.(next) }
  return (
    <div className="paged-text">
      <TextElement lang={lang}>{pages[page]}</TextElement>
      {pages.length > 1 ? <nav aria-label={`${label}分页`}>
        <button type="button" aria-label={`${label}上一段`} disabled={disabled || page === 0} onClick={() => navigate(page - 1)}>←</button>
        <span aria-live="polite">{page + 1} / {pages.length}</span>
        <button type="button" aria-label={`${label}下一段`} disabled={disabled || page === pages.length - 1} onClick={() => navigate(page + 1)}>→</button>
      </nav> : null}
    </div>
  )
}

export function PagedText(props: PagedTextProps) {
  if (props.continuous) {
    const TextElement = props.as ?? 'p'
    return <div className="paged-text reading-text" role="region" aria-label={props.label} tabIndex={0}><TextElement lang={props.lang}>{props.text}</TextElement></div>
  }
  return <TextSequence key={props.text} {...props} />
}


export function StudyPages({ page, count, onChange, label = '分页' }: { page: number; count: number; onChange: (page: number) => void; label?: string }) {
  return <nav className="study-pages" aria-label={label}>
    <button type="button" disabled={page <= 0} onClick={() => onChange(page - 1)}>上一页</button>
    <span>{page + 1} / {Math.max(1, count)}</span>
    <button type="button" disabled={page >= count - 1} onClick={() => onChange(page + 1)}>下一页</button>
  </nav>
}

export function PagedStudyText({ text, lang, size = 480 }: { text: string; lang?: string; size?: number }) {
  return <div className="study-paged-text"><PagedText text={text} lang={lang} budget={size} label="正文" /></div>
}

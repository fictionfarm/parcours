import { pageParagraphs } from '@/features/seance/readingParagraphs'
import { ReadingParagraph } from '../reading/Paragraph'

export interface ArticleSpread { page: number; text: string; standfirst?: string }

/** An article's pages as running paragraphs, numbered across the pages (a standfirst counts as one).
    Shared by the 电影手册 reader and 书库's imported magazines, so both number paragraphs the same way.
    `pageImage` (电影手册 only): show each page's image instead of its text. */
export function ArticleSpreads({ spreads, pageImage }: { spreads: ArticleSpread[]; pageImage?: (page: number) => string }) {
  const paragraphs = pageParagraphs(spreads.map((spread) => spread.text))
  const before = (index: number) => spreads.slice(0, index).reduce((sum, previous, i) => sum + paragraphs[i].length + Number(Boolean(previous.standfirst)), 0)
  return <>{spreads.map((spread, index) => (
    <section key={`${spread.page}-${index}`} className="reader-page" data-material-page={spread.page} tabIndex={-1} aria-label={`第 ${spread.page} 页`}>
      <span className="reader-folio" aria-hidden="true">p. {spread.page}</span>
      {pageImage
        ? <img src={pageImage(spread.page)} alt={`原刊第 ${spread.page} 页`} loading="lazy" />
        : <>
            {spread.standfirst && <ReadingParagraph text={spread.standfirst} number={before(index) + 1} className="reader-standfirst" />}
            {paragraphs[index].map((paragraph, position) => <ReadingParagraph key={position} text={paragraph} number={before(index) + Number(Boolean(spread.standfirst)) + position + 1} />)}
          </>}
    </section>
  ))}</>
}

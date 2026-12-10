import { useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { clip } from './clip'
import { conjugate, isKnownVerb, PERSONS } from '@/learn/conjugation.mjs'
import type { Example } from '@/learn/examples.mjs'
import { sourceKey, sourceLabel, type SourceRef } from '@/learn/sourceRef.mjs'
import type { WordRecord } from '@/learn/words.mjs'
import { wordReviewStatus, type WordReview } from '@/learn/wordReviews.mjs'
import { overridesApi, wordsApi } from '../api'
import { ExampleText, type TextRange } from '../examples/marks'
import { RecordsContext } from '../learn/recordsContext'
import { localDate } from '../learn/schedule'
import { wordReviewNote } from '../learn/wordReviews'
import { useSpeech } from '../ui/useSpeech'
import { WordPopover } from '../ui/WordPopover'
import { errorMessage, useWords } from '../words/hooks'
import { isConjugatableVocabularyVerb } from '../words/presentation'
import { conjugationSpeech } from '../words/speechText'
import { buildDotted } from './dotted'
import { DottedContext, useDots } from './dottedContext'
import { askTranslation } from './readingEvents'
import { readElement, type SelectionPayload } from './selection'

/* The words of a text that are already in the vocabulary library carry a dotted line. A click
   opens what is kept for the word, where the word is. Nothing here asks a model: the card is
   built from the stored word, and a translation in context is asked only by its own button. */

const GENDER: Record<string, string> = { m: '阳性', f: '阴性', 'm/f': '阴阳同形' }
const PERSON_LABEL: Record<string, string> = { il: 'il / elle / on', ils: 'ils / elles' }
type Kept = { word: WordRecord; review?: WordReview } | { word?: undefined; review: WordReview }
interface Shown { key: string; entry: Kept; element: HTMLElement; anchor: DOMRect; place?: SelectionPayload }


/** `noModel`: a page whose text never goes to a model (Édito); the card then offers no translation in context. */
export function DottedWords({ children, noModel = false }: { children: ReactNode; noModel?: boolean }) {
  const { words } = useWords()
  const reviews = useContext(RecordsContext)?.records?.wordReviews
  // Words in review come first: their dictionary form and the form they were met in. Then the rest of the library.
  const kept = useMemo(() => {
    const byKey = new Map<string, Kept>()
    const library = new Map((words ?? []).map((word) => [word.id, word]))
    for (const review of reviews ?? []) {
      const word = library.get(review.wordId)
      byKey.set(word ? word.id : `review:${review.itemId}`, word ? { word, review } : { review })
    }
    for (const word of words ?? []) if (!byKey.has(word.id)) byKey.set(word.id, { word })
    return byKey
  }, [words, reviews])
  const index = useMemo(() => buildDotted([...kept].flatMap(([key, entry]) => entry.word?.kind === 'zh' ? [] : [{ key,
    lemma: entry.review?.lemma ?? entry.word!.lemma,
    forms: [...(entry.review?.sentence ? [entry.review.sentence.form] : []), ...(entry.word ? [entry.word.lemma, ...entry.word.forms.map((form) => form.form)] : [])],
    verb: entry.word ? isConjugatableVocabularyVerb(entry.word) : /动词|verbe/u.test(entry.review.partOfSpeech) }])), [kept])
  const [shown, setShown] = useState<Shown>()
  // A click on the word that is open closes its card (the card's own outside-click) and must not reopen it.
  const closed = useRef<{ key: string; at: number } | undefined>(undefined)
  const open = useCallback((key: string, element: HTMLElement) => {
    const entry = kept.get(key)
    if (!entry || closed.current?.key === key && performance.now() - closed.current.at < 350) return
    // Where the word stands (its sentence, its source, whether the text was recognised), read from the page as a selection of it would be.
    setShown({ key, entry, element, anchor: element.getBoundingClientRect(), place: readElement(element) })
  }, [kept])
  const close = useCallback(() => setShown((current) => { if (current) closed.current = { key: current.key, at: performance.now() }; return undefined }), [])
  const value = useMemo(() => ({ index, open }), [index, open])
  return <DottedContext.Provider value={value}>
    {children}
    {shown && <WordCard key={shown.key} shown={shown} reviews={reviews} noModel={noModel} close={close} />}
  </DottedContext.Provider>
}

/** The card of the word that was clicked: its note, or its present tense in the same place; whether it is in the library; for recognised text, a way to put a misread word right. */
function WordCard({ shown, reviews, noModel, close }: { shown: Shown; reviews: WordReview[] | undefined; noModel: boolean; close: () => void }) {
  const { entry, place } = shown
  const today = localDate(new Date())
  const [forms, setForms] = useState(false)
  const [adding, setAdding] = useState<'idle' | 'busy' | 'done'>('idle')
  const [addError, setAddError] = useState('')
  const note = entry.word ? (() => {
    const word = entry.word, met = word.forms.find((form) => form.context.trim())
    return { word: word.lemma, ipa: word.ipa || undefined, meaningZh: word.meaningZh || undefined,
      partOfSpeech: [word.partOfSpeech, GENDER[word.gender]].filter(Boolean).join(' · ') || undefined,
      quote: met ? clip(met.context) : undefined,
      status: wordReviewNote(wordReviewStatus(word, reviews, today), today) }
  })() : { word: entry.review.lemma, meaningZh: entry.review.meaningZh || undefined, partOfSpeech: entry.review.partOfSpeech || undefined,
    quote: entry.review.sentence ? clip(`${entry.review.sentence.before}${entry.review.sentence.form}${entry.review.sentence.after}`) : undefined,
    status: wordReviewNote({ lookups: entry.review.lookups, state: entry.review.availableOn <= today ? 'entered' : 'later', availableOn: entry.review.availableOn }, today) ?? '已进复习' }
  const verb = entry.word ? (isConjugatableVocabularyVerb(entry.word) ? entry.word.lemma : undefined)
    : /动词|verbe/u.test(entry.review.partOfSpeech) && isKnownVerb(entry.review.lemma) ? entry.review.lemma : undefined
  // A word in review that is no longer in the library can be put back: one more lookup on record, then the word itself.
  const add = async () => {
    const review = entry.review
    if (entry.word || !review || adding !== 'idle') return
    setAdding('busy'); setAddError('')
    const form = place?.text ?? review.sentence?.form ?? review.lemma
    const context = place?.sentence ?? (review.sentence ? `${review.sentence.before}${review.sentence.form}${review.sentence.after}`.trim() : '')
    const from = place ? { source: sourceLabel(place.sourceRef), sourceRef: place.sourceRef } : { source: '' }
    try {
      // A lookup that is not recorded must not get in the way of keeping the word.
      await wordsApi.lookup({ lemma: review.lemma, form, context, ...from, partOfSpeech: review.partOfSpeech, meaningZh: review.meaningZh }).catch(() => undefined)
      await wordsApi.add({ lemma: review.lemma, partOfSpeech: review.partOfSpeech, meaningZh: review.meaningZh,
        forms: context ? [{ form, context, ...from, at: new Date().toISOString() }] : [] })
      setAdding('done')
    } catch (reason) { setAddError(errorMessage(reason)); setAdding('idle') }
  }
  const recognised = place && (place.accuracy === 'ocr' || place.accuracy === 'ocr-verified') ? place : undefined
  return <WordPopover anchor={shown.anchor} close={close} note={note}
    empty={noModel ? '本机暂无释义' : '本机暂无释义，点下方「AI 语境翻译」结合当前段获取'}
    edit={recognised && <FixText key={recognised.text} place={recognised} />}
    body={forms && verb ? <PresentForms verb={verb} /> : undefined}>
    {entry.word || adding === 'done'
      ? <span className="v8-word-kept" role={adding === 'done' ? 'status' : undefined}>{adding === 'done' ? '已加入词库' : '已在词库'}</span>
      : <button type="button" className="btn3 small" disabled={adding === 'busy'} onClick={() => void add()}>{adding === 'busy' ? '正在加入…' : '加入词库'}</button>}
    {!noModel && <button type="button" className="btn3 quiet small" onClick={() => { const element = shown.element; close(); askTranslation(element) }}>AI 语境翻译</button>}
    {verb && <button type="button" className="btn3 quiet small v8-word-flip" aria-pressed={forms} onClick={() => setForms(!forms)}>{forms ? '看释义' : '看变位'}</button>}
    {addError && <p className="error3" role="alert">{addError}</p>}
  </WordPopover>
}

/** The verb's present tense, in the card: a form reads itself aloud when clicked. Computed here, nothing is fetched. */
function PresentForms({ verb }: { verb: string }) {
  const { speak } = useSpeech()
  return <dl className="v8-word-forms" aria-label={`${verb} 现在时变位`}>{PERSONS.map((person) => {
    const forms = conjugate(verb, 'présent', person)
    if (!forms.length) return null
    return <div key={person}><dt lang="fr">{PERSON_LABEL[person] ?? person}</dt>
      <dd>{forms.map((form) => <button type="button" key={form} lang="fr" aria-label={`朗读 ${form}`} onClick={() => void speak(conjugationSpeech(verb, 'présent', person, form))}>{form}</button>)}</dd></div>
  })}</dl>
}

/** Recognised text (a scanned page): the word as it was read, to put right. The correction is kept on this Mac for this place in the text; no model is asked. */
function FixText({ place }: { place: SelectionPayload }) {
  const [draft, setDraft] = useState(place.text)
  const [state, setState] = useState<{ kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string }>({ kind: 'idle' })
  const touched = useRef(false)
  useEffect(() => {
    let alive = true
    // A correction made before shows in the field.
    void overridesApi.list(sourceKey(place.sourceRef)).then((rows) => {
      const match = rows.find((row) => row.original === place.text)
      if (alive && match && !touched.current) setDraft(match.text)
    }).catch(() => { /* Without the earlier corrections the field shows the text as recognised. */ })
    return () => { alive = false }
  }, [place])
  const save = async (event: FormEvent) => {
    event.preventDefault()
    const text = draft.replace(/\s+/gu, ' ').trim()
    if (!text || text.length > 800) { setState({ kind: 'error', message: '请填写 1–800 字的法语文字。' }); return }
    setState({ kind: 'saving' })
    try {
      await overridesApi.save({ sourceRef: place.sourceRef, original: place.text, text, accuracy: place.accuracy })
      setDraft(text); setState({ kind: 'saved' })
    } catch (reason) { setState({ kind: 'error', message: `修改没有保存上：${errorMessage(reason)}` }) }
  }
  return <form className="v8-word-fix" onSubmit={(event) => void save(event)}>
    <input type="text" className="v8-input" lang="fr" aria-label="修正识别文字" maxLength={800} value={draft} onChange={(event) => { touched.current = true; setDraft(event.target.value); if (state.kind !== 'idle') setState({ kind: 'idle' }) }} />
    <button type="submit" className="btn3 small" disabled={state.kind === 'saving'}>修正原文</button>
    <p className={state.kind === 'error' ? 'error3' : 'note3'} role={state.kind === 'error' ? 'alert' : 'status'}>{state.kind === 'error' ? state.message : state.kind === 'saved' ? '已保存在本机，再查这一处用改后的文字。' : '识别文字，认错了可以改；只存在本机。'}</p>
  </form>
}

/** One dotted word: a click (not the end of a selection) or Enter opens its card. */
export function Dot({ range, children }: { range: TextRange; children: ReactNode }) {
  const context = useContext(DottedContext)
  return <span className="v8-kept" role="button" tabIndex={0} aria-haspopup="dialog" data-word={range.key}
    onClick={(event) => { if (window.getSelection()?.isCollapsed !== false) context?.open(range.key, event.currentTarget) }}
    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); context?.open(range.key, event.currentTarget) } }}>{children}</span>
}

/** `text` from `start` to `end`, the dotted words in it wrapped (a word cut by either end is dotted where it shows). */
export function DottedSlice({ text, start, end, dots }: { text: string; start: number; end: number; dots: TextRange[] }) {
  const out: ReactNode[] = []
  let at = start
  for (const range of dots) {
    const from = Math.max(range.start, start), to = Math.min(range.end, end)
    if (to <= from) continue
    if (from > at) out.push(text.slice(at, from))
    out.push(<Dot key={`dot-${from}`} range={range}>{text.slice(from, to)}</Dot>)
    at = to
  }
  if (at < end) out.push(text.slice(at, end))
  return <>{out}</>
}

/** A paragraph's text: examples marked, kept words dotted. Outside <DottedWords> it is the plain marked text. */
export function DottedText({ text, sourceRef, examples = [] }: { text: string; sourceRef?: SourceRef; examples?: Example[] }) {
  const dots = useDots(text)
  return <ExampleText text={text} sourceRef={sourceRef} examples={examples} dots={dots} dot={(range, children) => <Dot key={`dot-${range.start}`} range={range}>{children}</Dot>} />
}

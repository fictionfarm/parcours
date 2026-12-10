import { Translate, SpeakerHigh, Plus, BookmarkSimple, Copy, Lightbulb, Table } from '@phosphor-icons/react'
import { useContextMenuRegion, type ContextMenuItem } from '../ui/contextMenuRegistry'
import { useSpeech } from '../ui/useSpeech'
import { speechChunks } from '../ui/speechCache'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { SelectionTranslation } from '@/lib/api'
import { normalizeAnswer } from '@/learn/conjugation.mjs'
import { isConjugatableVocabularyVerb } from '../words/presentation'
import { normalizeLemma } from '@/learn/words.mjs'
import { overridesApi, wordsApi } from '../api'
import { sourceKey, sourceLabel } from '@/learn/sourceRef.mjs'
import { readSelection, type SelectionPayload } from './selection'
import { askQuickLookup, onTranslationAsked, quickLookupHere } from './readingEvents'
import { collectExample, translateExample } from '../examples/actions'
import type { ExampleStyle } from '@/learn/examples.mjs'
import { FormAnalysis, FrhelperButton } from '../words/WordComponents'
import { errorMessage, useFrhelper, useWords } from '../words/hooks'
import '@/features/seance/selection-translate.css'

// v3 owns the DeepSeek labels and selection lifecycle; the legacy component stays unchanged.

export type TranslatableSelection = SelectionPayload

/** Set on a reader body that runs its own selection tools (see ReadingTools). */
export const READING_TOOLS_ATTRIBUTE = 'data-reading-tools'

/** True when either end of the current selection lies inside an element matching `selector`. */
function selectionWithin(selector: string) {
  const selection = window.getSelection()
  return [selection?.anchorNode, selection?.focusNode].some((node) => {
    const element = node instanceof Element ? node : node?.parentElement
    return Boolean(element?.closest(selector))
  })
}

const GENDER: Record<string, string> = { m: '阳性', f: '阴性', 'm/f': '阴阳同形' }

/** How the card reaches the translation and speech services; each app passes its own. */
export interface TranslateServices {
  translate: (input: { selection: string; context: string; mode?: 'sentence' }, signal?: AbortSignal) => Promise<SelectionTranslation>
  speak: (text: string) => Promise<Blob>
}

function useFrenchSpeech(speakText: TranslateServices['speak']) {
  const resolve = useCallback(async (text: string) => {
    const blobs: Blob[] = []
    for (const chunk of speechChunks(text)) blobs.push(await speakText(chunk))
    return blobs
  }, [speakText])
  const speech = useSpeech(resolve, '划词发音')
  return { speaking: speech.state === 'loading' || speech.state === 'playing', speak: speech.speak }
}

/** Result card for one selection: a word lookup or a sentence translation. */
export function TranslationCard({ target, onClose, services, embedded = false, intent = 'translate' }: { target: TranslatableSelection; onClose: () => void; services: TranslateServices; embedded?: boolean; intent?: 'translate' | 'word' | 'example' }) {
  const { context } = target
  const [text, setText] = useState(target.text)
  const [draft, setDraft] = useState(target.text)
  const [accuracy, setAccuracy] = useState(target.accuracy)
  const [ready, setReady] = useState(target.accuracy === 'original')
  const [overrideAttempt, setOverrideAttempt] = useState(0)
  const [editError, setEditError] = useState('')
  const persisted = useRef(target.text)
  const editQueue = useRef(Promise.resolve())
  const [collecting, setCollecting] = useState(false)
  const [collected, setCollected] = useState('')
  const [collectError, setCollectError] = useState('')
  const { left: anchorLeft, top: anchorTop, bottom: anchorBottom, width: anchorWidth } = target.rect
  const [attempt, setAttempt] = useState(0)
  // The answer remembers which attempt it belongs to; a newer attempt shows as loading.
  const [answer, setAnswer] = useState<{ text: string; attempt: number; result?: SelectionTranslation; error?: string }>()
  const settled = answer?.attempt === attempt && answer.text === text && draft.trim() === text ? answer : undefined
  const result = settled?.result
  const error = settled?.error
  const card = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number }>()
  const { speaking, speak } = useFrenchSpeech(services.speak)
  const { words, error: wordsError } = useWords()
  const available = useFrhelper()
  const [saving, setSaving] = useState(false)
  // 'new' after 入库, 'form' after 记下这一处 on a word already in the library.
  const [saved, setSaved] = useState<false | 'new' | 'form'>(false)
  const [saveError, setSaveError] = useState('')
  const [lookup, setLookup] = useState<{ text: string; lookups: number; queued: boolean }>()
  useEffect(() => {
    if (target.accuracy === 'original') return
    let alive = true
    void overridesApi.list(sourceKey(target.sourceRef)).then((rows) => {
      if (!alive) return
      const match = rows.find((row) => row.original === target.text)
      const value = match?.text ?? target.text
      persisted.current = value; setText(value); setDraft(value)
      if (match) setAccuracy('ocr-verified')
      setReady(true); setEditError('')
    }).catch((reason) => { if (alive) setEditError(errorMessage(reason)) })
    return () => { alive = false }
  }, [target, overrideAttempt])
  const commit = useCallback(async () => {
    const value = draft.replace(/\s+/gu, ' ').trim()
    if (!value || value.length > 800) { setEditError('请填写 1–800 字的法语文字。'); return undefined }
    if (!ready) return undefined
    setText(value); setDraft(value); setEditError('')
    if (value !== text) { setSaved(false); setCollected('') }
    if (target.accuracy !== 'original') {
      const task = editQueue.current.catch(() => undefined).then(async () => {
        if (value === persisted.current) return
        await overridesApi.save({ sourceRef: target.sourceRef, original: target.text, text: value, accuracy: target.accuracy })
        persisted.current = value; setAccuracy('ocr-verified')
      })
      editQueue.current = task
      try { await task } catch (reason) { setEditError(`修改没有保存上：${errorMessage(reason)}`); return undefined }
    }
    return value
  }, [draft, text, ready, target])
  const collect = useCallback(async (style: ExampleStyle) => {
    if (collecting) return
    setCollecting(true); setCollectError('')
    try {
      const value = await commit()
      if (!value) return
      const example = await collectExample(target, value, style)
      setCollected(`已保存例句（${style === 'highlight' ? '底色' : '下划线'}）。`)
      try { await translateExample(example, services) }
      catch (reason) { setCollectError(`例句已保存，翻译未完成：${errorMessage(reason)} 可以在例句库补翻译。`) }
    } catch (reason) { setCollectError(errorMessage(reason)) } finally { setCollecting(false) }
  }, [collecting, commit, target, services])
  const lemma = result?.lemma || text
  const exists = words?.some((word) => word.lemma === normalizeLemma(lemma))
  const inflected = result?.kind === 'lexical' && isConjugatableVocabularyVerb({ lemma, partOfSpeech: result.partOfSpeech }) && normalizeAnswer(text) !== normalizeAnswer(lemma)
  const saveWord = useCallback(async (definition = result) => {
    if (!definition || definition.kind !== 'lexical' || saving) return
    const lemma = definition.lemma || text
    setSaving(true); setSaveError('')
    try {
      await wordsApi.add({ lemma, partOfSpeech: definition.partOfSpeech, gender: definition.gender, meaningZh: definition.meaningZh,
        forms: [{ form: text, context: target.sentence.replace(target.text, text), source: sourceLabel(target.sourceRef), sourceRef: target.sourceRef, at: new Date().toISOString() }] })
      setSaved(exists ? 'form' : 'new')
    } catch (reason) { setSaveError(errorMessage(reason)) } finally { setSaving(false) }
  }, [result, saving, text, target, exists])

  // 查两次进复习: every word lookup is recorded once per translated text, saved or not (lookups.jsonl).
  const recorded = useRef('')
  const recordLookup = useEffectEvent((value: SelectionTranslation) => {
    if (value.kind !== 'lexical' || recorded.current === text) return
    recorded.current = text
    const lemma = value.lemma || text
    // A failed record never gets in the way of the card.
    void Promise.resolve().then(() => wordsApi.lookup({ lemma, form: text, context: target.sentence.replace(target.text, text), source: sourceLabel(target.sourceRef), sourceRef: target.sourceRef,
      partOfSpeech: value.partOfSpeech, gender: value.gender, meaningZh: value.meaningZh }))
      .then((answer) => setLookup({ text, lookups: answer.lookups, queued: Boolean(answer.review) }))
      .catch(() => { /* A lookup that is not recorded must not get in the way of the translation. */ })
  })

  const intentHandled = useRef(false)
  const handleIntent = useEffectEvent((value?: SelectionTranslation) => {
    if (intentHandled.current) return
    if (intent === 'word' && value?.kind === 'lexical') {
      intentHandled.current = true
      void saveWord(value)
    } else if (intent === 'example') {
      intentHandled.current = true
      void collect('highlight')
    }
  })

  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    services.translate({ selection: text, context }, controller.signal)
      .then((value) => { if (!controller.signal.aborted) { setAnswer({ text, attempt, result: value }); recordLookup(value); handleIntent(value) } })
      .catch((reason: unknown) => { if (!controller.signal.aborted) { setAnswer({ text, attempt, error: reason instanceof Error ? reason.message : '翻译失败。' }); handleIntent() } })
    return () => controller.abort()
  }, [text, context, attempt, services, ready])


  // Below the selection when it fits, otherwise above; always inside the window.
  useLayoutEffect(() => {
    const element = card.current
    if (!element || embedded) return
    const place = () => {
      const { width, height } = element.getBoundingClientRect()
      const left = Math.min(Math.max(12, anchorLeft + anchorWidth / 2 - width / 2), window.innerWidth - width - 12)
      const below = anchorBottom + 10
      const top = below + height < window.innerHeight - 12 ? below : Math.max(12, Math.min(anchorTop - height - 10, window.innerHeight - height - 12))
      setPosition((current) => (current?.left === left && current.top === top ? current : { left, top }))
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(element)
    window.addEventListener('resize', place)
    return () => { resize.disconnect(); window.removeEventListener('resize', place) }
  }, [anchorLeft, anchorTop, anchorBottom, anchorWidth, settled, available, saved, saveError, wordsError, embedded])

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.target instanceof Element && event.target.closest('.word3-analysis [aria-describedby]')) return
        event.stopPropagation(); onClose()
      }
    }
    const outside = (event: PointerEvent) => { if (!embedded && !card.current?.contains(event.target as Node)) void commit().then((value) => { if (value) onClose() }) }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', outside, true)
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', outside, true) }
  }, [onClose, commit, embedded])

  useEffect(() => { if (ready) card.current?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true }) }, [ready])

  const multiline = target.text.split(/\s+/u).length > 4 || /[.!?]\s*$/u.test(target.text)
  const editor = {
    'aria-label': '修改划选文字', lang: 'fr', maxLength: 800, value: draft, disabled: !ready,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.target.value),
    onBlur: () => { void commit() },
    onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void commit() } },
  }

  return (
    <div ref={card} className={`selection-translate${embedded ? ' menu1-embedded' : ''}`} role="dialog" aria-label="划词翻译" tabIndex={-1}
      style={embedded ? undefined : position ? { left: position.left, top: position.top } : { left: -9999, top: 0 }}>
      <p className="note3">{sourceLabel(target.sourceRef)}</p>
      <label className="st-edit">修改划选文字{multiline ? <textarea {...editor} rows={3} /> : <input {...editor} type="text" />}</label>
      <p className="note3">{accuracy === 'ocr' ? '识别文字，待核对' : accuracy === 'ocr-verified' ? '文字已核对' : '回车或离开输入框确认修改'}</p>
      {editError && <p className="error3" role="alert">{editError} <button type="button" onClick={() => { if (!ready) setOverrideAttempt((n) => n + 1); else void commit() }}>重试修改记录</button></p>}
      {!ready && !editError && <p role="status">正在读取修改记录…</p>}
      {ready && draft.trim() !== text && <p className="note3">回车确认后更新翻译。</p>}
      {ready && draft.trim() === text && !result && !error && <p className="st-status" aria-live="polite">DeepSeek flash 正在按上下文翻译…</p>}
      {error && (
        <p className="st-status is-error" aria-live="polite">{error} <button type="button" onClick={() => setAttempt(attempt + 1)}>重试</button></p>
      )}
      {result?.kind === 'lexical' && (
        <div className="st-entry">
          {(result.lemma || result.partOfSpeech) && (
            <p className="st-head">
              {result.lemma && normalizeAnswer(result.lemma) !== normalizeAnswer(text) && <span>{inflected ? '原形 ' : ''}<b lang="fr">{result.lemma}</b></span>}
              <span>{[result.partOfSpeech, /阴性|阳性/u.test(result.partOfSpeech) ? '' : GENDER[result.gender]].filter(Boolean).join(' · ')}</span>
            </p>
          )}
          {inflected && <FormAnalysis form={text} lemma={lemma} />}
          <p className="st-meaning">{result.meaningZh}</p>
          <div className="row3 word3-actions">
            {/* The button says what it does; whether the word is already in the library is a status beside it. */}
            {exists && saved !== 'new' && <span className="note3 st-in-library">已在词库</span>}
            <button type="button" data-motion-busy={saving} data-motion-done={Boolean(saved)} disabled={saving || Boolean(saved)} onClick={() => void saveWord()}>
              {saving ? '正在保存…' : saved === 'form' ? '已记下' : saved ? '已入库' : exists ? '记下这一处' : '入库'}</button>
            <FrhelperButton word={lemma} available={available} />
          </div>
          {lookup?.text === text && <p className="note3">{lookup.queued ? `第 ${lookup.lookups} 次查这个词，已进复习` : lookup.lookups >= 2 ? `第 ${lookup.lookups} 次查这个词` : '已记下这次查词，再查一次会进复习'}</p>}
          <span role="status">{saved === 'form' ? '已把这一处记到词条里。' : saved ? '已保存到词汇库。' : ''}</span>
          {saveError && <p className="error3" role="alert">{saveError}</p>}
          {wordsError && !saved && <p className="note3">暂时无法检查是否已入库；仍可入库，保存时会合并。</p>}
        </div>
      )}
      {result?.kind === 'sentence' && <p className="st-translation">{result.translationZh}</p>}
      {result?.noteZh && <p className="st-note">{result.noteZh}</p>}
      <fieldset className="st-collect"><legend>收藏例句</legend><div className="row3">
        <button type="button" disabled={!ready || collecting} onClick={() => void collect('highlight')}>底色</button>
        <button type="button" disabled={!ready || collecting} onClick={() => void collect('underline')}>下划线</button>
      </div></fieldset>
      <p role="status">{collected}</p>
      {collectError && <p className="error3" role="alert">{collectError}</p>}
      <footer>
        <button type="button" onClick={() => void commit().then((value) => { if (value) void speak(value) })} disabled={!ready || speaking}>{speaking ? '正在朗读…' : '朗读'}</button>
        <span>DeepSeek flash · 按上下文翻译</span>
        <button type="button" onClick={onClose}>关闭</button>
      </footer>
    </div>
  )
}

/**
 * Select French text inside `root` → a small 翻译 / 朗读 bar appears; 翻译 opens the card.
 * Nothing is sent until the learner asks for it. Selections inside `skip` belong to
 * nested selection tools and are ignored here, so one selection never gets two bars.
 */
export function SelectionTranslate({ root, services, contextMenus = false, skip }: { root: RefObject<HTMLElement | null>; services: TranslateServices; contextMenus?: boolean; skip?: string }) {
  const [pending, setPending] = useState<TranslatableSelection>()
  const [open, setOpen] = useState<TranslatableSelection>()
  const trigger = useRef<HTMLButtonElement>(null)
  const { speaking, speak } = useFrenchSpeech(services.speak)
  const paragraphSpeech = useSpeech()
  useContextMenuRegion(root, ({ target }) => {
    if (!contextMenus || target.closest('button,a,.selection-translate,.st-trigger,.explanation3') || (skip && target.closest(skip))) return []
    const paragraph = target.closest<HTMLElement>('p[lang="fr"],article[lang="fr"] p')
      ?? (target.matches('.reading3-paragraph') ? target.querySelector<HTMLElement>(':scope > p') : target.matches('[data-transcript-reading]') ? target.querySelector<HTMLElement>('article[lang="fr"] > p') : null)
    if (!paragraph || !root.current?.contains(paragraph) || paragraph.closest('[lang]')?.getAttribute('lang') !== 'fr') return []
    setPending(undefined)
    const payload = readSelection(root.current)
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && !payload) return []
    if (payload && selection?.anchorNode && paragraph.contains(selection.anchorNode)) {
      const words = payload.text.match(/[\p{L}\p{M}]+/gu)?.length ?? 0
      const sentence = /[.!?…][»”"']?$/u.test(payload.text) || words > 8 || words >= 3 && payload.text === payload.sentence
      const card = (intent: 'translate' | 'word' | 'example') => (onClose: () => void) => <TranslationCard target={payload} services={services} onClose={onClose} embedded intent={intent} />
      return [
        { id: 'translate', label: '翻译', icon: <Translate aria-hidden="true" />, panel: card('translate') },
        { id: 'speak', label: '朗读', icon: <SpeakerHigh aria-hidden="true" />, run: () => speak(payload.text) },
        sentence ? { id: 'example', label: '收藏为例句', icon: <BookmarkSimple aria-hidden="true" />, panel: card('example') }
          : { id: 'word', label: '加入词汇库', icon: <Plus aria-hidden="true" />, panel: card('word') },
        ...(quickLookupHere() && words <= 3 ? [{ id: 'quick-lookup', label: '动词与时态速查', icon: <Table aria-hidden="true" />,
          run: () => askQuickLookup({ verb: payload.text, anchor: { ...payload.rect, right: payload.rect.left + payload.rect.width } }) }] : []),
        { id: 'copy', label: '复制', icon: <Copy aria-hidden="true" />, separator: true, run: () => navigator.clipboard.writeText(payload.text) },
      ]
    }
    const text = (paragraph.dataset.selectionContext ?? paragraph.textContent ?? '').replace(/\s+/gu, ' ').trim()
    // A stem with a blank still to fill is not read out as a paragraph (the answer is the gap).
    if (!/[A-Za-zÀ-ÿŒœ]/u.test(text) || /_{2,}|…{2,}/u.test(text)) return []
    const items: ContextMenuItem[] = [{ id: 'paragraph-speak', label: '朗读本段', icon: <SpeakerHigh aria-hidden="true" />, run: () => paragraphSpeech.speak(text) }]
    const explain = paragraph.parentElement?.matches('.reading3-paragraph') ? paragraph.parentElement.querySelector<HTMLButtonElement>('.explanation3 > button') : null
    if (explain) items.push({ id: 'paragraph-explain', label: '讲解本段', icon: <Lightbulb aria-hidden="true" />, run: () => { if (explain.getAttribute('aria-expanded') !== 'true') explain.click() } })
    if (quickLookupHere()) items.push({ id: 'paragraph-quick-lookup', label: '动词与时态速查', icon: <Table aria-hidden="true" />, run: () => askQuickLookup() })
    return items
  })

  useEffect(() => {
    const read = () => skip && selectionWithin(skip) ? undefined : readSelection(root.current)
    const capture = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('.selection-translate, .st-trigger, .menu1-surface')) return
      if (event instanceof MouseEvent && event.button === 2) return
      if (event.target instanceof Node && !root.current?.contains(event.target)) { setPending(undefined); return }
      if (event instanceof KeyboardEvent && (event.key === 'ContextMenu' || event.key === 'F10')) return
      window.setTimeout(() => setPending(document.querySelector('.menu1-surface') ? undefined : read()), 0)
    }
    // A delayed scroll event from entering a section must not discard a new
    // selection. Re-anchor the toolbar while the selected text is still visible.
    const reposition = () => setPending((current) => current ? read() : undefined)
    // A dotted word's card asks for its translation in context: open the card for the selection it made.
    const asked = onTranslationAsked(() => { const payload = read(); if (payload) { setPending(undefined); setOpen(payload) } })
    document.addEventListener('pointerup', capture)
    document.addEventListener('keyup', capture)
    document.addEventListener('scroll', reposition, { capture: true, passive: true })
    window.addEventListener('resize', reposition)
    // The text also reflows without a window resize (sidebar folded, a side panel opened): follow the selection then too.
    const reflow = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reposition)
    if (root.current) reflow?.observe(root.current)
    return () => {
      asked()
      reflow?.disconnect()
      document.removeEventListener('pointerup', capture)
      document.removeEventListener('keyup', capture)
      document.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [root, skip])

  // From a keyboard selection, one Tab reaches its tools instead of traversing
  // every remaining paragraph's explanation button first.
  useEffect(() => {
    if (!pending || open) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setPending(undefined); window.getSelection()?.removeAllRanges(); root.current?.focus({ preventScroll: true }) }
      if (event.key === 'Tab' && !event.shiftKey && !(event.target instanceof Element && event.target.closest('.st-trigger'))) {
        event.preventDefault(); trigger.current?.focus()
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [pending, open, root])

  const close = () => {
    setOpen(undefined)
    window.getSelection()?.removeAllRanges()
    root.current?.focus({ preventScroll: true })
  }

  return (
    <>
      {pending && !open && (
        <div className="st-trigger" role="toolbar" aria-label="划词工具" onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
          const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
          event.preventDefault(); buttons[(index + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
        }}
          style={{ left: Math.min(Math.max(12, pending.rect.left + pending.rect.width / 2 - 70), window.innerWidth - 152), top: Math.max(12, pending.rect.top - 42) }}>
          <button ref={trigger} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpen(pending); setPending(undefined) }}>翻译</button>
          <button type="button" disabled={speaking} onClick={() => void speak(pending.text)}>{speaking ? '朗读中' : '朗读'}</button>
        </div>
      )}
      {open && <TranslationCard target={open} onClose={close} services={services} />}
    </>
  )
}

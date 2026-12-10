import { useEffect, useId, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { gradeListeningSentence, type DictationWord } from '../learn/listening'
import { usePlayer } from '../shell/playerContext'
import { useLearningStep } from '../shell/stepContext'
import { EDITO_BOOK_NAMES, editoApi, editoCollection, editoTrackLabel, isEditoKind, useEditoFeed, type EditoEpisode, type EditoKind } from './api'
import { noModel } from './noModel'
import { DottedText, DottedWords } from '../reading/DottedWords'
import '../pages/tools7.css'
import '../textbook/contents7.css'
import './edito.css'

/* 盲听 › Édito B2: play the track, write it down or say it back, then compare with the transcript.
   学生用书: the book's own transcript (private index on this Mac). 练习册: local Whisper, kept in this
   profile. The comparison is word by word, on this page (gradeListeningSentence). No questions, no
   guessing, no grading or explaining by a model: nothing on this page sends the text anywhere. */
export function EditoDictationPage() {
  const { kind, track } = useParams()
  const number = Number(track)
  if (!isEditoKind(kind) || !Number.isInteger(number) || number < 1) return <Navigate to="/listening" replace />
  return <EditoDictation key={`${kind}:${number}`} kind={kind} track={number} />
}

type Transcript = { state: 'idle' } | { state: 'loading' } | { state: 'missing' } | { state: 'transcribing' }
  | { state: 'ready'; text: string; local: boolean } | { state: 'error'; message: string; retry: 'load' | 'transcribe' }

const message = (reason: unknown) => reason instanceof Error ? reason.message : '转录读取失败。'

function EditoDictation({ kind, track }: { kind: EditoKind; track: number }) {
  const { feed, failed } = useEditoFeed()
  const episode = editoCollection(feed, kind)?.episodes.find((item) => item.trackNumber === track)
  const label = episode ? editoTrackLabel(episode, kind) : `音轨 ${track}`
  const [text, setText] = useState('')
  const [compared, setCompared] = useState<string>()
  const [transcript, setTranscript] = useState<Transcript>({ state: 'idle' })
  const controller = useRef<AbortController>(undefined)
  useEffect(() => () => controller.current?.abort(), [])
  const run = async (task: (signal: AbortSignal) => Promise<Transcript>, pending: Transcript, retry: 'load' | 'transcribe') => {
    controller.current?.abort()
    const current = new AbortController(); controller.current = current
    setTranscript(pending)
    try { const value = await task(current.signal); if (!current.signal.aborted) setTranscript(value) }
    catch (reason) { if (!current.signal.aborted) setTranscript({ state: 'error', message: message(reason), retry }) }
  }
  const load = () => run(async (signal) => {
    if (kind === 'student') {
      if (!episode?.transcriptAvailable) return { state: 'missing' }
      return { state: 'ready', text: (await editoApi.studentTranscript(track, signal)).transcript, local: false }
    }
    const saved = await editoApi.savedTranscript(kind, track, signal)
    return saved.transcript ? { state: 'ready', text: saved.transcript, local: true } : { state: 'missing' }
  }, { state: 'loading' }, 'load')
  const transcribe = () => run(async (signal) => {
    const made = await editoApi.transcribe(kind, track, signal)
    return made.transcript ? { state: 'ready', text: made.transcript, local: true } : { state: 'missing' }
  }, { state: 'transcribing' }, 'transcribe')
  const compare = () => { setCompared(text); if (transcript.state !== 'ready') void load() }
  const again = () => { setCompared(undefined); setText('') }

  // The toolbar names the step, as on the other listening pages; its back pill is the one way back to the tracks.
  useLearningStep(episode ? { title: '本机逐词听写', progress: compared === undefined ? '边听边写' : '对照转录', skill: '听写' } : undefined)

  if (feed && !episode) return <div className="page3 page5-fixed rd-tool c7 edito3" {...noModel}>
    <p className="rd-empty" role="alert">这台 Mac 上没有这条 Édito 音轨。</p>
  </div>
  return <div className="page3 page5-fixed rd-tool c7 edito3 edito3-dictation" {...noModel}>
    {episode && <EditoAudio episode={episode} kind={kind} label={label} />}
    <div className="rd-bar">
      <h1 className="c7-title">{label}</h1>
      <span className="rd-bar-note">{EDITO_BOOK_NAMES[kind]}</span>
      <span className="rd-bar-space" />
      {compared === undefined
        ? <button type="button" className="btn3 primary" disabled={!episode} onClick={compare}>对照转录</button>
        : <button type="button" className="btn3" onClick={again}>重新听写</button>}
    </div>
    {failed && <p className="error3" role="alert">本机的 Édito 资料暂时读不到。</p>}
    <div className="edito3-work surface">
      {compared === undefined
        ? <textarea lang="fr" spellCheck={false} autoCorrect="off" autoCapitalize="off" aria-label="听写" placeholder="边听边写；只复述就留空"
          value={text} onChange={(event) => setText(event.target.value)} />
        : <Comparison typed={compared} transcript={transcript} kind={kind} onRetry={(retry) => void (retry === 'load' ? load() : transcribe())} onTranscribe={() => void transcribe()} />}
    </div>
  </div>
}

/** Loads the track into the toolbar's player (no play limit) and lets it go on leaving. */
function EditoAudio({ episode, kind, label }: { episode: EditoEpisode; kind: EditoKind; label: string }) {
  const { player } = usePlayer()
  const owner = useId()
  useEffect(() => {
    player.load({ src: episode.audioUrl, key: owner, title: label, subtitle: `${EDITO_BOOK_NAMES[kind]} · 听写`, errorMessage: '这条音轨暂时播放不了，请重试。' })
    return () => player.release(owner)
  }, [player, owner, episode.audioUrl, kind, label])
  return null
}

const KIND_LABELS = { equal: '对', wrong: '写错', missing: '漏写', extra: '多写' } as const

function Comparison({ typed, transcript, kind, onRetry, onTranscribe }: { typed: string; transcript: Transcript; kind: EditoKind; onRetry: (retry: 'load' | 'transcribe') => void; onTranscribe: () => void }) {
  if (transcript.state === 'idle' || transcript.state === 'loading') return <p className="rd-empty" role="status">正在读取转录…</p>
  if (transcript.state === 'transcribing') return <p className="rd-empty" role="status">正在本机转写这条音轨…</p>
  if (transcript.state === 'error') return <p className="error3" role="alert">{transcript.message} <button type="button" className="btn3" onClick={() => onRetry(transcript.retry)}>重试</button></p>
  if (transcript.state === 'missing') return kind === 'workbook'
    ? <p className="edito3-missing">这条音轨还没有转录。 <button type="button" className="btn3 primary" onClick={onTranscribe}>用本机转写</button></p>
    : <p className="rd-empty">这条音轨没有教材转录。</p>
  const source = transcript.local ? '本机转写' : '教材转录'
  if (!typed.trim()) return <section aria-label={source}><p className="rd-bar-note">{source}</p><Original text={transcript.text} /></section>
  const result = gradeListeningSentence(transcript.text, typed)
  const counts = (['wrong', 'missing', 'extra'] as const).map((key) => [key, result.words.filter((word) => word.kind === key).length] as const)
  return <section aria-label="对照">
    <p className="edito3-score" role="status">对 {result.correctWords} / {result.totalWords} 词{counts.map(([key, count]) => count ? ` · ${KIND_LABELS[key]} ${count}` : '').join('')} <span className="rd-bar-note">· {source}</span></p>
    <WordDiff words={result.words} />
    <details className="edito3-original"><summary>原文</summary><Original text={transcript.text} /></details>
  </section>
}

/** The transcript, its words already kept on this Mac dotted: a card from the local note, read aloud on this Mac, and no model. */
function Original({ text }: { text: string }) {
  return <DottedWords noModel><article lang="fr" className="edito3-text">{text.split(/\n{2,}|\n/u).filter((line) => line.trim()).map((line, index) => <p key={index}><DottedText text={line} /></p>)}</article></DottedWords>
}

/** The transcript's words in order; a wrong word shows what was written, struck, before it. */
export function WordDiff({ words }: { words: DictationWord[] }) {
  return <p lang="fr" className="edito3-diff" aria-label="逐词对照">{words.map((word, index) => <span key={index}>
    {word.kind === 'equal' && <span className="is-equal">{word.expected}</span>}
    {word.kind === 'wrong' && <span className="is-wrong" title={`写错：${word.actual} → ${word.expected}`}><s>{word.actual}</s> {word.expected}</span>}
    {word.kind === 'missing' && <span className="is-missing" title="漏写">{word.expected}</span>}
    {word.kind === 'extra' && <s className="is-extra" title="多写">{word.actual}</s>}
    {' '}
  </span>)}</p>
}

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { isListeningChoice, type ListeningQuestion } from '../learn/listening'

const ACCENTS = ['é', 'è', 'ê', 'ë', 'à', 'â', 'î', 'ï', 'ô', 'û', 'ù', 'ç', 'œ', '’']

/** Mounted afresh per question: focus never depends on a noninteractive heading receiving keyboard events. */
export function ListeningQuestionForm({ question, number, total, onConfirm }: {
  question: ListeningQuestion; number: number; total: number; onConfirm: (answer: number | string) => void
}) {
  const firstOption = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const submitted = useRef(false)
  const [choice, setChoice] = useState<number>()
  const [response, setResponse] = useState('')
  const [error, setError] = useState<string>()
  useEffect(() => { (isListeningChoice(question) ? firstOption.current : input.current)?.focus() }, [question])
  const confirm = () => {
    if (submitted.current) return
    if (isListeningChoice(question) && choice === undefined) { setError('先选一个答案。'); firstOption.current?.focus(); return }
    if (!isListeningChoice(question) && !response.trim()) { setError(question.kind === 'sentence' ? '写出听到的整句，再确认。' : '写出听到的词，再确认。'); input.current?.focus(); return }
    submitted.current = true
    onConfirm(isListeningChoice(question) ? choice! : response)
  }
  const keyboard = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing)) { event.preventDefault(); return }
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing || !isListeningChoice(question)) return
    if (/^[123]$/u.test(event.key)) { event.preventDefault(); setChoice(Number(event.key) - 1); setError(undefined) }
    else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); confirm() }
  }
  const insert = (character: string) => {
    const field = input.current
    if (!field) return
    const start = field.selectionStart ?? response.length
    const end = field.selectionEnd ?? response.length
    setResponse(`${response.slice(0, start)}${character}${response.slice(end)}`)
    setError(undefined)
    field.focus()
    requestAnimationFrame(() => { field.setSelectionRange(start + character.length, start + character.length) })
  }
  return <form className="card3" aria-label="听力题目" onKeyDown={keyboard} onSubmit={(event) => { event.preventDefault(); confirm() }}>
    <p className="count3">第 {number} / {total} 题</p>
    {isListeningChoice(question) ? <>
      <h2 className="prompt3 listening3-question" id="listening-question" lang="fr">{question.kind === 'gist' ? question.question : question.sentence}</h2>
      <div className="options3 listening3-options" role="group" aria-labelledby="listening-question" aria-describedby="listening-keyboard">
        {question.options.map((option, position) => <button ref={position === 0 ? firstOption : undefined} type="button" lang="fr" key={position} aria-pressed={choice === position}
          onClick={(event) => { setChoice(position); setError(undefined); event.currentTarget.focus() }}><span className="count3" aria-hidden="true">{position + 1}</span>{option}</button>)}
      </div>
      <p className="sr-only" id="listening-keyboard">按 1 / 2 / 3 选择，回车确认。答完后再看结果。</p>
    </> : <>
      <h2>{question.kind === 'sentence' ? '整句听写' : '听写填空'}</h2>
      {question.kind === 'sentence' && <p>{question.cue}</p>}
      <p className={`prompt3 listening3-gap${question.kind === 'sentence' ? ' listening5-sentence' : ''}`} lang="fr">{question.kind === 'gap' ? question.sentence.split('___')[0] : ''}
        <input ref={input} aria-label={`第 ${number} 题${question.kind === 'sentence' ? '整句听写' : '填空'}`} aria-describedby="listening-keyboard" aria-invalid={Boolean(error)} value={response} maxLength={question.kind === 'sentence' ? 600 : 100}
          autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(event) => { setResponse(event.target.value); setError(undefined) }} />
        {question.kind === 'gap' ? question.sentence.split('___')[1] : ''}</p>
      <div className="accents3" role="group" aria-label="插入法语字母">
        {ACCENTS.map((character) => <button key={character} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => insert(character)}>{character}</button>)}
      </div>
      <p className="note3" id="listening-keyboard">{question.kind === 'sentence' ? '写出听到的完整句子；忽略大小写和标点，重音要对。' : '写出听到的一个词。'}回车确认，答完后再看结果。</p>
    </>}
    {error && <p className="error3" role="alert">{error}</p>}
    <button type="submit" className="btn3 primary next3">{number === total ? '确认，答完了' : '确认，下一题'}</button>
  </form>
}

import type { ReactNode } from 'react'
import { Popover } from './Popover'
import { SpeakButton } from './SpeakButton'

export interface WordNote {
  /** The word as it is kept (its dictionary form). */
  word: string
  ipa?: string
  partOfSpeech?: string
  meaningZh?: string
  /** A sentence the word was met in. */
  quote?: string
  /** Where it stands: « 查过 2 次 · 明天进复习 ». */
  status?: string
}

/** A small glass card that grows from the word it explains. It shows only what is already kept
    for the word (its note, a sentence it was met in): opening it never asks a model anything.
    `empty` is what stands where the note would be when none is kept; `edit` is a row above the
    note (correcting recognised text); `body` takes the note's place (the verb's forms); `children`
    are the actions at its foot. */
export function WordPopover({ note, anchor, close, empty = '本机暂无释义', edit, body, children }: {
  note: WordNote; anchor: DOMRect; close: () => void; empty?: string; edit?: ReactNode; body?: ReactNode; children?: ReactNode
}) {
  return <Popover anchor={anchor} close={close} label={`${note.word} 的释义`} className="v8-word">
    <div className="v8-word-head">
      <span className="v8-word-name" lang="fr">{note.word}{note.ipa && <small className="v8-word-ipa">[{note.ipa.replace(/^\[|\]$/gu, '')}]</small>}</span>
      <span className="v8-word-tools">
        <SpeakButton text={note.word} />
        <button type="button" className="v8-icon-btn" data-small aria-label="关闭" onClick={close}><svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="m2.5 2.5 7 7m0-7-7 7" /></svg></button>
      </span>
    </div>
    {(note.partOfSpeech || note.status) && <p className="v8-word-kind">
      {note.partOfSpeech && <span className="v8-tag" data-tone="oat">{note.partOfSpeech}</span>}
      {note.status && <span className="v8-tag" data-tone="sage">{note.status}</span>}
    </p>}
    {edit}
    {body ?? <>
      <p className="v8-word-meaning" data-empty={note.meaningZh ? undefined : ''}>{note.meaningZh || empty}</p>
      {note.quote && <blockquote className="v8-word-quote" lang="fr">{note.quote}</blockquote>}
    </>}
    {children && <div className="v8-word-foot">{children}</div>}
  </Popover>
}

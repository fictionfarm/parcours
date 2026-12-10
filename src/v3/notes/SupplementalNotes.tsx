import { useId, useRef, useState } from 'react'
import bundled from '../../../content/notes/notes.json'
import { notesAt, validateNotesDocument, type SupplementalNote } from '@/learn/supplementalNotes.mjs'
import { SpeakButton } from '../ui/SpeakButton'
import './notes.css'

// An empty bundle is deliberate until Claude's reviewed final file is imported.
const notes = validateNotesDocument(bundled, { allowEmpty: true }).notes

export function SupplementalNotes({ placement }: { placement: string }) {
  const selected = notesAt(notes, placement)
  return selected.length ? <Notes key={placement} placement={placement} selected={selected} /> : null
}

function Notes({ placement, selected }: { placement: string; selected: SupplementalNote[] }) {
  const id = useId(), [open, setOpen] = useState<string>()
  const triggers = useRef(new Map<string, HTMLButtonElement>())
  return <section className="notes7c" aria-label="补充讲解" data-note-placement={placement}
    onKeyDown={(event) => {
      // The exercise runner's Enter shortcut must not advance while reading.
      if (event.key === 'Enter') event.stopPropagation()
      if (event.key === 'Escape' && open) {
        event.preventDefault(); event.stopPropagation(); setOpen(undefined); triggers.current.get(open)?.focus()
      }
    }}>
    {selected.map((note) => <div className="notes7c-entry" key={note.id}>
      <button type="button" className="btn3 quiet notes7c-trigger" id={`${id}-${note.id}-trigger`}
        ref={(button) => { if (button) triggers.current.set(note.id, button); else triggers.current.delete(note.id) }}
        aria-expanded={open === note.id} aria-controls={`${id}-${note.id}-body`}
        onClick={() => setOpen(open === note.id ? undefined : note.id)}>
        <span aria-hidden="true">{open === note.id ? '−' : '+'}</span>补充讲解 · {note.title}
      </button>
      <div id={`${id}-${note.id}-body`} hidden={open !== note.id}>
        {open === note.id && <div className="notes7c-body" role="region" aria-labelledby={`${id}-${note.id}-trigger`} tabIndex={0}>
          <p className="note3">{note.level}{note.mode === 'recognition' && ' · 会认就行'}</p>
          <p>{note.overview}</p>
          <ol className="notes7c-points">{note.points.map((point, index) => <li key={index}>
            <p>{point.text}</p>
            {point.examples.map((example, exampleIndex) => <div className="notes7c-example" key={exampleIndex}>
              <p><span lang="fr">{example.fr}</span> <SpeakButton text={example.fr} /></p><p className="note3">{example.zh}</p>
            </div>)}
          </li>)}</ol>
          <p className="notes7c-label">常见错误</p>
          <ul className="notes7c-mistakes">{note.mistakes.map((mistake, index) => <li key={index}>
            <p>错：<del lang="fr">{mistake.wrongFr}</del> → 对：<span lang="fr">{mistake.rightFr}</span> <SpeakButton text={mistake.rightFr} /></p>
            <p className="note3">{mistake.reasonZh}</p>
          </li>)}</ul>
        </div>}
      </div>
    </div>)}
  </section>
}

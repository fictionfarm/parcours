import { Fragment, type ReactNode } from 'react'
import { conjugate, PERSONS, type Tense } from '@/learn/conjugation.mjs'
import { SpeakButton } from '@/v3/ui/SpeakButton'
import { useSpeech } from '@/v3/ui/useSpeech'
import { conjugationSpeech, tenseSpeech } from './speechText'

/* The conjugation table of 动词 and 时态 (UI v7). Styles: .rd-conj in src/v3/pages/tools7.css. */

const PERSON_LABEL: Record<string, string> = { il: 'il / elle / on', ils: 'ils / elles' }

/** Persons down the side, one column per verb-and-tense, always three columns wide so the columns
    keep their width from one group to the next. A form reads itself aloud when clicked (or on
    Enter and Space), as the current table's buttons do, and keeps the attributes the conjugation
    menu reads, so the right-click menu (read aloud, look up) works on every cell. */
export function ConjugationGrid({ columns, label }: { columns: { verb: string; tense: Tense; head: ReactNode }[]; label: string }) {
  const { speak } = useSpeech()
  const spare = Array.from({ length: Math.max(0, 3 - columns.length) }, (_, at) => at)
  return <table className="rd-conj" aria-label={label}>
    <thead><tr><td />{columns.map(({ verb, tense, head }) => <th scope="col" key={`${verb}:${tense}`}>{head}<SpeakButton text={tenseSpeech(verb, tense)} label="读这一列" /></th>)}
      {spare.map((at) => <td key={`spare-${at}`} aria-hidden="true" />)}</tr></thead>
    <tbody>{PERSONS.map((person) => {
      const cells = columns.map(({ verb, tense }) => conjugate(verb, tense, person))
      if (cells.every((forms) => forms.length === 0)) return null
      return <tr key={person}><th scope="row" lang="fr">{PERSON_LABEL[person] ?? person}</th>
        {cells.map((forms, at) => <td key={at} lang="fr">{forms.map((form, index) => {
          const speech = conjugationSpeech(columns[at].verb, columns[at].tense, person, form)
          return <Fragment key={form}>{index > 0 && <span aria-hidden="true"> / </span>}<span role="button" tabIndex={0} aria-label={`朗读 ${form}`}
            data-menu-form={form} data-menu-verb={columns[at].verb} data-menu-speech={speech} onClick={() => void speak(speech)}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void speak(speech) } }}>{form}</span></Fragment>
        })}</td>)}
        {spare.map((at) => <td key={`spare-${at}`} aria-hidden="true" />)}
      </tr>
    })}</tbody>
  </table>
}

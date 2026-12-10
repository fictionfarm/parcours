import { useRef } from 'react'
import type { ExamItem } from './types'

export function WritingField({ item, value, onChange }: { item: ExamItem; value: string; onChange: (s: string) => void }) {
  const field = useRef<HTMLTextAreaElement>(null)
  const insert = (s: string) => {
    const at = field.current?.selectionStart ?? value.length, end = field.current?.selectionEnd ?? at
    onChange((value.slice(0, at) + s + value.slice(end)).slice(0, 30000))
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(at + s.length, at + s.length) })
  }
  return <div className="exam6-answer"><label>写作 · {item.exercise === '整项' ? '整项' : `练习 ${item.exercise}`}<textarea lang="fr" ref={field} rows={9} maxLength={30000} value={value} onChange={(e) => onChange(e.target.value)} /></label>
    <div className="accents3" role="group" aria-label={`练习 ${item.exercise} 插入法语字母`}>{['é', 'è', 'ê', 'ë', 'à', 'â', 'î', 'ï', 'ô', 'û', 'ù', 'ç', 'œ', '’'].map((s) => <button type="button" key={s} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(s)}>{s}</button>)}</div>
    <p className="note3">{value.trim() ? value.trim().split(/\s+/u).length : 0} 词 · {value.length} 字符</p>
  </div>
}

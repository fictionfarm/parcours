import { useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { SpeakerHigh, Copy, Table } from '@phosphor-icons/react'
import { useContextMenuRegion } from '../ui/contextMenuRegistry'
import { useSpeech } from '../ui/useSpeech'

export function useConjugationMenu() {
  const root = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const speech = useSpeech()
  useContextMenuRegion(root, ({ target }) => {
    const form = target.closest<HTMLElement>('[data-menu-form]')
    if (!form || !root.current?.contains(form)) return []
    const verb = form.dataset.menuVerb
    const text = form.dataset.menuForm
    if (!verb || !text) return []
    return [
      {
        id: 'form-speak',
        label: '朗读',
        icon: <SpeakerHigh aria-hidden="true" />,
        run: () => speech.speak(form.dataset.menuSpeech ?? text),
      },
      {
        id: 'form-table',
        label: '打开该动词变位表',
        icon: <Table aria-hidden="true" />,
        run: () => {
          void navigate(`/verbs/${encodeURIComponent(verb)}`)
        },
      },
      {
        id: 'form-copy',
        label: '复制',
        icon: <Copy aria-hidden="true" />,
        separator: true,
        run: () => navigator.clipboard.writeText(text),
      },
    ]
  })
  return root
}

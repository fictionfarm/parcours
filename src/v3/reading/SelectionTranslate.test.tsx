import { PlayerProvider } from '../shell/PlayerProvider'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { READING_TOOLS_ATTRIBUTE, SelectionTranslate, type TranslateServices } from './SelectionTranslate'

const rangeRect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1040, 700))
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(300, 150, 50, 25) })
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); window.getSelection()?.removeAllRanges()
  if (rangeRect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', rangeRect)
  else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

function Reader({ services }: { services: TranslateServices }) {
  const main = useRef<HTMLElement>(null)
  return <><main ref={main}><p lang="fr">Le poète arrive.</p></main><SelectionTranslate root={main} services={services} /></>
}

describe('v3 selection toolbar', () => {
  it('preserves the toolbar and selection across a delayed reader scroll and rerender, sending only on click', async () => {
    const translate = vi.fn<TranslateServices['translate']>().mockResolvedValue({ kind: 'lexical', selection: 'poète', lemma: 'poète', partOfSpeech: '名词', gender: 'm', meaningZh: '诗人', translationZh: '', noteZh: '', cached: false })
    const services = { translate, speak: vi.fn<TranslateServices['speak']>() }
    const user = userEvent.setup()
    const view = render(<Reader services={services} />, { wrapper: PlayerProvider })
    const paragraph = screen.getByText('Le poète arrive.')
    const range = document.createRange()
    range.setStart(paragraph.firstChild!, 3); range.setEnd(paragraph.firstChild!, 8)
    window.getSelection()!.addRange(range)
    fireEvent.pointerUp(paragraph)
    const toolbar = await screen.findByRole('toolbar', { name: '划词工具' })
    expect(translate).not.toHaveBeenCalled()
    fireEvent.scroll(screen.getByRole('main'))
    view.rerender(<Reader services={services} />)
    expect(screen.getByRole('toolbar', { name: '划词工具' })).toBe(toolbar)
    expect(window.getSelection()?.toString()).toBe('poète')
    await user.click(screen.getByRole('button', { name: '翻译' }))
    expect(await screen.findByText('诗人')).toBeVisible()
    expect(screen.getByRole('dialog')).toHaveTextContent('DeepSeek flash')
    expect(translate).toHaveBeenCalledWith({ selection: 'poète', context: 'Le poète arrive.' }, expect.any(AbortSignal))
    expect(translate).toHaveBeenCalledOnce()
  })

  it('app-wide tools leave selections inside a reader body to that reader, and still serve the rest of main', async () => {
    const services = { translate: vi.fn<TranslateServices['translate']>(), speak: vi.fn<TranslateServices['speak']>() }
    function Shell() {
      const main = useRef<HTMLElement>(null), body = useRef<HTMLElement>(null)
      return <>
        <main ref={main}>
          <p lang="fr">Une consigne simple.</p>
          <article ref={body} {...{ [READING_TOOLS_ATTRIBUTE]: '' }}><p lang="fr">Le poète arrive.</p></article>
        </main>
        <SelectionTranslate root={main} services={services} skip={`[${READING_TOOLS_ATTRIBUTE}]`} />
        <SelectionTranslate root={body} services={services} />
      </>
    }
    render(<Shell />, { wrapper: PlayerProvider })
    const select = (text: string, from: number, to: number) => {
      const paragraph = screen.getByText(text)
      const range = document.createRange()
      range.setStart(paragraph.firstChild!, from); range.setEnd(paragraph.firstChild!, to)
      window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range)
      fireEvent.pointerUp(paragraph)
    }
    select('Le poète arrive.', 3, 8)
    await screen.findByRole('toolbar', { name: '划词工具' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(screen.getAllByRole('toolbar', { name: '划词工具' })).toHaveLength(1)
    select('Une consigne simple.', 4, 12)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(screen.getAllByRole('toolbar', { name: '划词工具' })).toHaveLength(1)
    expect(services.translate).not.toHaveBeenCalled()
  })
})

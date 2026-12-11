import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { frenchSpeech } from '../api'
import { createPlayer } from '../shell/player'
import { PlayerContext } from '../shell/playerContext'
import { SupplementalNotes } from './SupplementalNotes'

vi.mock('../../../content/notes/notes.json', async () => ({ default: (await import('../../../tests/fixtures/supplementalNotes.json')).default }))
vi.mock('../api', () => ({ frenchSpeech: vi.fn() }))
let detach: () => void, player: ReturnType<typeof createPlayer>
beforeEach(() => {
  player = createPlayer(document.createElement('audio')); detach = player.attach()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('playing')); return Promise.resolve() })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${crypto.randomUUID()}`), revokeObjectURL: vi.fn() }))
  vi.mocked(frenchSpeech).mockReset().mockResolvedValue(new Blob(['self-authored-audio'], { type: 'audio/wav' }))
})
afterEach(() => { cleanup(); detach(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const open = (placement: string) => render(<MemoryRouter><PlayerContext.Provider value={player}><SupplementalNotes placement={placement} /></PlayerContext.Provider></MemoryRouter>)

it.each([
  ['unit:latelier-a1:2', ['名词阴阳性']], ['unit:latelier-b1:0', ['名词阴阳性']],
  ['unit:latelier-b1:2', ['颜色形容词']], ['unit:latelier-b1:3', ['口语截短词']],
  ['tense:present', ['现在时']], ['verbs', ['现在时']], ['tense:passe-simple', ['文学时态']], ['literature', ['文学时态']],
  ['writing:A2', ['重音符号']], ['speaking:mainline-latelier-a1-8-speak', ['打电话']],
  ['exam:B2:po', ['介绍文档', '辩论用语']], ['exam:B2:pe', ['辩论用语']],
])('shows only the adopted topics at %s', (placement, titles) => {
  open(placement)
  const region = screen.getByRole('region', { name: '补充讲解' })
  expect(within(region).getAllByRole('button')).toHaveLength(titles.length)
  for (const title of titles) expect(within(region).getByRole('button', { name: new RegExp(title) })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('这是一份用于界面验证的自编讲解。')).not.toBeInTheDocument()
  expect(frenchSpeech).not.toHaveBeenCalled()
})
it.each(['writing:A1', 'writing:B1', 'exam:B1:po', 'exam:B2:ce', 'unit:latelier-b1:1', 'unit:latelier-a1:3', 'tense:imparfait', 'settings'])('renders no entry for nonmatching context %s', (placement) => {
  const view = open(placement); expect(view.container).toBeEmptyDOMElement()
})
it('opens, scrolls and closes by keyboard, returning focus to the entry without a dialog', async () => {
  const user = userEvent.setup(); open('writing:A2')
  await user.tab(); const trigger = screen.getByRole('button', { name: /补充讲解/ }); expect(trigger).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const body = screen.getByRole('region', { name: /补充讲解 ·/ })
  await user.tab(); expect(body).toHaveFocus()
  expect(body).toHaveAttribute('tabindex', '0'); expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.keyboard('{PageDown}{Escape}')
  expect(trigger).toHaveFocus(); expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('region', { name: /补充讲解 ·/ })).not.toBeInTheDocument()
  expect(frenchSpeech).not.toHaveBeenCalled()
})
it('opens one topic at a time and resets disclosure on context change', async () => {
  const user = userEvent.setup(), view = open('exam:B2:po')
  const triggers = screen.getAllByRole('button')
  await user.click(triggers[0]); await user.click(triggers[1])
  expect(triggers[0]).toHaveAttribute('aria-expanded', 'false'); expect(triggers[1]).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getAllByRole('region', { name: /补充讲解 ·/ })).toHaveLength(1)
  view.rerender(<MemoryRouter><PlayerContext.Provider value={player}><SupplementalNotes placement="exam:B2:pe" /></PlayerContext.Provider></MemoryRouter>)
  expect(screen.getByRole('button', { name: /补充讲解/ })).toHaveAttribute('aria-expanded', 'false')
})
it('uses the existing single player, announces synthesis/play state, and stops when the note closes', async () => {
  const user = userEvent.setup(); open('writing:A2')
  await user.tab(); await user.keyboard('{Enter}{Tab}{Tab}')
  const speech = screen.getByRole('button', { name: '朗读 ‹Un ballon violet flotte près du hangar.›' })
  expect(speech).toHaveFocus()
  let resolve!: (blob: Blob) => void
  vi.mocked(frenchSpeech).mockReturnValueOnce(new Promise((done) => { resolve = done }))
  await user.keyboard('{Enter}'); expect(speech).toHaveAttribute('aria-busy', 'true')
  await act(async () => { resolve(new Blob(['fixture'])); await Promise.resolve() })
  await waitFor(() => expect(speech).toHaveAttribute('aria-pressed', 'true'))
  expect(player.getSnapshot().source?.title).toBe('朗读 · Un ballon violet flotte près du hangar.')
  // A clicked reading: default speed, no signal, marked on demand.
  expect(frenchSpeech).toHaveBeenCalledWith('Un ballon violet flotte près du hangar.', 1, undefined, true)
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: /补充讲解/ })).toHaveFocus()
  expect(player.getSnapshot().source).toBeUndefined()
})

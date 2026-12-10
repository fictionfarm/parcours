import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applySavedAppearance, MOTION_KEY, READING_SIZE_KEY, reducedMotionQuery, savedMotion, savedReadingSize, setMotion, setReadingSize } from './appearance'
import { PLAYBACK_RATE_KEY, savedPlaybackRate, savePlaybackRate } from './playbackPreference'

const root = document.documentElement
let values: Map<string, string>
beforeEach(() => {
  values = new Map()
  vi.stubGlobal('localStorage', { getItem: (name: string) => values.get(name) ?? null, setItem: (name: string, value: string) => values.set(name, value), removeItem: (name: string) => values.delete(name) })
})
afterEach(() => { vi.unstubAllGlobals(); delete root.dataset.readingSize; delete root.dataset.reducedMotion })

describe('appearance preferences', () => {
  it('leaves <html> untouched at the defaults', () => {
    applySavedAppearance()
    expect(savedReadingSize()).toBe('medium'); expect(savedMotion()).toBe('system')
    expect(root.dataset.readingSize).toBeUndefined(); expect(root.dataset.reducedMotion).toBeUndefined()
  })

  it('puts the remembered reading size and motion on before the first paint', () => {
    values.set(READING_SIZE_KEY, 'small'); values.set(MOTION_KEY, 'reduce')
    applySavedAppearance()
    expect(root.dataset.readingSize).toBe('small'); expect(root.dataset.reducedMotion).toBe('on')
    setReadingSize('medium'); setMotion('system')
    expect(values.get(READING_SIZE_KEY)).toBe('medium'); expect(values.get(MOTION_KEY)).toBe('system')
    expect(root.dataset.readingSize).toBeUndefined(); expect(root.dataset.reducedMotion).toBeUndefined()
    values.set(READING_SIZE_KEY, 'huge')
    expect(savedReadingSize()).toBe('medium')
  })

  it('reads reduced motion from the system or from 设置, and tells listeners when 设置 changes', () => {
    const query = reducedMotionQuery()
    const change = vi.fn()
    query.addEventListener('change', change)
    expect(query.matches).toBe(false)
    setMotion('reduce')
    expect(query.matches).toBe(true); expect(change).toHaveBeenCalledOnce()
    setMotion('reduce'); expect(change).toHaveBeenCalledOnce()
    query.removeEventListener('change', change)
    setMotion('system'); expect(change).toHaveBeenCalledOnce()
    const system = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList)
    expect(reducedMotionQuery().matches).toBe(true)
    system.mockRestore()
  })

  it('marks <html> for the system’s reduced motion too, so CSS has one fallback, and follows the system while running', () => {
    let reduce = true
    const listeners: (() => void)[] = []
    const dispatch = vi.fn()
    const win = { document, dispatchEvent: dispatch, matchMedia: () => ({ get matches() { return reduce }, addEventListener: (_: string, listener: () => void) => listeners.push(listener) }) } as unknown as Window
    applySavedAppearance(win)
    expect(root.dataset.reducedMotion).toBe('on')
    // 跟随系统 with the system reducing: still on.
    setMotion('system', false, win); expect(root.dataset.reducedMotion).toBe('on')
    dispatch.mockClear()
    reduce = false; listeners.forEach((listener) => listener())
    expect(root.dataset.reducedMotion).toBeUndefined()
    // The system's own change event reaches reducedMotionQuery(); no second one is sent.
    expect(dispatch).not.toHaveBeenCalled()
    values.set(MOTION_KEY, 'reduce'); listeners.forEach((listener) => listener())
    expect(root.dataset.reducedMotion).toBe('on')
    applySavedAppearance(win); expect(listeners).toHaveLength(1)
  })

  it('keeps only the three player speeds', () => {
    expect(savedPlaybackRate()).toBe(1)
    savePlaybackRate(1.25); expect(values.get(PLAYBACK_RATE_KEY)).toBe('1.25'); expect(savedPlaybackRate()).toBe(1.25)
    values.set(PLAYBACK_RATE_KEY, '2'); expect(savedPlaybackRate()).toBe(1)
  })
})

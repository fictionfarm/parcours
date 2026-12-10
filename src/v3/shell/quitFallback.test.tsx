import { act, cleanup, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { learnApi, mainlineApi } from '../api'
import * as free from '../learn/freeReading'
import { LITERATURE } from '../learn/reading'
import { forgetQuitFallback, installQuitFallback, installQuitHandler } from './quitFallback'

const clear = () => { forgetQuitFallback(); delete window.__parcoursPrepareToQuit; delete window.__parcoursCancelQuit }

describe('quit handler before and after the app mounts', () => {
  beforeEach(clear)
  afterEach(async () => {
    await act(async () => { cleanup(); await Promise.resolve() })
    vi.restoreAllMocks(); window.location.hash = ''; clear()
  })

  it('answers saved while only the first-run guide is up', async () => {
    installQuitFallback()
    expect(typeof window.__parcoursPrepareToQuit).toBe('function')
    expect(await window.__parcoursPrepareToQuit?.()).toEqual({ status: 'saved' })
    expect(() => window.__parcoursCancelQuit?.()).not.toThrow()
  })

  it('does not replace a handler that is already registered', () => {
    const prepare = vi.fn(() => Promise.resolve({ status: 'failed', stage: 'draft' } as const))
    window.__parcoursPrepareToQuit = prepare
    installQuitFallback()
    expect(window.__parcoursPrepareToQuit).toBe(prepare)
  })

  it('a mounted handler replaces the stand-in and its cleanup restores it only while current', async () => {
    installQuitFallback()
    const fallback = window.__parcoursPrepareToQuit
    const first = installQuitHandler(() => Promise.resolve({ status: 'failed', stage: 'draft' } as const), () => undefined)
    expect(await window.__parcoursPrepareToQuit?.()).toEqual({ status: 'failed', stage: 'draft' })
    const second = installQuitHandler(() => Promise.resolve({ status: 'saved' } as const), () => undefined)
    const current = window.__parcoursPrepareToQuit
    first()
    expect(window.__parcoursPrepareToQuit).toBe(current)
    second()
    expect(window.__parcoursPrepareToQuit).toBe(fallback)
    expect(await window.__parcoursPrepareToQuit?.()).toEqual({ status: 'saved' })
  })

  it('cleanup without a stand-in removes the globals, as on dev pages', () => {
    installQuitHandler(() => Promise.resolve({ status: 'saved' } as const), () => undefined)()
    expect(window.__parcoursPrepareToQuit).toBeUndefined()
    expect(window.__parcoursCancelQuit).toBeUndefined()
  })

  it('the app’s QuitHook takes over from the stand-in under StrictMode and hands it back on unmount', async () => {
    HTMLElement.prototype.scrollTo = vi.fn()
    HTMLElement.prototype.scrollIntoView = vi.fn()
    vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue([])
    vi.spyOn(free, 'observeFreeReading').mockImplementation(() => vi.fn())
    vi.spyOn(learnApi, 'records').mockResolvedValue({ directory: '/tmp/quit-fallback-test', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] })
    window.location.hash = `/library/literature/${LITERATURE[0].id}`

    installQuitFallback()
    const fallback = window.__parcoursPrepareToQuit
    const view = render(<StrictMode><App /></StrictMode>)
    await screen.findByRole('heading', { name: LITERATURE[0].title })
    expect(typeof window.__parcoursPrepareToQuit).toBe('function')
    expect(window.__parcoursPrepareToQuit).not.toBe(fallback)
    await act(async () => { expect(await window.__parcoursPrepareToQuit?.()).toEqual({ status: 'saved' }) })

    await act(async () => { view.unmount(); await Promise.resolve() })
    expect(window.__parcoursPrepareToQuit).toBe(fallback)
  })
})

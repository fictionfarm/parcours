import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ drafts: vi.fn(), errorDrafts: vi.fn(), materialDrafts: vi.fn(), lessonDrafts: vi.fn(), writingDrafts: vi.fn(), sync: vi.fn() }))
vi.mock('@/lib/practicePersistence', () => ({ flushPracticeDraftWrites: mocks.drafts }))
vi.mock('@/lib/errorRetestPersistence', () => ({ flushErrorRetestDraftWrites: mocks.errorDrafts }))
vi.mock('@/lib/materialStudy', () => ({ flushMaterialStudyWrites: mocks.materialDrafts }))
vi.mock('@/lib/lessonStudyPersistence', () => ({ flushLessonStudyWrites: mocks.lessonDrafts }))
vi.mock('@/lib/writingDraftFlush', () => ({ flushWritingDraftWrites: mocks.writingDrafts }))
vi.mock('@/sync/client', () => ({ localSyncClient: { syncNow: mocks.sync } }))
vi.mock('@/lib/platform', () => ({ isMacApp: true }))

beforeEach(() => {
  vi.resetModules()
  mocks.drafts.mockReset().mockResolvedValue(undefined)
  mocks.errorDrafts.mockReset().mockResolvedValue(undefined)
  mocks.materialDrafts.mockReset().mockResolvedValue(undefined)
  mocks.lessonDrafts.mockReset().mockResolvedValue(undefined)
  mocks.writingDrafts.mockReset().mockResolvedValue(undefined)
  mocks.sync.mockReset().mockResolvedValue(undefined)
  document.body.innerHTML = '<main id="root"><input /></main>'
})
afterEach(() => { document.body.innerHTML = '' })

describe('native quit flush bridge', () => {
  it('waits for guided drafts and keeps quit blocked until a failed draft can be saved', async () => {
    let fail!: (error: Error) => void
    mocks.lessonDrafts.mockReturnValueOnce(new Promise<void>((_, reject) => { fail = reject }))
    const { prepareToQuit } = await import('./nativeQuit')
    const save = prepareToQuit()
    await vi.waitFor(() => expect(mocks.lessonDrafts).toHaveBeenCalledOnce())
    expect(mocks.sync).not.toHaveBeenCalled()
    fail(new Error('draft unavailable'))
    await expect(save).resolves.toEqual({ status: 'failed', stage: 'draft' })
    expect(mocks.sync).not.toHaveBeenCalled()
    await expect(prepareToQuit()).resolves.toEqual({ status: 'saved' })
  })
  it('waits for material study writes before exporting the mirror', async () => {
    let finish!: () => void
    mocks.materialDrafts.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
    const { prepareToQuit } = await import('./nativeQuit')
    const save = prepareToQuit()
    await vi.waitFor(() => expect(mocks.materialDrafts).toHaveBeenCalledOnce())
    expect(mocks.sync).not.toHaveBeenCalled()
    finish()
    await expect(save).resolves.toEqual({ status: 'saved' })
  })
  it('waits for the active writing draft before the final mirror sync', async () => {
    let finish!: () => void
    mocks.writingDrafts.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
    const { prepareToQuit } = await import('./nativeQuit')
    const save = prepareToQuit()
    await vi.waitFor(() => expect(mocks.writingDrafts).toHaveBeenCalledOnce())
    expect(mocks.sync).not.toHaveBeenCalled()
    finish()
    await expect(save).resolves.toEqual({ status: 'saved' })
  })
  it('reports material save failures and allows a quit save retry', async () => {
    mocks.materialDrafts.mockRejectedValueOnce(new Error('write unavailable'))
    const { prepareToQuit } = await import('./nativeQuit')
    await expect(prepareToQuit()).resolves.toEqual({ status: 'failed', stage: 'draft' })
    expect(mocks.sync).not.toHaveBeenCalled()
    await expect(prepareToQuit()).resolves.toEqual({ status: 'saved' })
  })
  it('waits for error retest drafts and refuses a mirror when their save fails', async () => {
    mocks.errorDrafts.mockRejectedValueOnce(new Error('storage failure'))
    const { prepareToQuit } = await import('./nativeQuit')
    await expect(prepareToQuit()).resolves.toEqual({ status: 'failed', stage: 'draft' })
    expect(mocks.sync).not.toHaveBeenCalled()
    await expect(prepareToQuit()).resolves.toEqual({ status: 'saved' })
    expect(mocks.errorDrafts).toHaveBeenCalledTimes(2)
  })
  it('blocks editing and awaits draft completion before a fresh mirror sync', async () => {
    let completeDraft!: () => void
    mocks.drafts.mockReturnValue(new Promise<void>((resolve) => { completeDraft = resolve }))
    const { prepareToQuit } = await import('./nativeQuit')
    const save = prepareToQuit()
    expect(prepareToQuit()).toBe(save)
    expect(document.getElementById('root')!.inert).toBe(true)
    await vi.waitFor(() => expect(mocks.drafts).toHaveBeenCalledOnce())
    expect(mocks.sync).not.toHaveBeenCalled()
    completeDraft()
    await expect(save).resolves.toEqual({ status: 'saved' })
    expect(mocks.sync).toHaveBeenCalledWith({ requireFresh: true })
    window.__parcoursCancelQuit!()
    expect(document.getElementById('root')!.inert).toBe(false)
  })

  it('reports draft failure without syncing or exposing the underlying error', async () => {
    mocks.drafts.mockRejectedValue(new Error('private failure detail'))
    const { prepareToQuit } = await import('./nativeQuit')
    await expect(prepareToQuit()).resolves.toEqual({ status: 'failed', stage: 'draft' })
    expect(mocks.sync).not.toHaveBeenCalled()
  })

  it('reports mirror failure and permits a new save attempt', async () => {
    mocks.sync.mockRejectedValueOnce(new Error('private transport detail'))
    const { prepareToQuit } = await import('./nativeQuit')
    await expect(prepareToQuit()).resolves.toEqual({ status: 'failed', stage: 'mirror' })
    await expect(prepareToQuit()).resolves.toEqual({ status: 'saved' })
    expect(mocks.drafts).toHaveBeenCalledTimes(2)
  })

  it('does not reuse a timed-out attempt after cancelling quit and editing again', async () => {
    let finishOld!: () => void
    mocks.sync.mockReturnValueOnce(new Promise<void>((resolve) => { finishOld = resolve }))
    const { prepareToQuit } = await import('./nativeQuit')
    const oldSave = prepareToQuit()
    await vi.waitFor(() => expect(mocks.sync).toHaveBeenCalledOnce())
    window.__parcoursCancelQuit!()
    const nextSave = prepareToQuit()
    expect(nextSave).not.toBe(oldSave)
    await expect(nextSave).resolves.toEqual({ status: 'saved' })
    finishOld()
    await oldSave
    expect(mocks.drafts).toHaveBeenCalledTimes(2)
  })
})

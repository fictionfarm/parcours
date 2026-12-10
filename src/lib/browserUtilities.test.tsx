import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadJson } from '@/legacy/archiveDownload'

describe('downloadJson', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('downloads formatted JSON and releases the object URL', async () => {
    const createObjectURL = vi.fn((blob: Blob) => {
      void blob
      return 'blob:parcours-backup'
    })
    const revokeObjectURL = vi.fn((url: string) => {
      void url
    })
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURL,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    })
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined)

    const result = await downloadJson('parcours.json', { niveau: 'B2' })

    expect(result).toEqual({ status: 'downloaded', filename: 'parcours.json' })
    expect(createObjectURL).toHaveBeenCalledOnce()
    const [blob] = createObjectURL.mock.calls[0]
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('application/json')
    expect(click).toHaveBeenCalledOnce()

    vi.advanceTimersByTime(999)
    expect(revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:parcours-backup')
  })
})

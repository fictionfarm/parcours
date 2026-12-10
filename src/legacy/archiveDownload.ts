import { requestMacJSONSave } from '@/lib/platform'

export type DownloadJsonResult =
  | { status: 'saved'; filename: string }
  | { status: 'downloaded'; filename: string }
  | { status: 'cancelled'; filename: string }

export async function downloadJson(filename: string, value: unknown): Promise<DownloadJsonResult> {
  const contents = JSON.stringify(value, null, 2)
  const macSave = requestMacJSONSave(filename, contents)
  if (macSave) {
    const result = await macSave
    if (result.status === 'failed') throw new Error(result.message)
    return { status: result.status, filename }
  }

  const blob = new Blob([contents], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  return { status: 'downloaded', filename }
}

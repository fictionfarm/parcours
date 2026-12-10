import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { speakingApi, type TranscriptionStatus } from '../api'
import { TranscriptionSettings } from './TranscriptionSettings'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const missing: TranscriptionStatus = { engine: { available: true }, models: [{ id: 'test-model', label: 'Whisper', description: '', installed: false, recommended: true, expectedBytes: 600000000 }], download: null }
describe('local transcription settings', () => {
  it('checks status only, downloads on request and reads the installed result back', async () => {
    const status = vi.spyOn(speakingApi, 'status').mockResolvedValueOnce(missing).mockResolvedValue({ ...missing, models: [{ ...missing.models[0], installed: true }] })
    const download = vi.spyOn(speakingApi, 'download').mockResolvedValue({})
    render(<TranscriptionSettings />)
    await screen.findByText('Whisper · 约 600 MB')
    expect(download).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '下载推荐模型' }))
    await screen.findByText('Whisper · 已安装')
    expect(download).toHaveBeenCalledExactlyOnceWith('test-model')
    expect(status).toHaveBeenCalledTimes(2)
  })
  it('keeps status errors and download errors retryable', async () => {
    vi.spyOn(speakingApi, 'status').mockRejectedValueOnce(new Error('本机服务没有响应。')).mockResolvedValue(missing)
    vi.spyOn(speakingApi, 'download').mockRejectedValue(new Error('模型下载失败，请检查网络。'))
    render(<TranscriptionSettings />)
    expect(await screen.findByRole('alert')).toHaveTextContent('本机服务没有响应')
    fireEvent.click(screen.getByRole('button', { name: '重新检查转写模型' }))
    fireEvent.click(await screen.findByRole('button', { name: '下载推荐模型' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('模型下载失败')
    expect(screen.getByRole('button', { name: '下载推荐模型' })).toBeEnabled()
  })
})

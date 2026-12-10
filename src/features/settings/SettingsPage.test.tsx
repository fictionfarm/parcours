import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/legacy/useArchiveSyncStatus', () => ({
  useSyncStatus: () => ({ label: '已同步', phase: 'idle', detail: '测试状态' }),
}))
vi.mock('@/sync/client', () => ({
  restoreBackupWithSync: vi.fn(),
  localSyncClient: {
    commitDestructiveReset: vi.fn(),
    commitBackupImport: vi.fn(),
  },
}))
vi.mock('@/lib/api', () => ({
  api: {
    aiStatus: () => new Promise(() => undefined),
    codexStatus: () => new Promise(() => undefined),
    speechStatus: () => Promise.resolve({
      available: true,
      voice: {
        id: 'qwen3-tts-1.7b-fr-8bit', name: 'Qwen3-TTS · 法语自然女声', language: 'fr-FR', gender: 'female',
        sampleRate: 24_000, modelBytes: 3_099_613_617, license: 'Apache 2.0',
        source: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base · MLX 8-bit',
      },
    }),
    frenchSpeech: vi.fn(),
    privateLibrary: () => Promise.resolve({
      configured: true,
      items: [],
      magazines: [],
      counts: { personalDocuments: 3, magazines: 29 },
    }),
    transcriptionStatus: () => Promise.reject(new Error('测试中不启动转录服务')),
    googleDriveStatus: () => new Promise(() => undefined),
  },
}))

import { db } from '@/db/db'
import { api } from '@/lib/api'
import { SettingsPage } from '@/features/settings/SettingsPage'
import type { PlanSettings } from '@/types/domain'

const diagnosticSettings: PlanSettings = {
  id: 'primary',
  startDate: '2026-07-01',
  weeklyMinutes: 600,
  currentLevel: 'A2',
  targetLevel: 'B2',
  placementMode: 'diagnostic',
  placementUpdatedAt: '2026-08-30T08:00:00.000Z',
  placementStartWeek: 11,
  placementCorrect: 6,
  placementTotal: 8,
  placementAccuracy: 0.75,
  placementConfidence: 'medium',
  placementBreakdown: [
    { level: 'A1', correct: 2, total: 2, accuracy: 1 },
    { level: 'A2', correct: 2, total: 2, accuracy: 1 },
    { level: 'B1', correct: 1, total: 2, accuracy: 0.5 },
    { level: 'B2', correct: 1, total: 2, accuracy: 0.5 },
  ],
  createdAt: '2026-07-01T08:00:00.000Z',
  updatedAt: '2026-08-30T08:00:00.000Z',
}

afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  await Promise.all([db.settings.clear(), db.preferences.clear(), db.tasks.clear(), db.vocabulary.clear(), db.writingProjects.clear(), db.errors.clear()])
})

describe('settings loading state', () => {
  it('uses Codex with low effort by default without rewriting a legacy preference', async () => {
    const saved = { id: 'primary' as const, aiModel: 'deepseek-v4-flash', updatedAt: '2026-09-10T00:00:00.000Z' }
    await db.preferences.put(saved)
    vi.spyOn(api, 'aiStatus').mockResolvedValue({ configured: true, reachable: true, source: 'codex', models: ['gpt-6-astra'], reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] })
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)
    expect(await screen.findByLabelText('推理强度')).toHaveValue('low')
    expect(screen.getByText('gpt-6-astra')).toBeVisible()
    expect(screen.queryByLabelText('API Key')).not.toBeInTheDocument()
    expect(await db.preferences.get('primary')).toEqual(saved)
  })

  it('persists the manually chosen effort and restores it after reopening settings', async () => {
    const user = userEvent.setup()
    await db.preferences.put({ id: 'primary', aiModel: 'deepseek-v4-flash', speechSpeed: 0.85, updatedAt: '2026-09-10T00:00:00.000Z' })
    vi.spyOn(api, 'aiStatus').mockResolvedValue({ configured: true, reachable: true, source: 'codex', models: ['gpt-6-astra'], reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] })
    const view = render(<MemoryRouter><SettingsPage /></MemoryRouter>)
    const select = await screen.findByLabelText('推理强度')
    await waitFor(() => expect(select).not.toBeDisabled())
    await user.selectOptions(select, 'high')
    await waitFor(async () => expect(await db.preferences.get('primary')).toMatchObject({ aiReasoningEffort: 'high', aiModel: 'deepseek-v4-flash', speechSpeed: 0.85 }))
    view.unmount()
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByLabelText('推理强度')).toHaveValue('high'))
  })

  it('does not present unresolved local data or AI provenance as an empty configuration', () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)
    expect(screen.getByRole('status')).toHaveTextContent('正在读取设置与本机档案')
    expect(screen.queryByText('尚未配置')).not.toBeInTheDocument()
  })

  it('places restore beside export in the local archive card', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)

    await user.click(await screen.findByRole('button', { name: '本地档案' }))
    expect(await screen.findByRole('button', { name: '导出完整备份' })).toBeVisible()
    expect(screen.getByRole('button', { name: '导入备份' })).toBeVisible()
    expect(screen.getByLabelText('导入学习档案')).toHaveAttribute('hidden')
  })

  it('opens the private-library configuration status directly from its route', async () => {
    render(
      <MemoryRouter initialEntries={['/settings?section=archive#private-library']}>
        <SettingsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: '个人资料库' })).toBeVisible()
    expect(screen.getByText('已自动接入')).toBeVisible()
    expect(screen.getByText('3 份文档 · 29 期杂志')).toBeVisible()
  })

  it('shows the installed speech model and saves the global reading speed', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)

    await user.click(await screen.findByRole('button', { name: '朗读女声' }))
    expect(await screen.findByText('qwen3-tts-1.7b-fr-8bit')).toBeVisible()
    expect(screen.getByText('2956.0 MB')).toBeVisible()
    await user.selectOptions(screen.getByLabelText('朗读速度'), '0.85')
    expect(await db.preferences.get('primary')).toMatchObject({ speechSpeed: 0.85 })
  })

  it('keeps a diagnostic source and result intact when saving unchanged levels', async () => {
    const user = userEvent.setup()
    await db.settings.put(diagnosticSettings)
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)

    await user.click(await screen.findByRole('button', { name: '计划与程度' }))
    expect(await screen.findByText(/当前程度来源：真实诊断作答/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '保存档案' }))

    expect(await screen.findByText('档案内容没有变化；诊断来源与最近诊断记录保持不变。')).toBeVisible()
    expect(await db.settings.get('primary')).toEqual(diagnosticSettings)
    expect(screen.getByLabelText('最近诊断结果')).toBeVisible()
  })

  it('preserves the latest diagnostic card when the current level is manually adjusted', async () => {
    const user = userEvent.setup()
    await db.settings.put(diagnosticSettings)
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)

    await user.click(await screen.findByRole('button', { name: '计划与程度' }))
    await user.selectOptions(screen.getByLabelText('当前程度'), 'B1')
    await user.click(screen.getByRole('button', { name: '保存档案' }))

    await waitFor(async () => expect(await db.settings.get('primary')).toMatchObject({
      currentLevel: 'B1',
      targetLevel: 'B2',
      placementMode: 'self-assessed',
      diagnosticLevel: 'A2',
      diagnosticUpdatedAt: diagnosticSettings.placementUpdatedAt,
      placementStartWeek: 11,
      placementCorrect: 6,
      placementTotal: 8,
    }))
    expect(await screen.findByText(/当前程度来源：用户调整/)).toBeVisible()
    const result = screen.getByLabelText('最近诊断结果')
    expect(result).toBeVisible()
    expect(within(result).getByText('A2')).toBeVisible()
  })
})

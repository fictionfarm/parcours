import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import { RecordsContext } from '../learn/recordsContext'
import { MOTION_KEY, READING_SIZE_KEY } from '../shell/appearance'
import { PLAYBACK_RATE_KEY } from '../shell/playbackPreference'
import type { Player } from '../shell/player'
import { PlayerContext } from '../shell/playerContext'
import { SettingsPage } from './Settings'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const generationStatus = { deepseek: { configured: true, message: '已找到密钥 · 起草和核对用两个不同模型' }, claude: { configured: false, message: '还没有 Claude 密钥' } }
beforeEach(() => { vi.spyOn(api, 'generationServicesStatus').mockResolvedValue(generationStatus) })
describe('reading provider settings', () => {
  it('chooses who drafts questions with a segmented control showing each service status, and saves the choice', async () => {
    vi.spyOn(api.speakingApi, 'status').mockResolvedValue({ engine: { available: true }, models: [], download: null })
    vi.spyOn(api, 'codexStatus').mockResolvedValue({ reachable: false, message: '请先在 Codex 桌面端登录 ChatGPT。' })
    vi.spyOn(api, 'readingProviderStatus').mockResolvedValue({ configured: true, model: 'deepseek-flash', message: '已找到密钥；联网和额度尚未验证。' })
    const save = vi.fn().mockResolvedValue(undefined)
    const records = { directory: '/tmp/settings-service-test', settings: {}, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
    const page = (settings: object) => <RecordsContext.Provider value={{
      records: { ...records, settings }, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), reload: vi.fn(), flush: vi.fn(), saveSettings: save,
    }}><SettingsPage /></RecordsContext.Provider>
    const { rerender } = render(page({}))
    // A new archive (no saved choice) starts on DeepSeek; a saved choice is kept.
    expect(within(screen.getByRole('radiogroup', { name: '出题服务' })).getByRole('radio', { name: 'DeepSeek' })).toBeChecked()
    // Every service with an official API is offered; Codex (the ChatGPT subscription) is not.
    expect(within(screen.getByRole('radiogroup', { name: '出题服务' })).getAllByRole('radio').map((radio) => radio.getAttribute('aria-label') ?? radio.textContent)).toEqual(['DeepSeek', 'Claude', 'OpenAI', 'Gemini'])
    // A profile that chose Codex before is asked to choose again: nothing is checked, nothing is saved for it.
    rerender(page({ generationService: 'codex' }))
    const group = screen.getByRole('radiogroup', { name: '出题服务' })
    expect(within(group).queryByRole('radio', { checked: true })).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('以前选的 Codex 不再提供，请重选一个服务。')
    expect(save).not.toHaveBeenCalled()
    expect(api.codexStatus).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(within(group).getByRole('radio', { name: 'DeepSeek' })).toHaveAttribute('title', '已找到密钥 · 起草和核对用两个不同模型'))
    expect(within(group).getByRole('radio', { name: 'Claude' })).toHaveAttribute('title', '还没有 Claude 密钥')
    expect(within(group).getByRole('radio', { name: 'Claude' })).toHaveAttribute('data-muted', 'true')
    expect(within(group).getByRole('radio', { name: 'DeepSeek' })).not.toHaveAttribute('data-muted')
    // Not ready is said in words, not only by the ring drawn after the name.
    expect(within(group).getByRole('radio', { name: 'Claude' })).toHaveAttribute('aria-description', '还没有 Claude 密钥')
    expect(screen.queryByRole('combobox', { name: '推理强度' })).not.toBeInTheDocument()
    await userEvent.setup().click(within(group).getByRole('radio', { name: 'DeepSeek' }))
    expect(save).toHaveBeenCalledWith({ generationService: 'deepseek' })
    rerender(page({ generationService: 'deepseek' }))
    expect(within(screen.getByRole('radiogroup', { name: '出题服务' })).getByRole('radio', { name: 'DeepSeek' })).toBeChecked()
    expect(screen.getByText('已找到密钥 · 起草和核对用两个不同模型')).toBeInTheDocument()
    expect(screen.getByText(/文稿发给 DeepSeek 出题/)).toBeInTheDocument()
  })
  it('changes the main-line start level in 起点与目标; an archive without one shows A1', async () => {
    vi.spyOn(api.speakingApi, 'status').mockResolvedValue({ engine: { available: true }, models: [], download: null })
    vi.spyOn(api, 'codexStatus').mockResolvedValue({ reachable: false })
    vi.spyOn(api, 'readingProviderStatus').mockResolvedValue({ configured: true, model: 'deepseek-flash', message: '已找到密钥' })
    const save = vi.fn().mockResolvedValue(undefined)
    const records = { directory: '/tmp/settings-start-test', settings: {}, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
    const page = (settings: object) => <RecordsContext.Provider value={{
      records: { ...records, settings }, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), reload: vi.fn(), flush: vi.fn(), saveSettings: save,
    }}><SettingsPage /></RecordsContext.Provider>
    const { rerender } = render(page({}))
    const records7 = screen.getByRole('region', { name: '起点与目标' })
    const group = within(records7).getByRole('radiogroup', { name: '主线起点' })
    expect(within(group).getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['A1', 'A2', 'B1', 'B2'])
    expect(within(group).getByRole('radio', { name: 'A1' })).toBeChecked()
    expect(within(group).getByRole('radio', { name: 'B1' })).toHaveAttribute('title', expect.stringContaining('日常短文'))
    await userEvent.setup().click(within(group).getByRole('radio', { name: 'B1' }))
    expect(save).toHaveBeenCalledExactlyOnceWith({ startLevel: 'B1' })
    rerender(page({ startLevel: 'B1' }))
    expect(within(screen.getByRole('radiogroup', { name: '主线起点' })).getByRole('radio', { name: 'B1' })).toBeChecked()
  })
  it.each([true, false])('shows local key presence (%s), and no Codex status or effort row', async (configured) => {
    vi.spyOn(api.speakingApi, 'status').mockResolvedValue({ engine: { available: true }, models: [], download: null })
    const codex = vi.spyOn(api, 'codexStatus').mockResolvedValue({ reachable: true, reasoningEfforts: ['low', 'medium', 'high'] })
    const reading = vi.spyOn(api, 'readingProviderStatus').mockResolvedValue({ configured, model: 'deepseek-flash', message: configured ? '已找到密钥；联网和额度尚未验证。' : '没有找到 DeepSeek 密钥，暂时不能翻译或讲解。' })
    const explain = vi.spyOn(api, 'explainParagraph')
    const save = vi.fn().mockResolvedValue(undefined)
    render(<RecordsContext.Provider value={{
      records: { directory: '/tmp/settings-test', settings: { dailyMinutes: 35, reasoningEffort: 'medium', generationService: 'deepseek' as const }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] },
      recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), reload: vi.fn(), flush: vi.fn(), saveSettings: save,
    }}><SettingsPage /></RecordsContext.Provider>)
    expect(screen.getByText('划词翻译与段落讲解')).toBeInTheDocument()
    expect(screen.getByText('DeepSeek flash')).toBeInTheDocument()
    expect(screen.getByText('出题、批改与重新讲解')).toBeInTheDocument()
    expect(screen.getByText(/DeepSeek 再只看节目名和候选题做一遍盲猜筛选/)).toBeInTheDocument()
    expect(screen.queryByText('材料练习记录')).not.toBeInTheDocument()
    expect(await screen.findByText(configured ? '已找到密钥；联网和额度尚未验证。' : '没有找到 DeepSeek 密钥，暂时不能翻译或讲解。')).toBeInTheDocument()
    // The effort row is shown only for a service that takes one: DeepSeek does not.
    expect(screen.queryByRole('combobox', { name: /推理强度/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Codex/)).not.toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
    expect(codex).not.toHaveBeenCalled()
    expect(reading).toHaveBeenCalledOnce()
    expect(explain).not.toHaveBeenCalled()
  })
})

it('offers no glass tint, which only the demo preview ever read, and says what is still waiting to be saved', async () => {
  document.documentElement.dataset.demo = 'on'
  vi.spyOn(api.speakingApi, 'status').mockResolvedValue({ engine: { available: true }, models: [], download: null })
  vi.spyOn(api, 'readingProviderStatus').mockResolvedValue({ configured: false, model: 'deepseek-flash', message: '演示中尚未配置。' })
  const retry = vi.fn().mockResolvedValue(undefined)
  try {
    render(<RecordsContext.Provider value={{
      records: { directory: '/tmp/settings-queue-test', settings: {}, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] },
      recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), reload: vi.fn(), flush: vi.fn(), saveSettings: vi.fn(),
      outboxState: { waiting: 2, stuck: 0, rejected: [], foreign: 0, storageFailed: false, full: false }, retryRecords: retry,
    }}><SettingsPage /></RecordsContext.Provider>)
    expect(await screen.findByText('有 2 条记录还没存上，会自动重试。')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: '现在重试' }))
    expect(retry).toHaveBeenCalledOnce()
    expect(screen.queryByRole('slider', { name: '玻璃色调' })).not.toBeInTheDocument()
  } finally { delete document.documentElement.dataset.demo }
})

describe('settings added in v7', () => {
  const records = { directory: '/tmp/settings-v7-test', settings: { dailyMinutes: 35 as const }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
  // The record queue (outbox.ts): held before a restore is confirmed, released only if it fails.
  const queue = { release: vi.fn(), hold: vi.fn() }
  beforeEach(() => { queue.release = vi.fn(); queue.hold = vi.fn(() => ({ release: queue.release })) })
  function setup(player?: Partial<Player>, shown: typeof records & { damagedFiles?: { name: string; at: string }[] } = records) {
    vi.spyOn(api.speakingApi, 'status').mockResolvedValue({ engine: { available: true }, models: [], download: null })
    vi.spyOn(api, 'codexStatus').mockResolvedValue({ reachable: false })
    vi.spyOn(api, 'readingProviderStatus').mockResolvedValue({ configured: false, model: 'deepseek-flash', message: '没有密钥。' })
    const page = <RecordsContext.Provider value={{
      records: shown, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), reload: vi.fn(), flush: vi.fn(), saveSettings: vi.fn(), holdRecordQueue: queue.hold,
    }}><SettingsPage /></RecordsContext.Provider>
    render(player ? <PlayerContext.Provider value={player as Player}>{page}</PlayerContext.Provider> : page)
    return userEvent.setup()
  }
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (name: string) => values.get(name) ?? null, setItem: (name: string, value: string) => values.set(name, value), removeItem: (name: string) => values.delete(name) })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete document.documentElement.dataset.readingSize; delete document.documentElement.dataset.reducedMotion
  })

  it('keeps reading size, motion and the starting speed on this Mac, and applies them at once', async () => {
    const setRate = vi.fn()
    const user = setup({ setRate })
    const size = screen.getByRole('radiogroup', { name: '阅读字号' })
    expect(within(size).getByRole('radio', { name: '中' })).toBeChecked()
    await user.click(within(size).getByRole('radio', { name: '大' }))
    expect(localStorage.getItem(READING_SIZE_KEY)).toBe('large')
    expect(document.documentElement.dataset.readingSize).toBe('large')
    const motion = screen.getByRole('radiogroup', { name: '动效' })
    expect(within(motion).getByRole('radio', { name: '跟随系统' })).toBeChecked()
    await user.click(within(motion).getByRole('radio', { name: '减少' }))
    expect(localStorage.getItem(MOTION_KEY)).toBe('reduce')
    expect(document.documentElement.dataset.reducedMotion).toBe('on')
    await user.click(within(screen.getByRole('radiogroup', { name: '朗读默认速度' })).getByRole('radio', { name: '0.75×' }))
    expect(localStorage.getItem(PLAYBACK_RATE_KEY)).toBe('0.75')
    expect(setRate).toHaveBeenCalledWith(0.75)
    expect(screen.getByText(__APP_VERSION__)).toBeInTheDocument()
  })

  it('says on 保存位置 which damaged files were kept beside themselves', async () => {
    setup(undefined, { ...records, damagedFiles: [{ name: 'settings.json.damaged-0123456789ab', at: '2026-12-06T10:00:00.000Z' }] })
    expect(await screen.findByText('有 1 个文件读不懂，原内容已另存为 settings.json.damaged-0123456789ab')).toBeInTheDocument()
  })

  it('exports a backup with a steady button, then shows it in Finder; errors stay on the row', async () => {
    let finish!: (value: api.BackupExport) => void
    const exportBackup = vi.spyOn(api.settingsApi, 'exportBackup').mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const reveal = vi.spyOn(api.settingsApi, 'revealLearnFolder').mockRejectedValueOnce(new Error('只有在 Parcours App 里才能在访达中显示。')).mockResolvedValue({ path: '/x' })
    const user = setup()
    await user.click(screen.getAllByRole('button', { name: '在访达中显示' })[0])
    expect(reveal).toHaveBeenCalledWith('records')
    expect(await screen.findByText('只有在 Parcours App 里才能在访达中显示。')).toHaveAttribute('role', 'alert')
    const button = screen.getByRole('button', { name: '导出一份备份' })
    await user.click(button)
    expect(exportBackup).toHaveBeenCalledOnce()
    expect(button).toHaveAttribute('aria-busy', 'true'); expect(button).toBeDisabled()
    finish({ path: '/tmp/Downloads/Parcours 学习记录 2026-11-25 0905.zip', name: 'Parcours 学习记录 2026-11-25 0905.zip', bytes: 120 })
    expect(await screen.findByText('已导出 Parcours 学习记录 2026-11-25 0905.zip')).toBeInTheDocument()
    expect(button).toHaveTextContent('导出一份备份'); expect(button).toHaveAttribute('aria-busy', 'false'); expect(button).toHaveAttribute('data-motion-done', 'true')
    const buttons = screen.getAllByRole('button', { name: '在访达中显示' })
    await user.click(buttons[buttons.length - 1])
    expect(reveal).toHaveBeenLastCalledWith('backup')
    vi.spyOn(api.settingsApi, 'exportBackup').mockRejectedValue(new Error('备份没有导出成功，「下载」里没有留下文件。'))
    await user.click(button)
    expect(await screen.findByText('备份没有导出成功，「下载」里没有留下文件。')).toHaveAttribute('role', 'alert')
  })

  describe('starting again from nothing', () => {
    it('wipes only after the sentence is typed three times, then reloads the app', async () => {
      const reset = vi.spyOn(api.settingsApi, 'resetLearning').mockResolvedValue({ reset: true, safetyBackup: { name: 'x.zip', path: '/x.zip' }, previous: 'learn.before-reset-1' })
      const reload = vi.spyOn(api.appReload, 'toRoot').mockImplementation(() => undefined)
      const user = setup()
      await user.click(screen.getByRole('button', { name: '抹掉重来' }))
      const form = screen.getByRole('form', { name: '确认抹掉学习记录' })
      const field = () => within(form).getByRole('textbox')
      const submit = () => within(form).getByRole('button', { name: /确认 \d \/ 3|抹掉并重新开始/u })
      expect(submit()).toBeDisabled()
      await user.type(field(), "Je suis d'accord{Enter}")
      expect(field()).toHaveValue('')
      expect(within(form).getByText('已输入 1 / 3 次')).toBeInTheDocument()
      await user.type(field(), 'je suis d’accord{Enter}')
      await user.type(field(), 'oui')
      expect(within(form).getByRole('button', { name: '抹掉并重新开始' })).toBeDisabled()
      expect(reset).not.toHaveBeenCalled()
      await user.clear(field())
      await user.type(field(), "Je suis d'accord")
      await user.click(submit())
      expect(reset).toHaveBeenCalledWith(["Je suis d'accord", 'je suis d’accord', "Je suis d'accord"])
      expect(await screen.findByText(/已抹掉，原记录已导出为 x\.zip/u)).toBeInTheDocument()
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce(), { timeout: 3000 })
    })
    it('cancelling asks nothing of the service', async () => {
      const reset = vi.spyOn(api.settingsApi, 'resetLearning')
      const user = setup()
      await user.click(screen.getByRole('button', { name: '抹掉重来' }))
      await user.click(within(screen.getByRole('form', { name: '确认抹掉学习记录' })).getByRole('button', { name: '取消' }))
      expect(screen.queryByRole('form', { name: '确认抹掉学习记录' })).not.toBeInTheDocument()
      expect(reset).not.toHaveBeenCalled()
    })
  })

  describe('restoring from a backup', () => {
    const counts = { attempts: 12, listening: 3, reading: 0, writing: 0, speaking: 0, fluency: 0, words: 40, exams: 0 }
    const preview: api.RestorePreview = { id: 'r-1', fileName: 'Parcours 学习记录 2026-11-20 0930.zip', backupAt: new Date(2026, 10, 20, 9, 30).toISOString(), backupAtFrom: 'name', counts, current: { ...counts, attempts: 20, words: 41 } }
    const zip = () => new File(['PK'], 'Parcours 学习记录 2026-11-20 0930.zip', { type: 'application/zip' })
    const choose = async (user: ReturnType<typeof setup>, file: File) => {
      await user.click(screen.getByRole('button', { name: '选择备份' }))
      await user.upload(screen.getByLabelText('选择备份文件'), file)
    }

    it('previews the chosen zip against today, then replaces the records and reloads the app', async () => {
      const prepare = vi.spyOn(api.settingsApi, 'prepareRestore').mockResolvedValue(preview)
      let finish!: (value: api.RestoreResult) => void
      const confirm = vi.spyOn(api.settingsApi, 'confirmRestore').mockReturnValue(new Promise((resolve) => { finish = resolve }))
      const reload = vi.spyOn(api.appReload, 'toRoot').mockImplementation(() => undefined)
      const user = setup()
      expect(screen.getByText('替换前会先把现在的记录导出到「下载」')).toBeInTheDocument()
      await choose(user, zip())
      expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ name: 'Parcours 学习记录 2026-11-20 0930.zip' }))
      const box = await screen.findByRole('group', { name: '备份内容' })
      expect(within(box).getByText(/答题 12 · 听力 3 · 生词 40$/u)).toBeInTheDocument()
      expect(within(box).getByText('现在：答题 20 · 听力 3 · 生词 41')).toBeInTheDocument()
      expect(within(box).getByText(/2026年11月20日/u)).toBeInTheDocument()
      // Nothing else touches the records while a preview waits.
      expect(screen.getByRole('button', { name: '导出一份备份' })).toBeDisabled()
      expect(screen.getByRole('button', { name: '选择备份' })).toBeDisabled()
      const replace = within(box).getByRole('button', { name: '用这份备份替换当前学习记录' })
      let confirmsBeforeHold = -1
      queue.hold.mockImplementation(() => { confirmsBeforeHold = confirm.mock.calls.length; return { release: queue.release } })
      await user.click(replace)
      expect(confirm).toHaveBeenCalledWith('r-1')
      // The queue stops before the request goes out, so nothing queued reaches the restored records.
      expect(confirmsBeforeHold).toBe(0)
      expect(replace).toBeDisabled(); expect(within(box).getByRole('button', { name: '取消' })).toBeDisabled()
      finish({ restored: true, safetyBackup: { name: 'Parcours 学习记录 2026-11-26 1000.zip', path: '/x' }, previous: 'learn.before-restore-20261126-100000', counts })
      expect(await screen.findByText('已恢复，原记录已导出为 Parcours 学习记录 2026-11-26 1000.zip。正在重新载入…')).toHaveAttribute('role', 'status')
      // Records still queued belonged to the replaced folder: they stay out.
      expect(queue.release).not.toHaveBeenCalled()
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce(), { timeout: 3000 })
    })

    it('cancelling drops the staged copy and gives the buttons back', async () => {
      vi.spyOn(api.settingsApi, 'prepareRestore').mockResolvedValue(preview)
      const cancel = vi.spyOn(api.settingsApi, 'cancelRestore').mockResolvedValue({ cancelled: true })
      const confirm = vi.spyOn(api.settingsApi, 'confirmRestore')
      const user = setup()
      await choose(user, zip())
      await user.click(within(await screen.findByRole('group', { name: '备份内容' })).getByRole('button', { name: '取消' }))
      expect(cancel).toHaveBeenCalledWith('r-1')
      expect(confirm).not.toHaveBeenCalled()
      expect(screen.queryByRole('group', { name: '备份内容' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: '导出一份备份' })).toBeEnabled()
      expect(screen.getByRole('button', { name: '选择备份' })).toBeEnabled()
    })

    it('says why a file is refused, and why a restore stopped, on the row', async () => {
      const prepare = vi.spyOn(api.settingsApi, 'prepareRestore').mockRejectedValueOnce(new Error('这不是 Parcours 导出的学习记录备份（.zip）。')).mockResolvedValue(preview)
      vi.spyOn(api.settingsApi, 'confirmRestore').mockRejectedValue(new Error('当前学习记录没有先导出到「下载」，恢复已取消，学习记录没有改动。'))
      const reload = vi.spyOn(api.appReload, 'toRoot').mockImplementation(() => undefined)
      const user = userEvent.setup({ applyAccept: false })
      setup()
      await choose(user, new File(['x'], 'notes.json'))
      expect(await screen.findByText('请选择「导出一份备份」得到的 .zip 文件。')).toHaveAttribute('role', 'alert')
      expect(prepare).not.toHaveBeenCalled()
      await choose(user, zip())
      expect(await screen.findByText('这不是 Parcours 导出的学习记录备份（.zip）。')).toHaveAttribute('role', 'alert')
      await choose(user, zip())
      await user.click(within(await screen.findByRole('group', { name: '备份内容' })).getByRole('button', { name: '用这份备份替换当前学习记录' }))
      expect(await screen.findByText('当前学习记录没有先导出到「下载」，恢复已取消，学习记录没有改动。')).toHaveAttribute('role', 'alert')
      // Nothing was replaced: the held records go back into the queue.
      expect(queue.release).toHaveBeenCalledOnce()
      expect(screen.queryByRole('group', { name: '备份内容' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: '选择备份' })).toBeEnabled()
      expect(reload).not.toHaveBeenCalled()
    })
  })

  it('keeps Google Drive out of sight until it has been tested', async () => {
    setup()
    expect(await screen.findByRole('button', { name: '重新整理' })).toBeInTheDocument()
    expect(screen.queryByText('Google Drive')).not.toBeInTheDocument()
    expect(screen.queryByText(/Google 客户端 JSON/)).not.toBeInTheDocument()
  })

  it('re-reads the magazines, showing the work under way and what it found', async () => {
    let finish!: (value: api.CahiersRefresh) => void
    const refresh = vi.spyOn(api.settingsApi, 'refreshCahiers').mockReturnValueOnce(new Promise((resolve) => { finish = resolve })).mockRejectedValueOnce(new Error('杂志索引更新意外中止（1）。'))
    const user = setup()
    const button = await screen.findByRole('button', { name: '重新整理' })
    await user.click(button)
    expect(refresh).toHaveBeenCalledOnce()
    expect(screen.getByText('正在整理，可能要几分钟…')).toBeInTheDocument()
    expect(button).toHaveAttribute('aria-busy', 'true')
    finish({ added: [{ title: 'n° 820', articles: 4 }, { title: 'n° 821', articles: 3 }], failed: [], known: 12 })
    expect(await screen.findByText('新增 2 期、7 篇')).toBeInTheDocument()
    await user.click(button)
    expect(await screen.findByText('杂志索引更新意外中止（1）。')).toHaveAttribute('role', 'alert')
  })
})

describe('语音与朗读: this Mac or Google', () => {
  const render2 = (settings: object, gemini: { configured: boolean; message?: string }) => {
    vi.spyOn(api.speakingApi, 'status').mockResolvedValue({ engine: { available: true }, models: [], download: null })
    vi.spyOn(api, 'readingProviderStatus').mockResolvedValue({ configured: true, model: 'deepseek-flash', message: '已找到密钥' })
    vi.spyOn(api, 'generationServicesStatus').mockResolvedValue({ ...generationStatus, gemini })
    vi.spyOn(api.audioAnalysisApi, 'status').mockResolvedValue({ configured: gemini.configured, provider: 'gemini', model: 'gemini-test-model', maxSeconds: 420, maxBytes: 1, message: '' })
    const save = vi.fn().mockResolvedValue(undefined)
    const page = (value: object) => <RecordsContext.Provider value={{
      records: { directory: '/tmp/settings-voice-test', settings: value, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] },
      recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), reload: vi.fn(), flush: vi.fn(), saveSettings: save,
    }}><SettingsPage /></RecordsContext.Provider>
    const view = render(page(settings))
    return { save, rerender: (value: object) => view.rerender(page(value)) }
  }

  it('starts on this Mac, names each model, and saves either choice', async () => {
    const { save, rerender } = render2({}, { configured: true })
    const listen = screen.getByRole('radiogroup', { name: '语音转写' }), read = screen.getByRole('radiogroup', { name: '法语朗读' })
    expect(within(listen).getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['本机', 'Google'])
    expect(within(read).getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['本机', 'Google'])
    expect(within(listen).getByRole('radio', { name: '本机' })).toBeChecked()
    expect(within(read).getByRole('radio', { name: '本机' })).toBeChecked()
    const user = userEvent.setup()
    await user.click(within(listen).getByRole('radio', { name: 'Google' }))
    expect(save).toHaveBeenLastCalledWith({ transcriptionService: 'google' })
    await user.click(within(read).getByRole('radio', { name: 'Google' }))
    expect(save).toHaveBeenLastCalledWith({ speechService: 'google' })
    rerender({ transcriptionService: 'google', speechService: 'google' })
    expect(within(screen.getByRole('radiogroup', { name: '法语朗读' })).getByRole('radio', { name: 'Google' })).toBeChecked()
    expect(screen.queryByText('还没有 Gemini 密钥')).not.toBeInTheDocument()
    // The recording-analysis row names its model too.
    expect(await screen.findByText('Google gemini-test-model')).toBeInTheDocument()
  })

  it('the oral examiner starts as a recording only, and Google is the learner’s own choice', async () => {
    const { save, rerender } = render2({}, { configured: true })
    const examiner = screen.getByRole('radiogroup', { name: '口语考官' })
    expect(within(examiner).getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['只录音', 'Google'])
    expect(within(examiner).getByRole('radio', { name: '只录音' })).toBeChecked()
    expect(screen.getByText('考试口语只在本机录音，没有考官')).toBeInTheDocument()
    await userEvent.setup().click(within(examiner).getByRole('radio', { name: 'Google' }))
    expect(save).toHaveBeenLastCalledWith({ oralExaminerService: 'google' })
    rerender({ oralExaminerService: 'google' })
    expect(screen.getByText('gemini-4-live · 考试口语时你的实时语音和考官指令发给 Google')).toBeInTheDocument()
  })

  it('Google stays offered without a Gemini key, and its row says the key is missing once chosen', async () => {
    const { rerender } = render2({}, { configured: false, message: '还没有 Gemini 密钥' })
    const listen = screen.getByRole('radiogroup', { name: '语音转写' })
    await vi.waitFor(() => expect(within(listen).getByRole('radio', { name: 'Google' })).toHaveAttribute('data-muted', 'true'))
    expect(screen.queryAllByRole('alert').filter((node) => node.textContent === '还没有 Gemini 密钥')).toHaveLength(0)
    rerender({ transcriptionService: 'google', speechService: 'google' })
    expect(screen.getAllByRole('alert').filter((node) => node.textContent === '还没有 Gemini 密钥')).toHaveLength(2)
    rerender({ oralExaminerService: 'google' })
    expect(screen.getAllByRole('alert').filter((node) => node.textContent === '还没有 Gemini 密钥')).toHaveLength(1)
  })
})

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import { RecordsContext } from '../learn/recordsContext'
import { SettingsPage } from './Settings'
import { ClaudeEffortRow, ClaudeKeyRow } from './SettingsClaude'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
// A made-up value; the page never shows it again once saved.
const KEY = 'sk-ant-test-000000000000000000000000'
const missing = { configured: false, message: '还没有 Claude 密钥' }
const found = { configured: true, message: '已找到密钥 · 起草用 claude-opus-5-5，核对用 DeepSeek flash' }

function Harness({ initial }: { initial: api.ClaudeKeyStatus }) {
  const [status, setStatus] = useState(initial)
  return <ClaudeKeyRow status={status} onChange={setStatus} />
}

it('pastes a key into a password field, saves it without showing it again, then offers check and remove', async () => {
  const saveKey = vi.spyOn(api.claudeApi, 'saveKey').mockResolvedValue(found)
  const check = vi.spyOn(api.claudeApi, 'check').mockResolvedValue({ ok: true, message: '连接正常 · 密钥可用' })
  const removeKey = vi.spyOn(api.claudeApi, 'removeKey').mockResolvedValue(missing)
  const user = userEvent.setup()
  render(<Harness initial={missing} />)
  const field = screen.getByLabelText('Claude API 密钥')
  expect(field).toHaveAttribute('type', 'password'); expect(field).toHaveAttribute('placeholder', '粘贴 Claude API 密钥')
  expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
  await user.type(field, ` ${KEY} `)
  await user.click(screen.getByRole('button', { name: '保存' }))
  expect(saveKey).toHaveBeenCalledWith(KEY)
  expect(await screen.findByText('已找到密钥')).toBeInTheDocument()
  expect(screen.queryByLabelText('Claude API 密钥')).not.toBeInTheDocument()
  expect(document.body.innerHTML).not.toContain(KEY)
  // The connection is checked only on request.
  expect(check).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '检查连接' }))
  expect(check).toHaveBeenCalledOnce()
  expect(await screen.findByText('连接正常 · 密钥可用')).toBeInTheDocument()
  // Removing asks first and names whose key goes.
  await user.click(screen.getByRole('button', { name: '移除密钥…' }))
  expect(removeKey).not.toHaveBeenCalled()
  expect(screen.getByText('移除这个档案的 Claude 密钥？其他档案的密钥不受影响。')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '移除' }))
  expect(removeKey).toHaveBeenCalledOnce()
  expect(await screen.findByLabelText('Claude API 密钥')).toHaveValue('')
})

it('names the profile before removing its key, and cancelling removes nothing', async () => {
  const removeKey = vi.spyOn(api.claudeApi, 'removeKey').mockResolvedValue(missing)
  const user = userEvent.setup()
  render(<Harness initial={{ ...found, scope: 'profile', profile: '隔离档案「Parcours-Trial」' }} />)
  expect(screen.getByText('已找到密钥 · 隔离档案「Parcours-Trial」')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '移除密钥…' }))
  expect(screen.getByText('移除隔离档案「Parcours-Trial」的 Claude 密钥？其他档案的密钥不受影响。')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '取消' }))
  expect(removeKey).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '移除密钥…' })).toBeVisible()
})

it('a shared key (saved before keys were per profile) is used but not removed here; a key pasted here is this profile\'s', async () => {
  const removeKey = vi.spyOn(api.claudeApi, 'removeKey')
  const saveKey = vi.spyOn(api.claudeApi, 'saveKey').mockResolvedValue({ ...found, scope: 'profile', profile: '正式档案' })
  const user = userEvent.setup()
  render(<Harness initial={{ ...found, scope: 'shared', profile: '正式档案' }} />)
  expect(screen.getByText('在用所有档案共用的密钥 · 可在这里另存本档案的密钥')).toBeVisible()
  expect(screen.queryByRole('button', { name: /移除/u })).toBeNull()
  expect(screen.getByRole('button', { name: '检查连接' })).toBeVisible()
  await user.type(screen.getByLabelText('Claude API 密钥'), KEY)
  await user.click(screen.getByRole('button', { name: '保存' }))
  expect(saveKey).toHaveBeenCalledWith(KEY)
  expect(await screen.findByText('已找到密钥 · 正式档案')).toBeVisible()
  expect(removeKey).not.toHaveBeenCalled()
})

it('shows a failed check or a refused key on the row', async () => {
  vi.spyOn(api.claudeApi, 'check').mockResolvedValue({ ok: false, message: 'Claude 密钥无效，请在设置中移除后重新粘贴。' })
  const user = userEvent.setup()
  render(<Harness initial={found} />)
  await user.click(screen.getByRole('button', { name: '检查连接' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Claude 密钥无效')
  cleanup()
  vi.spyOn(api.claudeApi, 'saveKey').mockRejectedValue(new Error('这不像 Claude API 密钥，请从 Anthropic 控制台重新复制。'))
  render(<Harness initial={missing} />)
  await user.type(screen.getByLabelText('Claude API 密钥'), 'nope')
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('这不像 Claude API 密钥')
  expect(screen.getByLabelText('Claude API 密钥')).toHaveValue('nope')
})

it('sends the key, removal and check as JSON, so the server can refuse cross-site forms', async () => {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(JSON.stringify(missing), { status: 200 })))
  vi.stubGlobal('fetch', fetch)
  await api.claudeApi.saveKey(KEY); await api.claudeApi.removeKey(); await api.claudeApi.check()
  expect(fetch.mock.calls.map(([url, init]) => [url, init?.method, (init?.headers as Record<string, string>)['Content-Type']])).toEqual([
    ['/api/ai/claude/key', 'POST', 'application/json'], ['/api/ai/claude/key', 'DELETE', 'application/json'], ['/api/ai/claude/check', 'POST', 'application/json'],
  ])
})

it('Claude effort: default plus low to max; a saved ultra reads as max and is not rewritten', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  const { rerender } = render(<ClaudeEffortRow saved="ultra" onChange={onChange} />)
  const select = screen.getByRole('combobox', { name: 'Claude 推理强度' })
  expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['默认', 'low', 'medium', 'high', 'xhigh', 'max'])
  expect(select).toHaveValue('max')
  expect(onChange).not.toHaveBeenCalled()
  await user.selectOptions(select, 'high')
  expect(onChange).toHaveBeenCalledWith('high')
  rerender(<ClaudeEffortRow saved={undefined} onChange={onChange} />)
  expect(select).toHaveValue('')
  await user.selectOptions(select, '默认')
  expect(onChange).toHaveBeenLastCalledWith('')
})

describe('the effort row on the settings page', () => {
  const page = (settings: object, save = vi.fn().mockResolvedValue(undefined)) => <RecordsContext.Provider value={{
    records: { directory: '/tmp/settings-claude-effort-test', settings, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] },
    recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), reload: vi.fn(), flush: vi.fn(), saveSettings: save,
  }}><SettingsPage /></RecordsContext.Provider>
  const stub = () => {
    vi.spyOn(api.speakingApi, 'status').mockResolvedValue({ engine: { available: true }, models: [], download: null })
    vi.spyOn(api, 'codexStatus').mockResolvedValue({ reachable: true, reasoningEfforts: ['low', 'medium', 'high', 'ultra'] })
    vi.spyOn(api, 'readingProviderStatus').mockResolvedValue({ configured: true, model: 'deepseek-flash', message: '翻译密钥已找到' })
    vi.spyOn(api, 'generationServicesStatus').mockResolvedValue({ deepseek: { configured: true, message: 'DeepSeek 可用' }, claude: found })
  }
  it('with Claude chosen: one Claude effort row writing reasoningEffort, and no Codex row beside it', async () => {
    stub()
    const save = vi.fn().mockResolvedValue(undefined)
    render(page({ generationService: 'claude', reasoningEffort: 'ultra' }, save))
    const select = await screen.findByRole('combobox', { name: 'Claude 推理强度' })
    expect(select).toHaveValue('max')
    await screen.findAllByText('已找到密钥')
    expect(screen.queryByRole('combobox', { name: '推理强度' })).not.toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
    await userEvent.setup().selectOptions(select, 'xhigh')
    expect(save).toHaveBeenCalledWith({ reasoningEffort: 'xhigh' })
  })
  it('shows the effort row only for a service that takes one: none with DeepSeek, none for an old Codex choice', async () => {
    stub()
    render(page({ generationService: 'codex', reasoningEffort: 'ultra' }))
    await screen.findByRole('radiogroup', { name: '出题服务' })
    expect(screen.queryByRole('combobox', { name: /推理强度/ })).not.toBeInTheDocument()
    cleanup()
    render(page({ generationService: 'deepseek' }))
    await screen.findByRole('radiogroup', { name: '出题服务' })
    expect(screen.queryByRole('combobox', { name: /推理强度/ })).not.toBeInTheDocument()
  })
})

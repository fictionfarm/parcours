import { useState } from 'react'
import { keyApis, type ClaudeKeyStatus, type KeyedService } from '@/v3/api'
import { Row } from './settingsRows'

const failure = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback

/* A service's API key (Claude, OpenAI, Gemini): pasted once, kept in the login Keychain by the local server, never shown again.
   Each profile (the installed app, the trial) keeps its own item; a key saved before that is shared by
   every profile and is still used where a profile has none. Removing asks first, names the profile, and
   only ever removes this profile's item. 检查连接 sends one free request only when clicked. */
export function ApiKeyRow({ service, name, status, onChange }: { service: KeyedService; name: string; status?: ClaudeKeyStatus; onChange: (next: ClaudeKeyStatus) => void }) {
  const api = keyApis[service]
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [check, setCheck] = useState<string>()
  const [asking, setAsking] = useState(false)

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true); setError(undefined)
    try { await action() } catch (reason) { setError(failure(reason, fallback)) } finally { setBusy(false) }
  }
  const save = () => run(async () => {
    const next = await api.saveKey(draft.trim())
    setDraft(''); setCheck(undefined); onChange(next)
  }, '密钥没有保存上。')
  const remove = () => run(async () => { setCheck(undefined); onChange(await api.removeKey()); setAsking(false) }, '密钥没有移除。')
  const test = () => run(async () => {
    const result = await api.check()
    if (result.ok) setCheck(result.message); else { setCheck(undefined); setError(result.message) }
  }, '没有完成连接检查。')

  const profile = status?.profile ?? '这个档案'
  const form = <form className="rd-settings-actions" onSubmit={(event) => { event.preventDefault(); if (draft.trim()) void save() }}>
    <input type="password" className="rd-settings-secret" aria-label={`${name} API 密钥`} placeholder={`粘贴 ${name} API 密钥`} autoComplete="off" spellCheck={false}
      value={draft} onChange={(event) => setDraft(event.target.value)} />
    <button type="submit" className="btn3 quiet" aria-busy={busy} disabled={busy || !draft.trim()}>保存</button>
  </form>
  const checkButton = <button type="button" className="btn3 quiet" aria-busy={busy} disabled={busy} onClick={() => void test()}>检查连接</button>

  if (!status) return <Row name={`${name} 密钥`} note="正在检查…" />
  if (status.configured && asking) return <Row name={`${name} 密钥`} note={`移除${profile}的 ${name} 密钥？其他档案的密钥不受影响。`} error={error}>
    <span className="rd-settings-actions" role="group" aria-label="确认移除">
      <button type="button" className="btn3 primary" aria-busy={busy} disabled={busy} onClick={() => void remove()}>移除</button>
      <button type="button" className="btn3 quiet" disabled={busy} onClick={() => setAsking(false)}>取消</button>
    </span>
  </Row>
  // A key found elsewhere on this Mac (a named Keychain item, an environment variable) is in use; one pasted here replaces it for this profile.
  if (status.configured && status.fixed) return <Row stacked name={`${name} 密钥`} note={check ?? `在用${status.fixed}里的密钥 · 在这里粘贴的密钥会优先使用`} error={error}>
    {checkButton}{form}
  </Row>
  // The shared key (saved before keys were per profile) is used, but not removed from here; a key pasted here is this profile's own.
  if (status.configured && status.scope === 'shared') return <Row stacked name={`${name} 密钥`} note={check ?? '在用所有档案共用的密钥 · 可在这里另存本档案的密钥'} error={error}>
    {checkButton}{form}
  </Row>
  if (status.configured) return <Row name={`${name} 密钥`} note={check ?? (status.profile ? `已找到密钥 · ${status.profile}` : '已找到密钥')} error={error}>
    <span className="rd-settings-actions">
      {checkButton}
      <button type="button" className="btn3 quiet" disabled={busy} onClick={() => { setError(undefined); setAsking(true) }}>移除密钥…</button>
    </span>
  </Row>
  return <Row name={`${name} 密钥`} note="保存在本机钥匙串" error={error}>{form}</Row>
}

export const ClaudeKeyRow = (props: { status?: ClaudeKeyStatus; onChange: (next: ClaudeKeyStatus) => void }) => <ApiKeyRow service="claude" name="Claude" {...props} />

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
/* The same reasoningEffort setting as Codex's row. Claude has no ultra and runs it as max, so a saved
   ultra reads as max here; the saved value only changes when the learner picks another one. */
export function ClaudeEffortRow({ saved, onChange, name = 'Claude' }: { saved?: string; onChange: (value: string) => void; name?: string }) {
  const shown = saved === 'ultra' ? 'max' : (CLAUDE_EFFORTS as readonly string[]).includes(saved ?? '') ? saved : ''
  return <Row name={`${name} 推理强度`}><select aria-label={`${name} 推理强度`} value={shown} onChange={(event) => onChange(event.target.value)}>
    <option value="">默认</option>
    {CLAUDE_EFFORTS.map((value) => <option key={value} value={value}>{value}</option>)}
  </select></Row>
}

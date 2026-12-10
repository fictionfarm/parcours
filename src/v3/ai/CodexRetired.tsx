import { SettingsLink } from '../shell/settingsLink'

/** What a page says instead of offering a request when the saved service is Codex, which the app no longer
    offers (DeepSeek, Claude, OpenAI and Gemini by API key). Nothing is sent and no other service is chosen in its place; the
    learner chooses again in 设置 › AI 服务. `then` says what they can do once they have. */
export function CodexRetired({ then }: { then: string }) {
  return <p className="note3">以前选的 Codex 不再提供。在「<SettingsLink>设置 › AI 服务</SettingsLink>」里重选一个服务后，{then}。</p>
}

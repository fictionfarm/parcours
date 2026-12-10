// Routes that no screen of the app calls any more. They answer 410 Gone with a sentence, so that an old page or a
// stray script sees why instead of reaching a feature that has been closed. The code behind them is still in the repo.
const OLD_AI_TASKS = new Set(['exercise', 'exercise-pedagogy', 'exercise-answer', 'writing', 'dictation', 'vocabulary', 'reading'])

/** The reason (Chinese) when `method pathname` is a retired route, else undefined. */
export function retiredRoute(method, pathname) {
  // Google Drive sync is not built (用户 2026-12-03 定); the settings screen does not show it.
  if (pathname.startsWith('/api/drive/')) return 'Google Drive 同步已经停用，这个接口不再提供。'
  // The old Codex-only generation routes (练习, 写作, 听写, 词汇, 精读).
  if (method === 'POST' && pathname.startsWith('/api/ai/') && OLD_AI_TASKS.has(pathname.slice('/api/ai/'.length))) {
    return '这个旧的 AI 接口已经停用，请使用「AI 侧栏」或各页面里的 AI 功能。'
  }
  return undefined
}

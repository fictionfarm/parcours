import { READING_TOOLS_ATTRIBUTE } from '../reading/SelectionTranslate'

/**
 * Set on the root of a page that offers no AI tools (Édito B2: 用户 2026-12-06 定，在 Édito 里不用 AI 功能). The app-wide
 * selection tools (划词翻译, 朗读, 收藏, and the lookups that follow a translation) leave
 * selections inside it alone, exactly as they leave a reader body to its own tools.
 */
export const NO_MODEL_ATTRIBUTE = 'data-no-model'
export const noModel = { [NO_MODEL_ATTRIBUTE]: '' }

/** What App.tsx's shell-wide SelectionTranslate skips. */
export const SHELL_SELECTION_SKIP = `[${READING_TOOLS_ATTRIBUTE}],[${NO_MODEL_ATTRIBUTE}]`

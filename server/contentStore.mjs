import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Private learning content (textbooks, exercise books, exam papers, ac-fle data)
 * lives beside the learner's records, never in the repository or the app bundle.
 * Like the learn folder, only the Mac app resolves the real location (the trial's
 * HOME is its own profile); dev servers, previews and tests use a temporary folder
 * unless one is named explicitly.
 */
export function contentDirectory(env = process.env) {
  if (env.PARCOURS_CONTENT_DIR) return env.PARCOURS_CONTENT_DIR
  if (env.PARCOURS_MAC_APP === '1') return join(homedir(), 'Library', 'Application Support', 'Parcours', 'content')
  return join(tmpdir(), 'parcours-content-dev')
}

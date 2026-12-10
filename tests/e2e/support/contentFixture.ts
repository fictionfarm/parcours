import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Whether PARCOURS_CONTENT_DIR holds the authored fixture that scripts/<phase>/… wrote (its marker file
 * says « authored-only »). Without it (plain `pnpm test:e2e`, CI) the specs that need it are skipped;
 * they never read the real library.
 */
export function hasContentFixture(phase: 'phase3' | 'phase4' | 'phase5') {
  const content = process.env.PARCOURS_CONTENT_DIR
  if (!content) return false
  try { return readFileSync(join(content, `.parcours-${phase}-fixture`), 'utf8') === 'authored-only\n' } catch { return false }
}

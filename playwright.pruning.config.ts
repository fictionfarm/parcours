import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config'
import { createPruningFixture } from './scripts/phase9c/fixture.mjs'
const root = process.env.PARCOURS_PHASE9C_ROOT ?? mkdtempSync(join(tmpdir(), 'parcours-phase9c-e2e-'))
const content = join(root, 'content'), learn = join(root, 'learn')
const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
process.env.PARCOURS_PHASE9C_LEARN = learn
if (!process.env.PARCOURS_PHASE9C_READY) {
  await createPruningFixture(content, learn)
  process.env.PARCOURS_PHASE9C_ROOT = root
  process.env.PARCOURS_PHASE9C_READY = '1'
}
export default defineConfig({ ...base, testMatch: 'phase9c.spec.ts', workers: 1,
  webServer: { ...base.webServer, command: `pnpm build && node --import ./scripts/phase9c/e2e-hook.mjs server/index.mjs --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`, env: { PARCOURS_MAC_APP: '0', PARCOURS_PHASE9C_FIXTURE: '1', PARCOURS_CONTENT_DIR: content, PARCOURS_LEARN_DIR: learn } },
})

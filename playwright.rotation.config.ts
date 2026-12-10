import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config'
import { createRotationFixture } from './scripts/phase9a/fixture.mjs'

const root = process.env.PARCOURS_PHASE9A_ROOT ?? mkdtempSync(join(tmpdir(), 'parcours-phase9a-e2e-'))
const content = join(root, 'content'), learn = join(root, 'learn')
const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
process.env.PARCOURS_PHASE9A_LEARN = learn
// Config is loaded by workers too. Only the first load creates the isolated fixture.
if (!process.env.PARCOURS_PHASE9A_READY) {
  await createRotationFixture(content, learn)
  process.env.PARCOURS_PHASE9A_ROOT = root
  process.env.PARCOURS_PHASE9A_READY = '1'
}
export default defineConfig({ ...base, testMatch: 'phase9a-type-rotation.spec.ts', workers: 1,
  webServer: { ...base.webServer, command: `pnpm exec vite build --config scripts/phase9a/vite-fixture.config.ts && node --import ./scripts/phase9a/e2e-hook.mjs server/index.mjs --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`, env: { PARCOURS_MAC_APP: '0', PARCOURS_PHASE9A_FIXTURE: '1', PARCOURS_CONTENT_DIR: content, PARCOURS_LEARN_DIR: learn } },
})

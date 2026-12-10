import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config'
import { createTaskFixture } from './scripts/phase10a/fixture.mjs'
const root = process.env.PARCOURS_PHASE10A_ROOT ?? mkdtempSync(join(tmpdir(), 'parcours-phase10a-e2e-'))
const content = join(root, 'content'), learn = join(root, 'learn'), evidence = join(root, 'evidence')
const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
if (!process.env.PARCOURS_PHASE10A_READY) {
  await createTaskFixture(content, learn); mkdirSync(evidence, { recursive: true })
  process.env.PARCOURS_PHASE10A_ROOT = root; process.env.PARCOURS_PHASE10A_READY = '1'
}
process.env.PARCOURS_TASK_EVIDENCE = evidence
process.env.PARCOURS_PHASE10A_LEARN = learn
export default defineConfig({ ...base, testMatch: 'phase10a.spec.ts', workers: 1,
  webServer: { ...base.webServer, command: `pnpm typecheck && pnpm exec vite build --config scripts/ui-v5/vite-fixture.config.ts && node --import ./scripts/phase10a/e2e-hook.mjs server/index.mjs --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`, env: { PARCOURS_MAC_APP: '0', PARCOURS_PHASE10A_FIXTURE: '1', PARCOURS_CONTENT_DIR: content, PARCOURS_LEARN_DIR: learn, PARCOURS_TASK_EVIDENCE: evidence } },
})

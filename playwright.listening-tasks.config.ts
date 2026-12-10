import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config'
import { createListeningTaskFixture } from './scripts/phase10b2/fixture.mjs'
const root = process.env.PARCOURS_PHASE10B2_ROOT ?? mkdtempSync(join(tmpdir(), 'parcours-phase10b2-e2e-'))
const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
const profiles = ['weak', 'sparse']
if (!process.env.PARCOURS_PHASE10B2_READY) {
  for (const profile of profiles) {
    await createListeningTaskFixture(join(root, profile, 'content'), join(root, profile, 'learn'), profile === 'weak')
    mkdirSync(join(root, profile, 'evidence'), { recursive: true })
  }
  process.env.PARCOURS_PHASE10B2_ROOT = root; process.env.PARCOURS_PHASE10B2_READY = '1'
}
export default defineConfig({ ...base, testMatch: 'phase10b2.spec.ts', workers: 1,
  webServer: profiles.map((profile, i) => ({
    command: `${i === 0 ? 'pnpm typecheck && pnpm exec vite build --config scripts/ui-v5/vite-fixture.config.ts && ' : ''}node --import ./scripts/phase10b2/e2e-hook.mjs server/index.mjs --host 127.0.0.1 --port ${port + i}`,
    url: `http://127.0.0.1:${port + i}/api/learn/tasks`, reuseExistingServer: false,
    env: { PARCOURS_MAC_APP: '0', PARCOURS_PHASE10B2_FIXTURE: '1', PARCOURS_CONTENT_DIR: join(root, profile, 'content'),
      PARCOURS_LEARN_DIR: join(root, profile, 'learn'), PARCOURS_TASK_EVIDENCE: join(root, profile, 'evidence') },
  })),
  projects: profiles.map((name, i) => ({ ...base.projects![0], name, grep: name === 'weak' ? /听力弱档案/u : /数据不足/u, use: { ...base.projects![0].use, baseURL: `http://127.0.0.1:${port + i}` } })),
})

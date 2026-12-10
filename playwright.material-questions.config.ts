import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config'
const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
export default defineConfig({ ...base, testMatch: 'phase8a-material-questions.spec.ts', webServer: {
  ...base.webServer,
  command: `pnpm exec vite build --config scripts/phase8a/vite-fixture.config.ts && node --import ./scripts/phase8a/e2e-hook.mjs server/index.mjs --host 127.0.0.1 --port ${port}`,
  url: `http://127.0.0.1:${port}`,
  env: { PARCOURS_MAC_APP: '0', PARCOURS_MATERIAL_FIXTURE: '1',
    PARCOURS_LEARN_DIR: mkdtempSync(join(tmpdir(), 'parcours-material-e2e-learn-')),
    PARCOURS_CONTENT_DIR: process.env.PARCOURS_CONTENT_DIR ?? mkdtempSync(join(tmpdir(), 'parcours-material-e2e-content-')),
    PARCOURS_MATERIAL_EVIDENCE: process.env.PARCOURS_MATERIAL_EVIDENCE ?? mkdtempSync(join(tmpdir(), 'parcours-material-e2e-evidence-')),
  },
} })

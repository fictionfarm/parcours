import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config'

process.env.PARCOURS_NOTES_FIXTURE = '1'
const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
export default defineConfig({
  ...base, testMatch: '**/phase7c-notes.spec.ts',
  webServer: {
    command: `pnpm exec vite build --config scripts/content/acfle/vite-notes-fixture.config.ts && node server/index.mjs --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`, reuseExistingServer: false,
    env: { PARCOURS_MAC_APP: '0', PARCOURS_LEARN_DIR: mkdtempSync(join(tmpdir(), 'parcours-notes-learn-')),
      PARCOURS_CONTENT_DIR: mkdtempSync(join(tmpdir(), 'parcours-notes-content-')) },
  },
})

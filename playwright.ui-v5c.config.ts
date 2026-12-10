import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config'
process.env.PARCOURS_UI_V5C_FIXTURE = '1'
const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
// Spread the base config so this webServer replaces it; defineConfig(base, …) would start both on one port.
export default defineConfig({
  ...base,
  testMatch: '**/ui-v5-all-routes.spec.ts',
  reporter: [['list'], ['html', { open: 'never' }], ['json', { outputFile: process.env.PARCOURS_V5C_RESULTS ?? 'tmp/ui-v5c/results.json' }]],
  webServer: {
    command: `pnpm exec vite build --config scripts/ui-v5/vite-fixture.config.ts && node server/index.mjs --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`, reuseExistingServer: false,
    env: { PARCOURS_MAC_APP: '0', PARCOURS_LEARN_DIR: mkdtempSync(join(tmpdir(), 'parcours-v5c-learn-')),
      PARCOURS_CONTENT_DIR: process.env.PARCOURS_CONTENT_DIR ?? mkdtempSync(join(tmpdir(), 'parcours-v5c-content-')) },
  },
})

import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
process.env.PARCOURS_PHASE11D_FIXTURE = '1'
export default defineConfig({
  testDir: './tests/e2e', testMatch: 'phase11d.spec.ts', fullyParallel: false, workers: 1, retries: 0,
  reporter: [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'tmp/phase11d/e2e-results.json' }]],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: { args: ['--disable-audio-output'] } },
  // Static preview only. Every API is intercepted by the authored fixtures; no real backend starts.
  webServer: { command: `pnpm exec vite build --config scripts/phase11d/vite-fixture.config.ts && pnpm exec vite preview --config scripts/phase11d/vite-fixture.config.ts --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`, reuseExistingServer: false },
  projects: [{ name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } }],
})

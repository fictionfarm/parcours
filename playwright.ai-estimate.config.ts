import { defineConfig } from '@playwright/test'
import base from './playwright.config'
const port = Number(process.env.PARCOURS_E2E_PORT ?? 4173)
export default defineConfig({ ...base, testMatch: 'phase6b-ai.spec.ts', webServer: {
  ...base.webServer,
  command: `pnpm build && node --import ./scripts/content/exams/ai-e2e-hook.mjs server/index.mjs --host 127.0.0.1 --port ${port}`,
  url: `http://127.0.0.1:${port}`,
} })

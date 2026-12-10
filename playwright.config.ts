import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

// Use Playwright's matching Chromium in local runs as well as CI.
// System Chrome stalled for 937 s in browser.close() after its context was closed.
// Keep a channel override for an explicit comparison, never an implicit fallback.
const browserChannel = process.env.PARCOURS_E2E_CHANNEL ? { channel: process.env.PARCOURS_E2E_CHANNEL } : {}
const testPort = Number(process.env.PARCOURS_E2E_PORT ?? 4173)

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${testPort}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // The specs check behaviour, not animation: with reduced motion the app's button and layout
    // motion settles at once, so a box read right after a click is the final one.
    contextOptions: { reducedMotion: 'reduce' },
    // Media plays to a silent clock-driven sink, not the Mac's speakers: with the real output asleep
    // (night, display off) Chromium's playback clock stalls and a short WAV never reaches « ended ».
    launchOptions: { args: ['--disable-audio-output'] },
  },
  webServer: {
    // PARCOURS_E2E_SKIP_BUILD=1 serves the dist that is already built, so several runs on
    // different ports (PARCOURS_E2E_PORT) can share one build.
    command: `${process.env.PARCOURS_E2E_SKIP_BUILD === '1' ? '' : 'pnpm build && '}node server/index.mjs --host 127.0.0.1 --port ${testPort}`,
    url: `http://127.0.0.1:${testPort}`,
    reuseExistingServer: false,
    // Each run writes learning records to a fresh folder, never to the learner's.
    env: { PARCOURS_LEARN_DIR: mkdtempSync(join(tmpdir(), 'parcours-e2e-learn-')),
      // Everything else the server keeps under HOME (transcription models, Application Support, Caches, 下载)
      // goes to a fresh stand-in HOME as well, never the learner's.
      HOME: mkdtempSync(join(tmpdir(), 'parcours-e2e-home-')),
      // 书库's covers (and other caches) go to a fresh folder too, never the Mac's own Caches.
      PARCOURS_CACHE_DIR: mkdtempSync(join(tmpdir(), 'parcours-e2e-cache-')),
      PARCOURS_CONTENT_DIR: process.env.PARCOURS_CONTENT_DIR ?? mkdtempSync(join(tmpdir(), 'parcours-e2e-content-')),
      // Édito B2 (PDFs, audio, the student-book transcript index) is private: e2e reads an empty folder, never the Mac's own.
      PARCOURS_LIBRARY_ROOT: mkdtempSync(join(tmpdir(), 'parcours-e2e-edito-')),
      PARCOURS_EDITO_TRANSCRIPTS: join(mkdtempSync(join(tmpdir(), 'parcours-e2e-edito-index-')), 'none.json') },
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], ...browserChannel, viewport: { width: 1440, height: 960 } } },
  ],
})

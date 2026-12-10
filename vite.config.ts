/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { readFileSync } from 'node:fs'

const packageVersion = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(packageVersion),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/dexie/') || id.includes('dexie-react-hooks') || id.includes('/zod/')) return 'storage'
          // The grammar question bank is data, not code: its own chunk keeps the main one from growing with every batch.
          if (id.includes('/content/grammar/')) return 'grammar-bank'
          if (/\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react'
          return undefined
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'server/**/*.test.js'],
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: [
        'src/lib/**/*.ts', 'src/data/**/*.ts', 'src/db/backup.ts', 'src/db/writing.ts',
        'server/listening.mjs', 'server/daily-listening.mjs',
      ],
      thresholds: {
        statements: 85,
        branches: 70,
        functions: 90,
        lines: 90,
      },
    },
  },
})

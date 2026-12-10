// Demo dev page: every page filled with authored placeholder data, for design work.
// It never reads the real profile, textbooks, recordings or credentials: HOME, content and learn
// directories all live under tmp/demo, and the API stand-in in mockApi.ts answers the rest.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
// --hmr-port and --api-port default to the two ports after --port; pass them when a second demo runs next door.
const { values } = parseArgs({ options: { port: { type: 'string', default: '5195' }, 'hmr-port': { type: 'string' }, 'api-port': { type: 'string' } } })
const port = Number(values.port), hmrPort = Number(values['hmr-port'] ?? port + 1), apiPort = Number(values['api-port'] ?? port + 2)
const root = join(repo, 'tmp/demo'), content = join(root, 'content')
for (const dir of ['home', 'learn']) await mkdir(join(root, dir), { recursive: true })

function run(args) {
  return new Promise((done, fail) => spawn(process.execPath, args, { cwd: repo, stdio: 'inherit' })
    .on('exit', (code) => code === 0 ? done() : fail(new Error(`${args[0]} 退出码 ${code}`))))
}
if (!existsSync(join(content, '.parcours-phase3-fixture'))) {
  await run(['scripts/phase3/create-fixture.mjs', '--to', content])
  await run(['scripts/content/exams/fixture.mjs', root])
}

const api = spawn(process.execPath, ['server/index.mjs', '--host', '127.0.0.1', '--port', String(apiPort)], {
  cwd: repo, stdio: 'inherit',
  env: { PATH: process.env.PATH, HOME: join(root, 'home'), TMPDIR: process.env.TMPDIR, PARCOURS_MAC_APP: '0',
    PARCOURS_CONTENT_DIR: content, PARCOURS_LEARN_DIR: join(root, 'learn'),
    // The Vite page below proxies /api with its own Host and Origin; the backend accepts only that origin besides its own.
    PARCOURS_TRUSTED_ORIGINS: `http://127.0.0.1:${port}` },
})
const stop = () => { api.kill(); process.exit() }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
api.on('exit', (code) => { console.error(`演示后端已退出（${code}）`); process.exit(1) })

process.env.PARCOURS_DEMO_API = `http://127.0.0.1:${apiPort}`
const vite = await createServer({ configFile: join(repo, 'scripts/demo/vite-demo.config.ts'), root: repo,
  server: { host: '127.0.0.1', port, strictPort: true, hmr: { port: hmrPort } } })
await vite.listen()
console.log(`演示页面：http://127.0.0.1:${port}/\n桌面预览：http://127.0.0.1:${port}/desktop`)

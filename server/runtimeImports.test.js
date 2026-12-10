// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'

const serverRoot = fileURLToPath(new URL('.', import.meta.url))

function runtimeFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === 'fixtures' ? [] : runtimeFiles(path)
    return entry.name.endsWith('.mjs') && !entry.name.includes('.test.') ? [path] : []
  })
}

// The macOS bundle copies server/ and src/learn but not scripts/: a runtime
// import from scripts/ starts in development and fails only in the app.
it('keeps server runtime modules independent of the import scripts', () => {
  const offenders = runtimeFiles(serverRoot)
    .filter((path) => /from\s+['"][^'"]*\/scripts\//u.test(readFileSync(path, 'utf8')))
    .map((path) => relative(serverRoot, path))
  expect(offenders).toEqual([])
})

it('loads the mainline service from the packaged file layout, without the source checkout', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), target = await mkdtemp(join(tmpdir(), 'parcours-mainline-runtime-'))
  const run = promisify(execFile)
  try {
    await cp(join(root, 'server'), join(target, 'server'), { recursive: true, filter: (path) => !path.endsWith('.test.js') })
    await cp(join(root, 'src/learn'), join(target, 'src/learn'), { recursive: true, filter: (path) => path.endsWith('/learn') || path.endsWith('.mjs') })
    await run('bash', [join(root, 'script/copy_mainline_content.sh'), target])
    for (const file of ['topics.json', 'topic-map.json']) {
      expect(readFileSync(join(target, 'content/grammar', file), 'utf8')).toBe(readFileSync(join(root, 'content/grammar', file), 'utf8'))
    }
    for (const file of ['connecteurs-a1a2.json', 'connecteurs.json']) {
      expect(readFileSync(join(target, 'content/writing', file), 'utf8'))
        .toBe(readFileSync(join(root, 'content/writing', file), 'utf8'))
    }
    expect(readFileSync(join(target, 'content/mainline/units-grammar-a2.json'), 'utf8'))
      .toBe(readFileSync(join(root, 'content/mainline/units-grammar-a2.json'), 'utf8'))
    const entry = pathToFileURL(join(target, 'server/mainline.mjs')).href
    const examplesEntry = pathToFileURL(join(target, 'server/examples.mjs')).href
    const result = await run(process.execPath, ['--input-type=module', '-e', `
      const { createMainlineStore } = await import(${JSON.stringify(entry)});
      const store = createMainlineStore({ directory: process.env.PARCOURS_LEARN_DIR, content: process.env.PARCOURS_CONTENT_DIR });
      const { createExamplesStore } = await import(${JSON.stringify(examplesEntry)});
      const examples = createExamplesStore({ directory: process.env.PARCOURS_LEARN_DIR, content: process.env.PARCOURS_CONTENT_DIR });
      console.log(JSON.stringify({ catalogue: await store.catalogue(), examples: await examples.daily({ mainline: true, date: '2026-10-29', at: '2026-10-29T12:00:00Z', sessionId: 'runtime-test' }) }));
    `], { cwd: target, env: { ...process.env, PARCOURS_LEARN_DIR: join(target, 'learn'), PARCOURS_CONTENT_DIR: join(target, 'private-content') } })
    expect(JSON.parse(result.stdout)).toEqual({ catalogue: [], examples: { examples: [], daily: {} } })
  } finally { await rm(target, { recursive: true, force: true }) }
})

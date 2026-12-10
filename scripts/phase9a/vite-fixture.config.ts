import { readFileSync } from 'node:fs'
import { mergeConfig, type Plugin } from 'vite'
import config from '../../vite.config'
const topics = JSON.parse(readFileSync(new URL('../../tests/fixtures/rotation-topics.json', import.meta.url), 'utf8')) as Record<string, unknown>
const fixture: Plugin = { name: 'phase9a-authored-topics', enforce: 'post', transform(_code, id) {
  if (id.endsWith('/content/grammar/topics.json')) return { code: `export default ${JSON.stringify(topics)}`, map: null }
  if (id.endsWith('/content/grammar/topic-map.json')) return { code: 'export default { fixtureOnly: true }', map: null }
} }
export default mergeConfig(config, { plugins: [fixture] })

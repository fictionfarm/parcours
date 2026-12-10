import { readFileSync } from 'node:fs'
import { mergeConfig, type Plugin } from 'vite'
import config from '../../vite.config'
const authored = JSON.parse(readFileSync(new URL('../../tests/fixtures/material-literature.json', import.meta.url), 'utf8')) as Record<string, unknown>
const literature: Plugin = { name: 'phase8a-authored-literature', enforce: 'post', transform(_code, id) {
  const match = id.match(/\/content\/literature\/([^/]+)\.json$/u)
  if (match) return { code: `export default ${JSON.stringify({ ...authored, id: match[1] })}`, map: null }
} }
export default mergeConfig(config, { plugins: [literature] })

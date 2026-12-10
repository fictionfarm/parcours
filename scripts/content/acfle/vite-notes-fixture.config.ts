import { mergeConfig, type Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import config from '../../ui-v5/vite-fixture.config'
import { validateNotesDocument } from '../../../src/learn/supplementalNotes.mjs'

// Explicit test build only: no private source, model output or real final file is read.
const fixture = JSON.parse(readFileSync(new URL('../../../tests/fixtures/supplementalNotes.json', import.meta.url), 'utf8')) as { notes: { id: string; points: { text: string; examples: { fr: string; zh: string }[] }[] }[] }
const long = fixture.notes.find((note) => note.id === 'accents')!
long.points = Array.from({ length: 6 }, (_, i) => ({
  text: '这是一条用于检查内部滚动的自编说明，阅读时可以先观察句子，再核对表达的意思。',
  examples: [
    { fr: `Le robot numéro ${i + 1} observe une étoile verte.`, zh: '这个机器人观察一颗绿色的星星。' },
    { fr: `La capsule numéro ${i + 1} traverse le ciel violet.`, zh: '这个小舱体穿过紫色的天空。' },
  ],
}))
const notesFixture: Plugin = { name: 'phase7c-authored-notes', enforce: 'post',
  transform(_code, id) {
    if (id.endsWith('/content/notes/notes.json')) return { code: `export default ${JSON.stringify(validateNotesDocument(fixture))}`, map: null }
  },
}
export default mergeConfig(config, { plugins: [notesFixture] })

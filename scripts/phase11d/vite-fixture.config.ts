import { mergeConfig, type Plugin } from 'vite'
import config from '../ui-v5/vite-fixture.config'
import notes from '../../tests/fixtures/supplementalNotes.json'

// This explicit build uses authored literature (from ui-v5) and authored topics/notes.
const fixture: Plugin = { name: 'phase11d-authored-content', enforce: 'post',
  transform(_code, id) {
    if (id.endsWith('/content/notes/notes.json')) return { code: `export default ${JSON.stringify(notes)}`, map: null }
    if (id.endsWith('/content/speaking/documents.json')) return { code: `export default ${JSON.stringify({ documents: [
      { id: 's-11d', level: 'B1', titleFr: 'Un jardin ouvert', textFr: 'Nora ouvre un jardin. Les voisins viennent planter des fleurs.',
        questionFr: 'Faut-il ouvrir le jardin le dimanche ?', questionZh: '周日开放花园吗？', anglesZh: ['邻居', '休息'] },
    ] })}`, map: null }
  },
}
export default mergeConfig(config, { plugins: [fixture], build: { outDir: 'tmp/phase11d/dist' } })

import { mergeConfig, type Plugin } from 'vite'
import config from '../../vite.config'

// Only this explicit test build replaces the four bundled literary texts.
// Production config/content are never edited; no private input is read.
const authoredLiterature: Plugin = {
  name: 'ui-v5c-authored-literature', enforce: 'post',
  transform(_code, id) {
    const match = id.match(/\/content\/literature\/([^/]+)\.json$/u)
    if (!match) return
    const data = { id: match[1], ladder: 1, level: 'A1', author: '自编测试', title: `Un jardin inventé · ${match[1]}`,
      paragraphs: Array.from({ length: 40 }, (_, index) => `Camille regarde le jardin. Une lampe éclaire le chemin. Elle marche avec son amie près de la petite maison. La fenêtre porte le numéro ${index + 1}.`) }
    return { code: `export default ${JSON.stringify(data)}`, map: null }
  },
}
export default mergeConfig(config, { plugins: [authoredLiterature] })

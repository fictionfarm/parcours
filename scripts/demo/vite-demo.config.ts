import { mergeConfig, type Plugin } from 'vite'
import fixture from '../ui-v5/vite-fixture.config'
import { placeholderPdf } from './placeholderPdf'

// Demo dev page only: authored literature (from the v5c fixture config) plus the authored API stand-in.
// scripts/demo/dev.mjs sets PARCOURS_DEMO_API to the isolated backend that serves the authored content library.
function wave() {
  const samples = 8000 * 2, buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(8000, 24); buffer.writeUInt32LE(16000, 28)
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(1000 * Math.sin(2 * Math.PI * 220 * i / 8000)), 44 + i * 2)
  return buffer
}
// 书库's covers in the demo: <img> loads them directly (not through fetch). A flat colour and an invented
// title for the demo ids; any other id is 404, so the page keeps its drawn cover.
const DEMO_COVERS: Record<string, [colour: string, title: string, line: string]> = {
  demo: ['#a7b5c0', 'Cahiers inventés', 'N° 801'], 'demo-older': ['#c3a69d', 'Cahiers inventés', 'N° 800'],
  ...Object.fromEntries([1, 2, 3, 4].map((n) => [`demo-archive-${n}`, [['#b9c4b3', '#ddd0b4', '#b5a8ba', '#a2b2ae'][n - 1], 'Cahiers inventés', `N° ${800 - n}`]])),
  'book-d000000000000003': ['#bab38f', 'Revue inventée', 'n° 7'], 'book-d000000000000007': ['#c3a69d', 'Cahiers inventés', 'N° 800'],
  'book-d000000000000005': ['#c9b6a5', 'Méthode inventée', 'A1'], 'textbook-demo-a1': ['#a9b6a1', 'Livre inventé', 'A1'], 'textbook-demo-a1-cahier': ['#b5a8ba', 'Livre inventé · Cahier', 'A1'],
}
const escapeXml = (text: string) => text.replace(/[<>&"']/gu, (char) => `&#${char.codePointAt(0)};`)
function demoCoverSvg([colour, title, line]: [string, string, string]) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="405" viewBox="0 0 300 405"><rect width="300" height="405" fill="${colour}"/>`
    + `<text x="24" y="56" font-family="Georgia, serif" font-size="26" fill="#fff">${escapeXml(line)}</text><rect x="24" y="72" width="252" height="2" fill="#fff" opacity=".6"/>`
    + `<text x="24" y="370" font-family="Georgia, serif" font-size="22" font-weight="600" fill="#fff">${escapeXml(title)}</text></svg>`
}
export const demo: Plugin = {
  name: 'parcours-demo-api',
  transformIndexHtml: {
    // Run before Vite's own transform, which may append ?t=<timestamp> to the entry after a file change.
    order: 'pre',
    handler: (html, context) => {
      if (new URL(context.path, 'http://demo.local').pathname.endsWith('/desktop.html')) return undefined
      // Replace only the demo document's entry. The formal index and src/main stay untouched.
      return html.replace(/src="\/src\/main\.tsx(?:\?[^"]*)?"/u, 'src="/scripts/demo/entry.tsx"')
    },
  },
  configureServer(server) {
    server.middlewares.use('/demo-audio.wav', (_request, response) => { response.setHeader('Content-Type', 'audio/wav'); response.end(wave()) })
    // Édito B2 in the demo: the <audio> element and the PDF <iframe> load these directly (not through
    // fetch, so mockApi.ts cannot answer them). Invented: a tone and a placeholder PDF.
    server.middlewares.use('/api/listening/edito/audio', (_request, response) => { response.setHeader('Content-Type', 'audio/wav'); response.end(wave()) })
    server.middlewares.use('/api/library/edito/document', (request, response) => {
      const kind = new URL(request.url ?? '/', 'http://demo.local').searchParams.get('kind')
      response.setHeader('Content-Type', 'application/pdf')
      response.end(placeholderPdf(kind === 'workbook' ? 'Edito B2 - cahier (demo)' : 'Edito B2 - livre (demo)'))
    })
    server.middlewares.use((request, response, next) => {
      const url = new URL(request.url ?? '/', 'http://demo.local')
      if (url.pathname !== '/desktop') return next()
      response.statusCode = 302; response.setHeader('Location', `/scripts/demo/desktop.html${url.search}`); response.end()
    })
    server.middlewares.use((request, response, next) => {
      const cover = /^\/api\/library\/catalog\/([^/]+)\/cover$/u.exec(new URL(request.url ?? '/', 'http://demo.local').pathname)
      if (!cover) return next()
      const entry = DEMO_COVERS[decodeURIComponent(cover[1])]
      response.statusCode = entry ? 200 : 404
      response.setHeader('Content-Type', entry ? 'image/svg+xml' : 'application/json')
      response.end(entry ? demoCoverSvg(entry) : JSON.stringify({ error: '演示里没有这张封面。' }))
    })
  },
}
export default mergeConfig(fixture, {
  plugins: [demo],
  server: { proxy: { '/api': process.env.PARCOURS_DEMO_API ?? 'http://127.0.0.1:5196' } },
})

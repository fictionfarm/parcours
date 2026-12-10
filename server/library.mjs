import { Readability } from '@mozilla/readability'
import { JSDOM } from 'jsdom'

const ALLOWED_HOSTS = new Set([
  'pressbooks.library.vcu.edu',
  'laits.utexas.edu',
  'francaisfacile.rfi.fr',
])

const FRENCH_MARKERS = new Set([
  'alors', 'au', 'aux', 'avec', 'ce', 'ces', 'cette', 'comme', 'dans',
  'de', 'des', 'dont', 'du', 'elle', 'elles', 'en', 'est', 'et', 'être',
  'il', 'ils', 'je', 'la', 'le', 'les', 'leur', 'leurs', 'mais', 'nous',
  'où', 'par', 'pas', 'plus', 'pour', 'que', 'qui', 'sa', 'se', 'ses',
  'son', 'sont', 'sur', 'tout', 'très', 'une', 'votre', 'vous',
])

function isPredominantlyFrench(text) {
  const words = text.toLocaleLowerCase('fr').match(/\p{L}+/gu) ?? []
  const markers = words.filter((word) => FRENCH_MARKERS.has(word)).length
  return words.length >= 20 && markers >= Math.max(5, Math.ceil(words.length * 0.08))
}

function assertPublicLibraryUrl(rawUrl) {
  const url = new URL(rawUrl)
  if (url.protocol !== 'https:' || !ALLOWED_HOSTS.has(url.hostname)) {
    throw new Error('这个地址不在 Parcours 的公开资料白名单中。')
  }
  return url
}

export async function fetchPublicArticle(rawUrl) {
  const url = assertPublicLibraryUrl(rawUrl)
  const response = await fetch(url, {
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      // Some public university libraries reject generic application agents even
      // though the same page is intentionally public in a normal browser.
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36 Parcours/0.2',
    },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`公开资料读取失败（${response.status}）。`)
  const finalUrl = assertPublicLibraryUrl(response.url)
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/html')) throw new Error('当前只能在单元内读取 HTML 公开资料；PDF 仍通过原始来源打开。')
  const dom = new JSDOM(await response.text(), { url: finalUrl.href })
  const article = new Readability(dom.window.document).parse()
  const text = String(article?.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (text.length < 120) throw new Error('这个页面没有可用于单元的正文。')
  if (!isPredominantlyFrench(text)) throw new Error('公开资料正文不是以法语为主，已停止自动导入；请改用法语章节或手工粘贴。')
  return { title: article?.title || dom.window.document.title, byline: article?.byline ?? '', text: text.slice(0, 20_000), url: finalUrl.href }
}

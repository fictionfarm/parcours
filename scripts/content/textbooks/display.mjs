import { JSDOM } from 'jsdom'
import { posix, extname } from 'node:path'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { safePath, copyLocal } from './files.mjs'

const ASSET = /\.(?:css|otf|ttf|woff2?|png|jpe?g|gif|svg|webp)$/iu

export function createDisplayWriter({ source, target, id, mediaByHref, onIssue = () => {} }) {
  const pending = new Set(), written = new Set(), missing = new Set()
  function url(value, from) {
    if (!value || value.startsWith('#')) return value
    if (/^data:image\/(?:png|jpeg|gif|webp);base64,/iu.test(value)) return value
    if (/^(?:[a-z][\w+.-]*:|\/\/)/iu.test(value)) return ''
    const [path, suffix = ''] = value.split(/(?=[?#])/u, 2)
    let local
    try { local = posix.normalize(posix.join(posix.dirname(from), decodeURIComponent(path))) } catch { return '' }
    if (local.startsWith('../') || local.startsWith('/')) return ''
    if (mediaByHref.has(local)) return `/api/textbooks/${id}/media/${mediaByHref.get(local)}${suffix}`
    if (!ASSET.test(local) || local.includes('ud-conso/')) return ''
    pending.add(local)
    return `/api/textbooks/${id}/assets/${local.split('/').map(encodeURIComponent).join('/')}${suffix}`
  }
  function css(text, from) {
    return text.replace(/@import\s+(?:url\()?\s*["']?([^"'\s;)]+)["']?\s*\)?\s*;/giu, (_, href) => { const mapped = url(href, from); return mapped ? `@import url("${mapped}");` : '' })
      .replace(/url\(\s*["']?([^"')]+)["']?\s*\)/giu, (_, href) => `url("${href.startsWith(`/api/textbooks/${id}/`) ? href : url(href.trim(), from)}")`)
  }
  function cleanDocument(doc, from) {
    for (const element of doc.querySelectorAll('script,iframe,object,embed,base,form,foreignObject')) element.remove()
    for (const element of doc.querySelectorAll('meta[http-equiv]')) if (/refresh/iu.test(element.getAttribute('http-equiv'))) element.remove()
    for (const element of doc.querySelectorAll('*')) {
      for (const attr of [...element.attributes]) {
        if (/^on/iu.test(attr.name) || ['srcdoc', 'srcset'].includes(attr.name)) element.removeAttribute(attr.name)
        else if (['src', 'href', 'xlink:href', 'poster'].includes(attr.name)) {
          const mapped = url(attr.value, from)
          if (mapped) element.setAttribute(attr.name, mapped); else element.removeAttribute(attr.name)
        } else if (attr.name === 'style') element.setAttribute('style', css(attr.value, from))
      }
      if (element.tagName.toLowerCase() === 'style') element.textContent = css(element.textContent, from)
    }
  }
  return {
    asset: url,
    page(html, from) { const dom = new JSDOM(html); cleanDocument(dom.window.document, from); const result = dom.serialize(); dom.window.close(); return result },
    async flush() {
      while (pending.size) {
        const href = pending.values().next().value; pending.delete(href)
        if (written.has(href)) continue
        written.add(href)
        let path
        try { path = await safePath(source, href) }
        catch (error) { if (error.code !== 'ENOENT') throw error; missing.add(href); onIssue({ type: 'source-asset-missing', href }); continue }
        const output = posix.join(target, 'assets', href)
        await mkdir(posix.dirname(output), { recursive: true })
        if (extname(href) === '.css') await writeFile(output, css(await readFile(path, 'utf8'), href))
        else if (extname(href) === '.svg') {
          const dom = new JSDOM(await readFile(path, 'utf8'), { contentType: 'image/svg+xml' }); cleanDocument(dom.window.document, href); await writeFile(output, dom.serialize()); dom.window.close()
        } else await copyLocal(source, href, output)
      }
      return [...written].filter((path) => !missing.has(path)).sort()
    },
  }
}

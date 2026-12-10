import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname, basename, posix } from 'node:path'
import { JSDOM } from 'jsdom'
import { readFont, buildGlyphDecoder } from './fonts.mjs'
import { extractPage, SPACE_RATIO } from './layout.mjs'
import { parseSpine, parseNavigation, parseResources, assToVtt, splitTranscripts } from './parsers.mjs'
import { listFiles, safePath, copyLocal, writeJson, digest, mediaType, jsonFile } from './files.mjs'
import { createDisplayWriter } from './display.mjs'
import { renderedPage } from './visibility.mjs'
import { supplementEpubTranscripts } from './excerpts.mjs'

export function printedPage(lines, height) {
  const candidates = [...new Set(lines.flatMap((l) => l.fragments ?? [l]).filter((l) => l.bbox.y > height * 0.9 && /^\d{1,3}$/u.test(l.text.trim())).map((l) => +l.text.trim()))]
  return candidates.length === 1 ? candidates[0] : null
}

export async function importEpub({ from, target, book, select, ref, reviewedGlyphs = {}, glyphDetails = {}, renderDirectory, cache, noAsr, asrSegmentation, modelDirectory, transcribe, progress = () => {} }) {
  const source = join(from, 'OEBPS')
  const opf = await readFile(await safePath(source, 'package.opf'), 'utf8')
  const spine = parseSpine(opf), navigation = parseNavigation(await readFile(await safePath(source, 'nav.xhtml'), 'utf8'), spine.pages.length)
  const resources = parseResources(await readFile(await safePath(from, 'META-INF/ressources.xml'), 'utf8'))
  const issues = [], files = await listFiles(source), fonts = new Map()
  progress('读取页面字体与媒体清单')
  for (const path of files.filter((f) => /^fonts\//u.test(f) && /\.(?:otf|ttf)$/u.test(f))) {
    try { fonts.set(path, readFont(await readFile(await safePath(source, path)))) } catch (error) { issues.push({ type: 'font-unreadable', path, error: error.message }) }
  }
  const decodeGlyph = buildGlyphDecoder(fonts, reviewedGlyphs, glyphDetails)
  const byHref = new Map(), media = []
  function addMedia(href, resource) {
    if (!mediaType(href)) return
    let entry = byHref.get(href)
    if (!entry) {
      const piste = Number(href.match(/(?:piste|video)[_-]?(\d+)/iu)?.[1]) || null
      const file = basename(href)
      if (media.some((m) => m.file === file && m.href !== href)) throw new Error(`媒体文件名冲突：${file}`)
      entry = { id: `${mediaType(href)}-${file}`, kind: mediaType(href), file, href, piste, title: resource?.title ?? file, locations: [] }
      byHref.set(href, entry); media.push(entry)
    }
    if (resource && !entry.locations.some((l) => l.resourceId === resource.id)) entry.locations.push({ resourceId: resource.id, publisherPage: resource.publisherPage })
    return entry
  }
  for (const resource of resources) {
    if (['audio', 'video'].includes(resource.type)) addMedia(resource.href, resource)
    else if (resource.href?.startsWith('assets/widget/')) {
      const widget = await readFile(await safePath(source, resource.href), 'utf8'), dom = new JSDOM(widget)
      for (const node of dom.window.document.querySelectorAll('video source[src],audio source[src],video[src],audio[src]')) {
        const href = posix.normalize(posix.join(posix.dirname(resource.href), node.getAttribute('src')))
        addMedia(href, resource)
      }
      dom.window.close()
    }
  }
  for (const href of files.filter((f) => mediaType(f) && !f.includes('ud-conso/'))) addMedia(href)
  const videos = media.filter((m) => m.kind === 'video').sort((a, b) => (a.locations[0]?.publisherPage ?? Infinity) - (b.locations[0]?.publisherPage ?? Infinity) || a.file.localeCompare(b.file))
  let videoNumber = 0
  for (const video of videos) {
    if (video.piste) videoNumber = Math.max(videoNumber, video.piste)
    else { video.piste = ++videoNumber; video.numberEvidence = 'resource-page-order' }
    const location = video.locations[0]?.publisherPage
    video.unit = navigation.units.find((u) => location >= u.startPage && location <= u.endPage)?.unit ?? null
    const directory = posix.dirname(video.href)
    const ass = files.filter((f) => posix.dirname(f) === directory && /\.ass$/iu.test(f))
    if (ass.length === 1) video.subtitleSource = ass[0]
    else if (ass.length > 1) {
      video.subtitleSource = ass.find((f) => basename(f, '.ass') === basename(video.href, '.mp4'))
      if (!video.subtitleSource) issues.push({ type: 'subtitle-ambiguous', file: video.file, candidates: ass })
    }
  }
  const selected = spine.pages.filter((p) => select(p.order)), selectedNumbers = new Set(selected.map((p) => p.publisherPage))
  const importedMedia = media.filter((m) => selected.length === spine.pages.length || m.locations.some((l) => selectedNumbers.has(l.publisherPage)))
  const mediaByHref = new Map(importedMedia.map((m) => [m.href, m.file]))
  // Widget links become direct video links; interactive exercise links are removed.
  for (const m of importedMedia) for (const l of m.locations) {
    const resource = resources.find((r) => r.id === l.resourceId)
    if (resource?.href.startsWith('assets/widget/')) mediaByHref.set(resource.href, m.file)
  }
  const display = createDisplayWriter({ source, target, id: book.id, mediaByHref, onIssue: (issue) => issues.push(issue) })
  const renderManifest = renderDirectory ? await jsonFile(await safePath(renderDirectory, 'manifest.json')) : null
  const pages = [], samples = [], signatures = [digest(opf)]
  for (const item of selected) {
    const html = await readFile(await safePath(source, item.href), 'utf8')
    const entry = renderManifest?.pages.find((p) => p.order === item.order)
    if (renderDirectory && !entry) throw new Error(`缺少页面渲染缓存：${item.order}`)
    const rendered = entry ? await renderedPage(renderDirectory, entry, html) : undefined
    const page = extractPage(html, { fonts, decodeGlyph, rendered })
    page.images = page.images.map((image) => ({ ...image, src: display.asset(image.src, item.href) })).filter((image) => image.src)
    const footer = printedPage(page.lines, page.height)
    const inNavigation = navigation.items.some((n) => n.href.split('#')[0] === item.href)
    const printed = footer ?? (inNavigation ? item.publisherPage : null), key = printed === null ? `front-${item.order}` : String(printed)
    if (pages.some((p) => p.key === key)) throw new Error(`印刷页码重复：${key}`)
    const unit = navigation.units.find((u) => printed >= u.startPage && printed <= u.endPage)?.unit
    const sourceRef = ref({ page: printed, unit })
    const descriptor = { key, page: printed, pageEvidence: footer !== null ? 'printed-footer' : inNavigation ? 'publisher-navigation' : 'unnumbered', order: item.order, spineOrder: item.spineOrder, publisherPage: item.publisherPage, originalFile: item.href, width: page.width, height: page.height, sourceRef }
    if (printed !== null && printed !== item.publisherPage) issues.push({ type: 'page-number-difference', ...descriptor })
    if (page.unresolvedGlyphs.length) issues.push({ type: 'unresolved-font-glyphs', key, characters: page.unresolvedGlyphs })
    pages.push(descriptor)
    await mkdir(join(target, 'pages'), { recursive: true })
    await writeFile(join(target, 'pages', `${key}.html`), display.page(html, item.href))
    await writeJson(join(target, 'text', `${key}.json`), { ...descriptor, ...page, sourceRef })
    for (const m of importedMedia) for (const location of m.locations.filter((l) => l.publisherPage === item.publisherPage)) {
      const icon = page.icons.find((i) => i.id === location.resourceId)
      Object.assign(location, { page: printed, order: item.order, sourceRef, ...(icon ? { bbox: icon.bbox } : {}) })
      if (!icon) issues.push({ type: 'media-icon-missing', file: m.file, order: item.order })
    }
    samples.push({ ...descriptor, ...page, sourceHash: digest(html) }); signatures.push(digest(html))
    progress(`页面 ${item.order}/${spine.pages.length}`)
  }
  const assets = await display.flush()
  for (const m of importedMedia) {
    await copyLocal(source, m.href, join(target, 'media', m.file))
    if (m.subtitleSource) {
      m.subtitle = basename(m.file, '.mp4') + '.vtt'
      await writeFile(join(target, 'media', m.subtitle), assToVtt(await readFile(await safePath(source, m.subtitleSource), 'utf8')))
    }
    const location = m.locations.find((l) => l.sourceRef)
    m.sourceRef = location?.sourceRef ?? ref({})
    m.page = location?.page ?? null
    m.unit = m.sourceRef.unit ?? null
    if (!m.locations.length) issues.push({ type: 'media-no-page', file: m.file, piste: m.piste })
  }
  const candidates = []
  for (const [kind, pattern] of [['audio', /Transcriptions des audios/iu], ['video', /Transcriptions des vid[eé]os/iu]]) {
    const section = navigation.sections.find((s) => pattern.test(s.title))
    if (!section) { issues.push({ type: 'transcript-section-missing', kind }); continue }
    let transcriptPages = samples.filter((p) => p.publisherPage >= section.startPage && p.publisherPage <= section.endPage)
    const credits = transcriptPages.find((p) => p.lines.slice(0, 5).some((l) => /^(?:Références (?:des images|iconographiques)|Crédits)\b/iu.test(l.text)))
    if (credits) { section.endPage = credits.publisherPage - 1; section.endEvidence = 'credits-page-heading'; transcriptPages = transcriptPages.filter((p) => p.publisherPage < credits.publisherPage) }
    if (kind === 'video') transcriptPages = transcriptPages.map((p) => ({ ...p, lines: p.lines.map((line) => {
      const unit = line.text.match(/^Unité\s+(\d+)$/iu)?.[1] ?? (line.text === 'Bonjour' ? '0' : null)
      if (unit === null) return line
      const numbers = [...new Set(videos.filter((m) => m.unit === unit).map((m) => m.piste))]
      if (numbers.length !== 1) { issues.push({ type: 'video-transcript-unit-ambiguous', unit, order: p.order }); return line }
      return { ...line, text: `Vidéo ${numbers[0]} ${line.text}` }
    }) }))
    const endOrder = spine.pages.find((p) => p.publisherPage === section.endPage)?.order
    const result = splitTranscripts(transcriptPages, kind, { endOrder })
    candidates.push(...result.transcripts); issues.push(...result.issues)
  }
  const supplement = await supplementEpubTranscripts({ book, samples, media: importedMedia, candidates, navigation, target, cache, noAsr, asrSegmentation, modelDirectory, transcribe, progress })
  candidates.push(...supplement.candidates); issues.push(...supplement.issues)
  return { title: spine.title, pageCount: pages.length, totalPages: spine.pages.length, pages, units: navigation.units, sections: navigation.sections, media: importedMedia, inventory: { audio: media.filter((m) => m.kind === 'audio').length, video: videos.length, uniqueVideoNumbers: new Set(videos.map((m) => m.piste)).size }, candidates, issues, samples, assets, signature: digest(signatures.join('\n')), spaceRatio: SPACE_RATIO }
}

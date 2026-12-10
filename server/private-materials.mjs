import * as edito from './edito-materials.mjs'
import * as cahiers from './cahiers-materials.mjs'
import * as personalNotes from './personal-notes-materials.mjs'
import { PRIVATE_EDITO_LESSONS } from './edito-materials-manifest.mjs'
import { PRIVATE_CAHIERS_LESSONS } from './cahiers-materials-manifest.mjs'
import { PRIVATE_PERSONAL_NOTES_LESSONS } from './personal-notes-materials-manifest.mjs'
import { withReadDeadline } from './readDeadline.mjs'
export { PrivateMaterialError } from './edito-materials.mjs'
const defaultOptions = Object.freeze({})
const catalogRequests = new WeakMap()

function providers(options) {
  return [
    { manifests: options.edito?.manifests ?? PRIVATE_EDITO_LESSONS, options: options.edito, catalog: edito.getPrivateMaterialCatalog, lesson: edito.getPrivateMaterialLesson, document: edito.streamPrivateMaterialDocument, audio: edito.streamPrivateMaterialAudio },
    { manifests: options.cahiers?.manifests ?? PRIVATE_CAHIERS_LESSONS, options: options.cahiers, catalog: cahiers.getCahiersMaterialCatalog, lesson: cahiers.getCahiersMaterialLesson, document: cahiers.streamCahiersMaterialDocument },
    { manifests: options.personalNotes?.manifests ?? PRIVATE_PERSONAL_NOTES_LESSONS, options: options.personalNotes, catalog: personalNotes.getPersonalNotesMaterialCatalog, lesson: personalNotes.getPersonalNotesMaterialLesson, document: personalNotes.streamPersonalNotesMaterialDocument },
  ]
}
function providerFor(id, options) {
  const provider = providers(options).find((item) => item.manifests.some((manifest) => manifest.id === id))
  if (!provider) throw new edito.PrivateMaterialError('UNKNOWN_LESSON', '没有这份私人教材课堂。', 404)
  return provider
}
export async function getPrivateMaterialCatalog(options = defaultOptions) {
  let pending = catalogRequests.get(options)
  if (!pending) {
    pending = buildCatalog(options).finally(() => {
      if (catalogRequests.get(options) === pending) catalogRequests.delete(options)
    })
    catalogRequests.set(options, pending)
  }
  return structuredClone(await pending)
}
async function buildCatalog(options) {
  const catalogs = await Promise.all(providers(options).map(async (provider) => {
    try { return (await withReadDeadline(provider.catalog(provider.options), 20_000, '私人资料核对超时，请检查本机文件后重试。')).lessons }
    catch {
      // A damaged/offline private collection cannot hide the other collection.
      return provider.manifests.map((manifest) => ({ id: manifest.id, title: manifest.title, resourceId: manifest.source.resourceId, level: manifest.level, weekIds: [...manifest.weekIds], minutes: manifest.minutes,
        pages: [manifest.identity.page, manifest.identity.sourcePage, manifest.identity.transcriptPage].filter((page) => Number.isInteger(page) && page > 0), ...(manifest.sourceLabel ? { sourceLabel: manifest.sourceLabel } : {}), available: false, issue: '这组私人资料暂时无法读取，请检查本机文件后重试。' }))
    }
  }))
  return { lessons: catalogs.flat() }
}
export async function getPrivateMaterialLesson(id, options = {}) {
  const provider = providerFor(id, options)
  return provider.lesson(id, provider.options)
}
export async function streamPrivateMaterialDocument(request, response, id, options = {}) {
  const provider = providerFor(id, options)
  return provider.document(request, response, id, provider.options)
}
export async function streamPrivateMaterialAudio(request, response, id, options = {}) {
  const provider = providerFor(id, options)
  if (!provider.audio) throw new edito.PrivateMaterialError('AUDIO_UNAVAILABLE', '这份私人资料课堂没有配套音频。', 404)
  return provider.audio(request, response, id, provider.options)
}

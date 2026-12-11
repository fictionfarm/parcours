import { materialWithdrawn } from '../src/learn/pruning.mjs'
import { DAILY_LISTENING_SOURCES, fetchApprovedFeed } from './daily-listening.mjs'
import { fetchRfiTranscript } from './listening.mjs'
import { programmeListeningLevel } from './listeningRules.mjs'

export class ListeningError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}

// Programmes that still publish come first: « Les mots de l'actualité » stopped in March 2024, and leading with it
// offered its last episode on every visit until it was practised (2026-12-10).
export const DAILY_BLIND_IDS = ['rfi-la-puce', 'rfi-un-mot', 'rfi-nouvelles-12-bis', 'rfi-mots-actualite']
export const BLIND_IDS = [...DAILY_BLIND_IDS, 'rfi-journal-facile']
const MINUTES = [5, 3, 4, 3, 10]
export const BLIND_SOURCES = BLIND_IDS.map((id, index) => {
  const source = DAILY_LISTENING_SOURCES.find((entry) => entry.id === id)
  return { ...source, name: source.name.replace(/^RFI · /u, ''), minutes: MINUTES[index] }
})

/** Also refresh metadata on older mainline material selections without rewriting them. */
export function withProgrammeLevel(material) {
  const source = BLIND_SOURCES.find((entry) => entry.id === material.source?.id)
  if (!source) throw new ListeningError('没有这档盲听节目。')
  return { ...material, source: { ...material.source, levelRange: source.levelRange },
    level: programmeListeningLevel(source.levelRange), levelSource: 'programme' }
}

export function validateRfiPage(raw) {
  let url
  try { url = new URL(raw) } catch { throw new ListeningError('RFI 节目地址无效。') }
  if (url.protocol !== 'https:' || url.hostname !== 'francaisfacile.rfi.fr' || url.username || url.password || url.port) {
    throw new ListeningError('当前只支持 RFI Français Facile 官方节目页。')
  }
  return url.href
}

/** No daily feed files or transcript files: use the approved RSS reader directly. */
export async function nextBlindListening(records, sourceId, options = {}) {
  if (sourceId && !BLIND_IDS.includes(sourceId)) throw new ListeningError('没有这档盲听节目。')
  const latest = [...records].filter((record) => DAILY_BLIND_IDS.includes(record.sourceId)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  const start = latest ? (DAILY_BLIND_IDS.indexOf(latest.sourceId) + 1) % DAILY_BLIND_IDS.length : 0
  const ids = sourceId ? [sourceId] : DAILY_BLIND_IDS.map((_, index) => DAILY_BLIND_IDS[(start + index) % DAILY_BLIND_IDS.length])
  // An episode chosen by hand (RFI 电台's list) may be one already practised.
  const practiced = new Set(options.episodeId ? [] : records.map((record) => record.episodeId))
  for (const id of ids.filter((id) => options.manual || !materialWithdrawn(options.decisions, 'rfi', id))) {
    const source = BLIND_SOURCES.find((entry) => entry.id === id)
    try {
      const episodes = await (options.fetchFeed ?? fetchApprovedFeed)(source)
      const episode = [...episodes].filter((entry) => entry.id && entry.title && entry.audioUrl && entry.pageUrl && !practiced.has(entry.id))
        .filter((entry) => !options.episodeId || entry.id === options.episodeId)
        .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))[0]
      if (!episode) continue
      validateRfiPage(episode.pageUrl)
      // Verify official text exists before offering a blind session, without sending it to AI.
      const transcript = await (options.fetchTranscript ?? fetchRfiTranscript)(episode.pageUrl)
      if (!transcript?.trim()) continue
      return { source: { id, name: source.name, minutes: source.minutes, levelRange: source.levelRange },
        level: programmeListeningLevel(source.levelRange), levelSource: 'programme', episode: {
        id: episode.id, title: episode.title, pageUrl: episode.pageUrl, audioUrl: episode.audioUrl,
        publishedAt: episode.publishedAt, duration: episode.duration,
      } }
    } catch { /* Try the next short programme; the long programme has no substitute. */ }
  }
  if (options.episodeId) throw new ListeningError('这一期或它的官方文稿暂时取不到，请换一期或稍后重试。', 503)
  throw new ListeningError(sourceId ? '这档节目的新一期或官方文稿暂时取不到，请稍后重试。' : 'RFI 暂时连不上，今天先精读。', 503)
}

/**
 * GET /api/listening/episodes?source=: a programme's recent episodes from its RFI feed, newest first, for RFI 电台's
 * list. Only what the feed says (title, date, length); no transcript is fetched and nothing is written.
 */
export async function listBlindEpisodes(records, sourceId, options = {}) {
  const source = BLIND_SOURCES.find((entry) => entry.id === sourceId)
  if (!source) throw new ListeningError('没有这档盲听节目。')
  let episodes
  try { episodes = await (options.fetchFeed ?? fetchApprovedFeed)(source) } catch { throw new ListeningError('RFI 暂时连不上，节目列表读不到。', 503) }
  const practiced = new Set(records.map((record) => record.episodeId))
  return [...new Map(episodes.filter((entry) => entry.id && entry.title && entry.audioUrl && entry.pageUrl).map((entry) => [entry.id, entry])).values()]
    .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))
    .map((entry) => ({ id: entry.id, title: entry.title, publishedAt: entry.publishedAt, duration: entry.duration, practiced: practiced.has(entry.id) }))
}

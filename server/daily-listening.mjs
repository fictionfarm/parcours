import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { ensureDirectory, temporaryBeside } from './safeFiles.mjs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseRfiFeed } from './listening.mjs'

const RFI_TERMS_URL = 'https://www.rfi.fr/fr/p/mentions-l%C3%A9gales/'
const DAILY_CACHE_VERSION = 1

export const DAILY_LISTENING_SOURCES = [
  {
    id: 'rfi-journal-facile', name: 'RFI · Journal en français facile', kind: 'radio',
    feedUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/journal-en-fran%C3%A7ais-facile/podcast',
    publisherUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/journal-en-fran%C3%A7ais-facile/',
    levelRange: 'B1–B2', typicalDuration: '10 分钟', updateMode: 'active',
  },
  {
    id: 'rfi-la-puce', name: 'RFI · La Puce à l’oreille', kind: 'radio',
    feedUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/la-puce-%C3%A0-l-oreille/podcast',
    publisherUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/la-puce-%C3%A0-l-oreille/',
    levelRange: 'B1–B2', typicalDuration: '约 5 分钟', updateMode: 'active',
  },
  {
    id: 'rfi-un-mot', name: 'RFI · Un mot, une histoire', kind: 'podcast',
    feedUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/un-mot-une-histoire/podcast',
    publisherUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/un-mot-une-histoire/',
    levelRange: 'B1–B2', typicalDuration: '3–4 分钟', updateMode: 'active',
  },
  {
    id: 'rfi-nouvelles-12-bis', name: 'RFI · Des nouvelles du 12 bis', kind: 'podcast',
    feedUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/des-nouvelles-du-12-bis-le-podcast-en-fran%C3%A7ais/podcast',
    publisherUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/des-nouvelles-du-12-bis-le-podcast-en-fran%C3%A7ais/',
    levelRange: 'A2–B1', typicalDuration: '3–5 分钟', updateMode: 'active',
  },
  {
    id: 'rfi-mots-actualite', name: 'RFI · Les mots de l’actualité', kind: 'radio',
    feedUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/les-mots-de-l-actualit%C3%A9/podcast',
    publisherUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/les-mots-de-l-actualit%C3%A9/',
    levelRange: 'B1–B2', typicalDuration: '约 3 分钟', updateMode: 'archive',
  },
  {
    id: 'rfi-voisins-12-bis', name: 'RFI · Les voisins du 12 bis', kind: 'podcast',
    feedUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/les-voisins-du-12-bis-le-podcast-en-fran%C3%A7ais/podcast',
    publisherUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/les-voisins-du-12-bis-le-podcast-en-fran%C3%A7ais/',
    levelRange: 'A2–B1', typicalDuration: '情境短剧', updateMode: 'archive', minimumSeconds: 60,
  },
  {
    id: 'rfi-regards-droits', name: 'RFI · Regards croisés sur les droits humains', kind: 'podcast',
    feedUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/regards-crois%C3%A9s-sur-la-d%C3%A9claration-universelle-des-droits-de-l-homme/podcast',
    publisherUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/regards-crois%C3%A9s-sur-la-d%C3%A9claration-universelle-des-droits-de-l-homme/',
    levelRange: 'B2', typicalDuration: '6–20 分钟', updateMode: 'archive',
  },
].map((source) => ({
  ...source,
  feedType: 'rss',
  termsUrl: RFI_TERMS_URL,
  transcriptSource: 'publisher-official',
  approved: true,
}))

function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new Error('每日练耳日期无效。')
  }
  return date
}

function dayNumber(date) {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000)
}

function durationSeconds(value) {
  const parts = String(value ?? '').split(':').map(Number)
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return undefined
  return parts.reduce((seconds, part) => seconds * 60 + part, 0)
}

export function selectDailyEpisode(episodes, date, minimumSeconds = 0) {
  validDate(date)
  const unique = [...new Map(episodes
    .filter((episode) => episode?.id && episode?.audioUrl && episode?.pageUrl)
    .filter((episode) => minimumSeconds <= 0 || (durationSeconds(episode.duration) ?? minimumSeconds) >= minimumSeconds)
    .map((episode) => [episode.id, episode])).values()]
  if (!unique.length) throw new Error('今天没有可用的 radio 或播客音频。')
  return unique[Math.abs(dayNumber(date)) % unique.length]
}

function listeningCacheDirectory() {
  const configured = process.env.PARCOURS_CACHE_DIR?.trim()
  if (configured) return join(configured, 'daily-listening')
  return process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Caches', 'Parcours', 'daily-listening')
    : join(homedir(), '.cache', 'parcours', 'daily-listening')
}

function cachePath(source, cacheDirectory = listeningCacheDirectory()) {
  if (!DAILY_LISTENING_SOURCES.some((candidate) => candidate.id === source?.id && candidate.feedUrl === source?.feedUrl)) {
    throw new Error('来源不在批准登记表中。')
  }
  return join(cacheDirectory, `${source.id}.json`)
}

export async function readCachedFeed(source, cacheDirectory) {
  try {
    const payload = JSON.parse(await readFile(cachePath(source, cacheDirectory), 'utf8'))
    if (payload?.version !== DAILY_CACHE_VERSION || payload?.sourceId !== source.id || payload?.feedUrl !== source.feedUrl || !Array.isArray(payload?.episodes)) return undefined
    const episodes = payload.episodes
      .filter((episode) => episode?.id && episode?.title && episode?.audioUrl && episode?.pageUrl)
      .slice(0, 30)
    return episodes.length ? { cachedAt: String(payload.cachedAt ?? ''), episodes } : undefined
  } catch {
    return undefined
  }
}

export async function writeCachedFeed(source, episodes, cacheDirectory) {
  const target = cachePath(source, cacheDirectory)
  const directory = cacheDirectory ?? listeningCacheDirectory()
  await ensureDirectory(directory)
  const temporary = temporaryBeside(target)
  await writeFile(temporary, JSON.stringify({
    version: DAILY_CACHE_VERSION,
    sourceId: source.id,
    feedUrl: source.feedUrl,
    cachedAt: new Date().toISOString(),
    episodes: episodes.slice(0, 30),
  }), { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, target)
}

function readableFailure(error) {
  const message = error instanceof Error ? error.message : ''
  if (/aborted|abort|timeout|timed out/i.test(message)) return '连接超时'
  if (!message || /fetch failed|network/i.test(message)) return '网络连接失败'
  return message
}

export async function fetchApprovedFeed(source) {
  if (!DAILY_LISTENING_SOURCES.some((candidate) => candidate.id === source?.id && candidate.feedUrl === source.feedUrl)) {
    throw new Error('来源不在批准登记表中。')
  }
  let response
  try {
    response = await fetch(source.feedUrl, {
      headers: { 'User-Agent': 'Parcours/0.4 (+local learning app)' },
      signal: AbortSignal.timeout(12_000),
    })
  } catch (error) {
    throw new Error(`${source.name} RSS ${readableFailure(error)}。`, { cause: error })
  }
  if (!response.ok) throw new Error(`${source.name} RSS 读取失败（${response.status}）。`)
  return parseRfiFeed(await response.text()).map((episode) => ({ ...episode, source: source.name }))
}

export async function buildDailyListening(date, options = {}) {
  validDate(date)
  const sources = (options.sources ?? DAILY_LISTENING_SOURCES).filter((item) => item.approved)
  if (!sources.length) throw new Error('没有经过批准的每日练耳来源。')
  const preferredIndex = Math.abs(dayNumber(date)) % sources.length
  const attemptedSourceIds = []
  const failures = []
  const customFeed = typeof options.fetchFeed === 'function'
  const fetchFeed = options.fetchFeed ?? fetchApprovedFeed
  const readFeedCache = options.readCachedFeed ?? (customFeed ? async () => undefined : readCachedFeed)
  const writeFeedCache = options.writeCachedFeed ?? (customFeed ? async () => undefined : writeCachedFeed)

  for (let offset = 0; offset < sources.length; offset += 1) {
    const source = sources[(preferredIndex + offset) % sources.length]
    attemptedSourceIds.push(source.id)
    let episodes
    let cacheUsed = false
    try {
      episodes = await fetchFeed(source)
      await Promise.resolve(writeFeedCache(source, episodes)).catch(() => undefined)
    } catch (error) {
      failures.push(`${source.name}：${readableFailure(error)}`)
      const cached = await Promise.resolve(readFeedCache(source)).catch(() => undefined)
      if (!cached?.episodes?.length) continue
      episodes = cached.episodes
      cacheUsed = true
    }

    try {
      const episode = selectDailyEpisode(episodes, date, source.minimumSeconds)
      return {
        date,
        episode,
        source,
        selection: {
          mode: 'approved-feed-daily',
          discoveredBy: 'user-approved-registry',
          deduplicatedBy: 'publisher-guid',
          preferredSourceId: sources[preferredIndex].id,
          attemptedSourceIds,
          fallbackUsed: offset > 0,
          cacheUsed,
          transcriptVerified: false,
          fallback: '首选来源失败时只顺延到其他已批准来源；网络异常时只读取本机最近成功保存的获批来源记录。',
        },
      }
    } catch (error) {
      failures.push(`${source.name}：${readableFailure(error)}`)
    }
  }
  const detail = [...new Set(failures)].slice(0, 2).join('；')
  throw new Error(`获批来源暂时无法连接，且本机还没有可用缓存。${detail ? ` ${detail}` : ''}`)
}

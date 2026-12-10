// Work that may still write to the learn folder or 书库 (a request being answered, a job it started and
// still awaits). A restore from backup (learnRestore.mjs) waits here until all of it is over before it
// swaps the folders, so nothing started earlier lands half in the old folder and half in the new one.

/** True when every promise has settled within `ms`; false (they go on) otherwise. */
export async function settlesWithin(promises, ms) {
  let timer
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms) })
  try { return await Promise.race([Promise.all(promises).then(() => true), late]) } finally { clearTimeout(timer) }
}

export function createWriteActivity() {
  const active = new Set()
  return {
    /** Counts `work` (a promise) as under way until it settles; returns it unchanged. */
    track(work) {
      const entry = Promise.resolve(work).then(() => undefined, () => undefined)
      active.add(entry)
      void entry.then(() => active.delete(entry))
      return work
    },
    get size() { return active.size },
    /**
     * Resolves true once nothing tracked is under way (work tracked meanwhile is waited for too),
     * false if that has not happened within `timeoutMs`.
     */
    async idle(timeoutMs = 30_000) {
      const deadline = Date.now() + timeoutMs
      while (active.size) {
        const left = deadline - Date.now()
        if (left <= 0) return false
        let timer
        const late = new Promise((resolve) => { timer = setTimeout(() => resolve('late'), left) })
        const outcome = await Promise.race([Promise.all([...active]), late])
        clearTimeout(timer)
        if (outcome === 'late') return active.size === 0
      }
      return true
    },
  }
}

/**
 * GET routes outside /api/learn/ that still write into the learn folder: the blind-listening pick
 * (mainline.jsonl, listening-materials.json) and opening a Cahiers or imported magazine article
 * (material-usage.jsonl). A cover shown with `preview=1` writes nothing.
 */
export const LEARN_WRITING_GETS = [
  '/api/listening/next',
  '/api/library/cahiers/daily',
  '/api/library/cahiers/article',
  '/api/library/imported/magazines/daily',
  '/api/library/imported/magazines/article',
]

/**
 * GETs outside /api/learn/ that read the learn folder (learnStore.records(), so settings.json through
 * readJsonTolerant, or a chat file). They write nothing on purpose, but a damaged file they come across is
 * copied beside itself: an export or a restore waits for the ones under way (index.mjs counts them), and
 * those that arrive while it runs leave no copy (safeFiles.mjs holdDamagedCopies). They are not refused.
 */
export const LEARN_READING_GETS = [
  '/api/listening/daily',
  '/api/listening/catalogue',
  '/api/listening/material',
  '/api/library/cahiers/daily',
  '/api/library/imported/magazines/daily',
  '/api/ai/chats',
]

/** Whether this GET reads the learn folder (above), so an export or a restore waits for it. */
export function readsLearnFolder(method, url) {
  return method === 'GET' && (LEARN_READING_GETS.includes(url.pathname) || url.pathname.startsWith('/api/ai/chats/'))
}

/** Whether this request may write into the learn folder (every non-GET counts, as before). */
export function writesLearnFolder(method, url) {
  if (method === 'HEAD') return false
  if (method !== 'GET') return true
  if (url.pathname.startsWith('/api/learn/')) return true
  return method === 'GET' && LEARN_WRITING_GETS.includes(url.pathname) && url.searchParams.get('preview') !== '1'
}

/**
 * GETs under /api/learn/ whose code was read and only reads once their side writes are skipped (index.mjs
 * skips ensureQuizPolicy, generatePruning and syncWordReviews during an export or a restore; a damaged JSON
 * file they come across is not copied then, safeFiles.mjs). Others there may write (e.g. /api/learn/tasks
 * settles exam tasks) or have not been checked, and stay refused.
 *
 * - records, pruning: learn.records() reads the files (readLines, settings via readJsonTolerant, damagedFiles).
 * - examples, exams/result, exams/recordings/*: read content and exam events.
 * - edito/transcript: editoTranscripts.get() reads edito-transcripts.json.
 * - words: words.mjs words() reads words.json.
 * - mainline/catalogue: mainline.mjs catalogue() reads the textbook manifests in the content folder.
 * - textbook/progress: textbook-progress.mjs progress() reads the page-view events.
 * - exams/mock: mock-store.mjs mockState() reads the exam events and the paper (no settle()).
 */
const MAINTENANCE_READS = ['/api/learn/records', '/api/learn/pruning', '/api/learn/examples', '/api/learn/edito/transcript', '/api/learn/exams/result',
  '/api/learn/words', '/api/learn/mainline/catalogue', '/api/learn/textbook/progress', '/api/learn/exams/mock']

/** Whether an export or a restore under way refuses this request: writes only; HEAD and the reads above go on. */
export function refusedDuringMaintenance(method, url) {
  if (method === 'HEAD') return false
  if (method === 'GET' && (MAINTENANCE_READS.includes(url.pathname) || url.pathname.startsWith('/api/learn/exams/recordings/'))) return false
  return writesLearnFolder(method, url)
}

import { appendFile, link, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { noSymlinks } from './textbooks/paths.mjs'
import { activeDecisions, candidateId, objectKey, PRUNING_ACTIONS } from '../src/learn/pruning.mjs'
import { generationDue, pruningMarkdown } from '../src/learn/utility.mjs'

export class PruningError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}
export async function optionalText(path) {
  try { return await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return ''; throw error }
}
export async function utilityLines(path) {
  return (await optionalText(path)).split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)] } catch { return [] } })
}
const dateId = (id) => typeof id === 'string' && /^\d{4}-\d\d-\d\d$/u.test(id) && Number.isFinite(Date.parse(`${id}T12:00:00Z`)) && new Date(`${id}T12:00:00Z`).toISOString().slice(0, 10) === id
const nonempty = (value, max = 1000) => typeof value === 'string' && value.trim().length > 0 && value.length <= max
async function createCompleteFile(path, contents) {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 })
    // Link publishes complete bytes atomically and refuses to replace an existing list.
    await link(temporary, path)
  } finally { await rm(temporary, { force: true }) }
}
export function validDecision(row) {
  return row && nonempty(row.id, 80) && dateId(row.listId) && nonempty(row.candidateId, 4000)
    && row.object && ['grammar', 'chunk', 'example', 'literature', 'rfi', 'magazine', 'book', 'exam', 'textbook', 'audio'].includes(row.object.kind) && nonempty(row.object.id, 2000)
    && ['retire', 'withdraw', 'revise', 'remove', 'keep', 'undo'].includes(row.action) && nonempty(row.reason)
    && ['claude', 'learner'].includes(row.executor) && Number.isFinite(Date.parse(row.at))
    && (row.action !== 'undo' || nonempty(row.undoOf, 80))
}
export async function readPruningDecisions(directory) {
  const path = join(directory, 'pruning', 'decisions.jsonl')
  await noSymlinks(path, { missing: true })
  const text = await optionalText(path), lines = text.split('\n'), output = []
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue
    let row
    try { row = JSON.parse(line) } catch {
      if (index === lines.length - 1 && !text.endsWith('\n')) continue
      throw new PruningError('修剪决定文件有损坏的记录，未改写文件。', 500)
    }
    if (!validDecision(row) || output.some((d) => d.id === row.id)) throw new PruningError('修剪决定记录无效，未改写文件。', 500)
    if (row.action === 'undo' && !output.some((d) => d.id === row.undoOf && d.action !== 'undo' && objectKey(d.object) === objectKey(row.object))) throw new PruningError('恢复记录没有对应决定。', 500)
    output.push(row)
  }
  return output
}
export function prepareDecisions(list, input, { executor = 'claude', at = new Date().toISOString() } = {}) {
  if (!dateId(list?.id) || !Array.isArray(list.candidates) || !Array.isArray(input) || !input.length || input.length > 10000 || !['claude', 'learner'].includes(executor)) throw new PruningError('决定输入需要非空 JSON 数组。')
  const seen = new Set()
  return input.map((entry) => {
    const candidate = list.candidates.find((row) => row.id === entry?.candidateId)
    if (!candidate || candidate.id !== candidateId(candidate.category, candidate.object)) throw new PruningError('候选不在这份清单里。')
    if (!PRUNING_ACTIONS[candidate.category]?.includes(entry.action)) throw new PruningError('动作与候选类别不符。')
    if (!nonempty(entry.reason)) throw new PruningError('每条决定都需要原因（最多 1000 字）。')
    if (seen.has(candidate.id)) throw new PruningError('一次输入不能重复决定同一候选。')
    seen.add(candidate.id)
    return { id: randomUUID(), listId: list.id, candidateId: candidate.id, object: candidate.object, action: entry.action, reason: entry.reason.trim(), at, executor }
  })
}
/** A lock older than this is treated as abandoned even if its pid now belongs to another process. */
export const PRUNING_LOCK_STALE_MS = 10 * 60_000
const processAlive = (pid) => {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}
/**
 * The `.write-lock` folder records who holds it (pid, time). A process killed while holding it (SIGKILL,
 * crash, the parent watchdog) leaves it behind; it is reclaimed once its owner is gone or it is too old.
 * A folder without a readable owner file is reclaimed by its own age (a crash between mkdir and write).
 */
async function staleLock(lock, { now, alive, staleMs }) {
  let owner
  try { owner = JSON.parse(await readFile(join(lock, 'owner.json'), 'utf8')) } catch { owner = undefined }
  const at = Date.parse(owner?.at)
  if (Number.isFinite(at)) return now() - at > staleMs || !Number.isInteger(owner.pid) || !alive(owner.pid) ? owner : false
  const since = await stat(lock).then((info) => info.mtimeMs, () => undefined)
  return since === undefined || now() - since > Math.min(staleMs, 60_000) ? (owner ?? {}) : false
}
export function createPruningStore(directory, { now = Date.now, alive = processAlive, staleMs = PRUNING_LOCK_STALE_MS } = {}) {
  const root = join(resolve(directory), 'pruning'), lists = join(root, 'lists'), path = join(root, 'decisions.jsonl')
  const readList = async (id) => {
    if (!dateId(id)) throw new PruningError('清单日期无效。')
    await noSymlinks(join(lists, `${id}.json`), { missing: true })
    const raw = await optionalText(join(lists, `${id}.json`))
    if (!raw) return null
    const list = JSON.parse(raw)
    if (list.version !== 1 || list.id !== id || !Array.isArray(list.candidates) || !Number.isFinite(Date.parse(list.generatedAt))) throw new PruningError('修剪清单格式无效。', 500)
    return list
  }
  async function latest() {
    await noSymlinks(lists, { missing: true })
    const names = await readdir(lists).catch((error) => { if (error.code === 'ENOENT') return []; throw error })
    const last = names.filter((name) => /^\d{4}-\d\d-\d\d\.json$/u.test(name)).sort().at(-1)
    return last ? readList(last.slice(0, 10)) : null
  }
  async function locked(run) {
    await noSymlinks(root, { missing: true }); await mkdir(root, { recursive: true })
    const lock = join(root, '.write-lock'), token = randomUUID()
    const acquire = async () => {
      try { await mkdir(lock); return true } catch (error) { if (error.code === 'EEXIST') return false; throw error }
    }
    if (!await acquire()) {
      const stale = await staleLock(lock, { now, alive, staleMs })
      // Remove only the abandoned lock we inspected, not one another writer has just taken.
      if (stale) {
        const again = await readFile(join(lock, 'owner.json'), 'utf8').then(JSON.parse, () => ({}))
        if ((again.token ?? null) === (stale.token ?? null)) await rm(lock, { recursive: true, force: true })
      }
      if (!stale || !await acquire()) throw new PruningError('另一项修剪操作正在写入，请稍后重试。', 409)
    }
    await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, at: new Date(now()).toISOString(), token }), { mode: 0o600 })
    try { return await run() } finally { await rm(lock, { recursive: true, force: true }) }
  }
  async function append(rows) {
    await noSymlinks(path, { missing: true })
    const raw = await optionalText(path)
    if (raw && !raw.endsWith('\n')) {
      try { JSON.parse(raw.split('\n').at(-1)) } catch { throw new PruningError('决定文件末尾有未写完的记录，未追加新决定，请先核对该文件。', 409) }
    }
    await appendFile(path, `${raw && !raw.endsWith('\n') ? '\n' : ''}${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, { mode: 0o600 })
  }
  return {
    latest, readList, decisions: () => readPruningDecisions(directory),
    overview: async () => ({ latest: await latest(), decisions: await readPruningDecisions(directory) }),
    async generate(build, { now = new Date(), hasAnswers = true, force = false } = {}) {
      const previous = await latest()
      if (!hasAnswers || !force && !generationDue(previous, hasAnswers, now)) {
        if (previous && !await optionalText(join(lists, `${previous.id}.md`))) await locked(async () => {
          try { await createCompleteFile(join(lists, `${previous.id}.md`), pruningMarkdown(previous)) }
          catch (error) { if (error.code !== 'EEXIST') throw error }
        })
        return { generated: false, list: previous }
      }
      return locked(async () => {
        const current = await latest()
        if (!force && !generationDue(current, hasAnswers, now)) return { generated: false, list: current }
        const list = await build(), existing = await readList(list.id)
        // A same-day CLI rerun never changes the candidate evidence already under review.
        const saved = existing ?? list
        await mkdir(lists, { recursive: true })
        if (!existing) await createCompleteFile(join(lists, `${list.id}.json`), `${JSON.stringify(list, null, 2)}\n`)
        try { await createCompleteFile(join(lists, `${list.id}.md`), pruningMarkdown(saved)) }
        catch (error) { if (error.code !== 'EEXIST') throw error }
        return { generated: !existing, list: saved }
      })
    },
    async decide(listId, input, { apply = false, executor = 'claude', print = () => {} } = {}) {
      const run = async () => {
        const list = await readList(listId)
        if (!list) throw new PruningError('没有找到这份清单。')
        const decisions = await readPruningDecisions(directory)
        const rows = prepareDecisions(list, input, { executor })
        // Retrying the exact batch is idempotent; a later changed reason/action is a new decision.
        const active = activeDecisions(decisions)
        const additions = rows.filter((row) => !active.some((d) => d.listId === row.listId && d.candidateId === row.candidateId && d.action === row.action && d.reason === row.reason && d.executor === row.executor))
        print(additions)
        if (apply && additions.length) await append(additions)
        return additions
      }
      return apply ? locked(run) : run()
    },
    async undo(id, { executor = 'learner', apply = false, reason = '恢复原来的安排', print = () => {} } = {}) {
      const run = async () => {
        const decisions = await readPruningDecisions(directory), original = decisions.find((row) => row.id === id && row.action !== 'undo')
        if (!original || !['claude', 'learner'].includes(executor) || !nonempty(reason)) throw new PruningError('恢复请求无效。')
        const previous = decisions.find((row) => row.undoOf === id)
        if (previous) return previous
        if (!activeDecisions(decisions).some((row) => row.id === id)) throw new PruningError('这条决定已被后续决定替代，请刷新。', 409)
        const row = { ...original, id: randomUUID(), action: 'undo', undoOf: id, at: new Date().toISOString(), executor, reason }
        print([row]); if (apply) await append([row]); return row
      }
      return apply ? locked(run) : run()
    },
  }
}

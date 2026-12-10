import { db, type ParcoursDatabase } from '@/db/db'
import { createId } from '@/lib/ids'
import type { PracticeGenerationRecord, PracticeGenerationRequest } from '@/types/practiceGeneration'
export type { PracticeGenerationRecord, PracticeGenerationRequest } from '@/types/practiceGeneration'
import type { ExerciseSet } from '@/types/domain'

export interface PracticeGenerationSnapshot extends PracticeGenerationRecord { durable: boolean }
type Producer = (signal: AbortSignal, progress: (message: string) => void) => Promise<{ set: ExerciseSet; sourceNotice: string }>
type RunningJob = { snapshot: PracticeGenerationSnapshot; controller?: AbortController }

function samePreparedContent(left: ExerciseSet, right: ExerciseSet) {
  const canonical = (value: ExerciseSet) => JSON.stringify({ ...value, draft: undefined, practiceState: undefined, updatedAt: undefined },
    (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)
  return canonical(left) === canonical(right)
}

/** Owns only practice generation. Page lifetime does not own its network request. */
export class PracticeGenerationManager {
  private jobs = new Map<string, RunningJob>()
  private listeners = new Set<() => void>()
  private writes: Promise<unknown> = Promise.resolve()
  private localSaves = new Set<Promise<void>>()
  constructor(private database: ParcoursDatabase) {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = (contextKey: string) => this.jobs.get(contextKey)?.snapshot
  private update(job: RunningJob, changes: Partial<PracticeGenerationSnapshot>) {
    job.snapshot = { ...job.snapshot, ...changes }
    for (const listener of this.listeners) listener()
  }
  private write(job: RunningJob, first = false) {
    const { durable: _durable, ...record } = structuredClone(job.snapshot)
    void _durable
    const operation = this.writes.catch(() => undefined).then(() => this.database.transaction('rw', this.database.preferences, async () => {
      const preference = await this.database.preferences.get('primary')
      const records = preference?.practiceGenerations ?? []
      const previous = records.find((entry) => entry.request.contextKey === record.request.contextKey)
      if (!first && previous?.id !== record.id) throw new Error('学习档案已改变，本次出题未写入新的档案。')
      if (first && previous && ['running', 'saving', 'save-failed'].includes(previous.status) && previous.id !== record.id)
        throw new Error('本课已有出题或待保存记录，请先处理它。')
      await this.database.preferences.put({ ...preference, id: 'primary', updatedAt: record.updatedAt,
        practiceGenerations: [...records.filter((entry) => entry.request.contextKey !== record.request.contextKey), record] })
    }))
    this.writes = operation.catch((error: unknown) => {
      if (!(error instanceof Error && error.message.startsWith('学习档案已改变'))) throw error
    })
    return operation
  }
  async load(contextKey: string) {
    await this.writes.catch(() => undefined)
    const stored = (await this.database.preferences.get('primary'))?.practiceGenerations?.find((entry) => entry.request.contextKey === contextKey)
    const current = this.jobs.get(contextKey)
    if (current && (current.controller || current.snapshot.status === 'saving') && stored?.id === current.snapshot.id) return current.snapshot
    if (!stored) { this.jobs.delete(contextKey); this.listeners.forEach((listener) => listener()); return undefined }
    if (current?.snapshot.id === stored.id && current.snapshot.candidate && !current.snapshot.durable) return current.snapshot
    const snapshot: PracticeGenerationSnapshot = { ...structuredClone(stored), durable: true }
    if (stored.candidate) {
      const existing = await this.database.exerciseSets.get(stored.candidate.id)
      if (existing && samePreparedContent(existing, stored.candidate)) {
        snapshot.status = 'saved'; snapshot.resultSetId = existing.id; snapshot.candidate = undefined
        snapshot.message = `已保存 ${existing.questions.length} 道题到本机。`
      } else {
        snapshot.status = 'save-failed'
        snapshot.message = '完整题组已保留在本机恢复记录中；重试保存不会重新出题。'
      }
    } else if (stored.status === 'running' || stored.status === 'saving') {
      snapshot.status = 'interrupted'
      snapshot.message = '上次出题已中断，尚无完整题组。未自动重新调用 Codex；确认选择后可重新生成。'
    }
    const job = { snapshot }
    this.jobs.set(contextKey, job)
    this.listeners.forEach((listener) => listener())
    if (snapshot.status !== stored.status) {
      this.update(job, { updatedAt: new Date().toISOString() })
      await this.write(job)
    }
    return job.snapshot
  }
  async start(request: PracticeGenerationRequest, produce: Producer) {
    const previous = this.jobs.get(request.contextKey)
    if (previous && ['running', 'saving', 'save-failed'].includes(previous.snapshot.status)) return
    const now = new Date().toISOString()
    const controller = new AbortController()
    const job: RunningJob = { controller, snapshot: { version: 1, id: createId('practice-generation'), request: structuredClone(request),
      status: 'running', message: '正在读取学习记录…', createdAt: now, updatedAt: now, durable: false } }
    this.jobs.set(request.contextKey, job)
    this.update(job, {})
    try {
      await this.write(job, true)
      this.update(job, { durable: true })
      controller.signal.throwIfAborted()
      const prepared = await produce(controller.signal, (message) => {
        if (!controller.signal.aborted) this.update(job, { message })
      })
      controller.signal.throwIfAborted()
      const candidate = structuredClone(prepared.set)
      if (candidate.unitId !== request.unitId || candidate.draft?.contextKey !== request.contextKey || candidate.questions.length !== request.count)
        throw new Error('完整候选与本次课程或题量不一致，未保存。')
      this.update(job, { candidate, sourceNotice: prepared.sourceNotice, status: 'saving', durable: false })
      await this.save(job)
    } catch (error) {
      if (controller.signal.aborted) return
      this.update(job, { status: 'failed', message: error instanceof Error ? error.message : '题目生成失败。', updatedAt: new Date().toISOString() })
      await this.write(job).catch(() => { this.update(job, { durable: false }) })
    } finally { if (job.controller === controller) job.controller = undefined }
  }
  private save(job: RunningJob) {
    const operation = (async () => {
      const candidate = job.snapshot.candidate
      if (!candidate) return
      this.update(job, { status: 'saving', message: '题组已准备好，正在保存到本机…', updatedAt: new Date().toISOString() })
      try {
        // Checkpoint the full validated set before trying the practice collection.
        await this.write(job)
        this.update(job, { durable: true })
        await this.database.transaction('rw', this.database.preferences, this.database.exerciseSets, async () => {
          const current = (await this.database.preferences.get('primary'))?.practiceGenerations?.find((entry) => entry.id === job.snapshot.id)
          if (!current || current.status !== 'saving' || current.request.contextKey !== job.snapshot.request.contextKey
            || !current.candidate || !samePreparedContent(current.candidate, candidate))
            throw new Error('学习档案已改变，本次出题未写入新的档案。')
          let existing = await this.database.exerciseSets.get(candidate.id)
          if (!existing) {
            try { await this.database.exerciseSets.add(candidate) }
            catch (error) {
              existing = await this.database.exerciseSets.get(candidate.id)
              if (!existing) throw error
            }
          }
          if (existing && !samePreparedContent(existing, candidate)) throw new Error('同一题组编号已有不同内容，未覆盖原记录。请保留原记录，或放弃这份未保存题组。')
        })
        this.update(job, { status: 'saved', resultSetId: candidate.id, candidate: undefined, durable: true,
          message: `已保存 ${candidate.questions.length} 道题到本机。${job.snapshot.sourceNotice ?? ''}`, updatedAt: new Date().toISOString() })
        const completedWrite = this.write(job)
        const completedQueue = this.writes
        // Failure to compact the checkpoint does not lose the already saved set.
        // The next load reconciles it; do not make an otherwise safe quit depend on compaction.
        await completedWrite.catch(() => undefined)
        if (this.writes === completedQueue) this.writes = Promise.resolve()
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('学习档案已改变')) {
          this.update(job, { status: 'cancelled', message: error.message, candidate: undefined, durable: false })
          return
        }
        this.update(job, { status: 'save-failed', message: error instanceof Error && error.message.startsWith('同一题组编号') ? error.message
          : job.snapshot.durable ? '题组未能加入练习，完整题目已保留在本机。可以重试保存，不会重新出题。'
            : '完整题组尚未存入本机恢复记录；当前 App 内可换页重试，但关闭 App 可能丢失，请先重试保存。' })
      }
    })()
    this.localSaves.add(operation)
    void operation.finally(() => this.localSaves.delete(operation))
    return operation
  }
  async retry(contextKey: string) {
    const job = this.jobs.get(contextKey)
    if (job?.snapshot.status === 'save-failed') await this.save(job)
  }
  async cancel(contextKey: string) {
    const job = this.jobs.get(contextKey)
    if (job?.snapshot.status !== 'running') return
    job.controller?.abort()
    this.update(job, { status: 'cancelled', message: '已取消生成，未保存不完整题组。', updatedAt: new Date().toISOString() })
    await this.write(job).catch(() => this.update(job, { durable: false }))
  }
  async discard(contextKey: string) {
    const job = this.jobs.get(contextKey)
    if (!job || ['running', 'saving'].includes(job.snapshot.status)) return
    this.update(job, { status: 'cancelled', candidate: undefined, resultSetId: undefined, message: '', updatedAt: new Date().toISOString() })
    await this.write(job)
  }
  async interrupt() {
    for (const job of this.jobs.values()) {
      if (job.snapshot.status !== 'running') continue
      job.controller?.abort()
      this.update(job, { status: 'interrupted', message: '上次出题已中断，尚无完整题组。未自动重新调用 Codex；确认选择后可重新生成。', updatedAt: new Date().toISOString() })
      void this.write(job).catch(() => this.update(job, { durable: false }))
    }
    // Never wait for the model. Only local candidate/checkpoint writes may delay quit.
    await this.flush()
  }
  async flush() {
    let pending: Promise<unknown>
    do { pending = this.writes; await pending; await Promise.all([...this.localSaves]) } while (pending !== this.writes)
  }
}

const managers = new WeakMap<ParcoursDatabase, PracticeGenerationManager>()
export function practiceGenerationManager(database: ParcoursDatabase = db) {
  let manager = managers.get(database)
  if (!manager) { manager = new PracticeGenerationManager(database); managers.set(database, manager) }
  return manager
}
export const flushPracticeGenerationWrites = (database: ParcoursDatabase = db) => practiceGenerationManager(database).flush()
export async function interruptPracticeGenerations(database: ParcoursDatabase = db) {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([practiceGenerationManager(database).interrupt(), new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('出题恢复记录尚未保存，请重试退出。')), 3_000)
    })])
  } finally { clearTimeout(timeout) }
}

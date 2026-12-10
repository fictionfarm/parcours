import type { MaterialSubmission } from '../materials/types'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { learnApi, mainlineApi, materialApi } from '../api'
import type { MaterialAttempt } from '../materials/types'
import type { Attempt, AudioAnalysis, Flag, FluencyInput, FluencyRecord, LearnRecords, LearnSettings, ListeningInput, ListeningRecord, ReadingInput, ReadingRecord, WritingInput, WritingRecord, SpeakingInput, SpeakingRecord } from './types'
import { RecordsContext } from './recordsContext'
import { createOutbox, recordId, type OutboxEntry, type OutboxState } from './outbox'
import type { MainlineEvent } from '../../learn/coreSession.mjs'

/** Adds a saved row once: a copy answered again for the same clientId (a retry whose first answer was lost) is not shown twice. */
function addOnce<T>(list: T[], saved: T): T[] {
  const id = (saved as { clientId?: unknown }).clientId
  if (list.includes(saved) || (typeof id === 'string' && list.some((row) => (row as { clientId?: unknown }).clientId === id))) return list
  return [...list, saved]
}

export function RecordsProvider({ children }: { children: ReactNode }) {
  const [records, setRecords] = useState<LearnRecords>()
  const [error, setError] = useState<string>()
  const [generation, setGeneration] = useState(0)
  const pending = useRef(new Set<Promise<unknown>>())
  const beforeFlush = useRef(new Set<() => Promise<void>>())
  const readingWrites = useRef(new Map<string, Promise<void>>())
  const savedReadings = useRef(new Set<string>())
  // The reading record as first handed to the queue, per sessionId: a page saving it again (重试保存阅读记录
  // rebuilds it, with a later time) sends this one, under the same clientId, so it is written once.
  const queuedReadings = useRef(new Map<string, ReadingInput & { clientId: string }>())
  const [readingSaveError, setReadingSaveError] = useState<string>()
  const [outboxState, setOutboxState] = useState<OutboxState>()
  const loaded = useRef(false)
  const reload = useCallback(() => setGeneration((count) => count + 1), [])
  // Every learning-record write goes through the outbox (outbox.ts): kept on this Mac until the service
  // has it, retried, and sent with its own id so a retry is written once.
  const [outbox] = useState(() => createOutbox({
    // Nothing is sent before the records name their folder (setDirectory below): a record queued for
    // another folder (before a restore, another profile) must not go into this one.
    waitForDirectory: true,
    send: ({ id, kind, payload }) => {
      const record = kind === 'material' ? payload : { ...payload, clientId: id }
      switch (kind) {
        case 'attempt': return learnApi.addAttempt(record as unknown as Omit<Attempt, 'at'>)
        case 'flag': return learnApi.addFlag(record as unknown as Omit<Flag, 'at'>)
        case 'fluency': return learnApi.addFluency(record as unknown as FluencyInput)
        case 'listening': return learnApi.addListening(record as unknown as ListeningInput)
        case 'speaking': return learnApi.addSpeaking(record as unknown as SpeakingInput)
        case 'writing': return learnApi.addWriting(record as unknown as WritingInput)
        case 'reading': return learnApi.addReading(record as unknown as ReadingInput)
        case 'material': return materialApi.submit(record as unknown as MaterialSubmission)
      }
    },
  }))
  useEffect(() => {
    window.addEventListener('focus', reload)
    window.addEventListener('parcours:pruning-changed', reload)
    // A saved lookup can queue the word for review (查两次进复习); the margins and 今天 read the queue from the records.
    window.addEventListener('parcours:words-changed', reload)
    return () => { window.removeEventListener('focus', reload); window.removeEventListener('parcours:pruning-changed', reload); window.removeEventListener('parcours:words-changed', reload) }
  }, [reload])
  const addMainlineEvent = useCallback((event: MainlineEvent) => setRecords((current) => current
    && !current.mainline?.some((e) => e.type === event.type && e.sessionId === event.sessionId && e.at === event.at)
    ? { ...current, mainline: [...(current.mainline ?? []), event] } : current), [])
  useEffect(() => {
    let alive = true
    learnApi.records()
      .then((value) => { if (alive) { loaded.current = true; outbox.setDirectory(value.directory); setRecords({ ...value, fluency: value.fluency ?? [], reading: value.reading ?? [], listening: value.listening ?? [], writing: value.writing ?? [], speaking: value.speaking ?? [] }); setError(undefined) } })
      // A refresh that fails (e.g. 503 while a backup is written) keeps the records already shown.
      .catch((reason: unknown) => { if (alive && !loaded.current) setError(reason instanceof Error ? reason.message : '学习记录读取失败。') })
    return () => { alive = false }
  }, [generation, outbox])

  const track = useCallback(<T,>(write: Promise<T>) => {
    pending.current.add(write)
    void write.finally(() => pending.current.delete(write)).catch(() => undefined)
    return write
  }, [])

  const [mainlineSaveError, setMainlineSaveError] = useState<string>()
  const syncFailed = useRef(false)
  const syncMainline = useCallback(async () => {
    try {
      const { completed } = await track(mainlineApi.sync())
      syncFailed.current = false; setMainlineSaveError(undefined)
      if (completed) {
        setRecords((current) => current && !current.mainline?.some((e) => e.type === 'core-complete' && e.sessionId === completed.sessionId)
          ? { ...current, mainline: [...(current.mainline ?? []), completed] } : current)
      }
    } catch {
      syncFailed.current = true; setMainlineSaveError('学习记录已保存，核心一局的完成事件还没有保存上。')
    }
  }, [track])
  useEffect(() => {
    const changed = () => { reload(); void syncMainline() }
    window.addEventListener('parcours:learning-changed', changed)
    return () => window.removeEventListener('parcours:learning-changed', changed)
  }, [reload, syncMainline])

  // A record saved by a later retry (this visit or after a reload) joins the records shown.
  useEffect(() => outbox.listen({
    onChange: (state) => {
      setOutboxState(state)
      if (!outbox.entries().some((entry) => entry.kind === 'reading' && entry.tries > 0 && !entry.rejected)) setReadingSaveError(undefined)
    },
    onSaved: (entry: OutboxEntry, saved: unknown) => {
      setRecords((current) => {
        if (!current) return current
        switch (entry.kind) {
          case 'material': { const record = saved as MaterialAttempt; return { ...current, materialAttempts: [...(current.materialAttempts ?? []).filter((item) => item.id !== record.id), record] } }
          case 'attempt': return { ...current, attempts: addOnce(current.attempts, saved as Attempt) }
          case 'flag': return { ...current, flags: addOnce(current.flags, saved as Flag) }
          case 'fluency': return { ...current, fluency: addOnce(current.fluency, saved as FluencyRecord) }
          case 'listening': return { ...current, listening: addOnce(current.listening, saved as ListeningRecord) }
          case 'speaking': return { ...current, speaking: addOnce(current.speaking, saved as SpeakingRecord) }
          case 'writing': return { ...current, writing: addOnce(current.writing, saved as WritingRecord) }
          case 'reading': return { ...current, reading: addOnce(current.reading, saved as ReadingRecord) }
        }
      })
      if (entry.kind !== 'material' && entry.kind !== 'flag' && entry.payload.activityId) void syncMainline()
    },
  }), [outbox, syncMainline])
  useEffect(() => outbox.start(), [outbox])

  const recordMaterialAttempt = useCallback(async (input: MaterialSubmission) => {
    const saved = await track(outbox.submit<MaterialAttempt>('material', input))
    setRecords((current) => current && { ...current, materialAttempts: [...(current.materialAttempts ?? []).filter((entry) => entry.id !== saved.id), saved] })
    return saved
  }, [outbox, track])

  const recordAttempt = useCallback(async (attempt: Omit<Attempt, 'at'>) => {
    const saved = await track(outbox.submit<Attempt>('attempt', attempt))
    setRecords((current) => current && (saved.activityId?.startsWith('quiz-') && current.attempts.some((a) => a.activityId === saved.activityId && a.itemId === saved.itemId && a.kind === 'first')
      ? current : { ...current, attempts: addOnce(current.attempts, saved) }))
    if (attempt.activityId) await syncMainline()
  }, [outbox, track, syncMainline])

  const flagItem = useCallback(async (flag: Omit<Flag, 'at'>) => {
    const saved = await track(outbox.submit<Flag>('flag', flag))
    setRecords((current) => current && { ...current, flags: addOnce(current.flags, saved) })
  }, [outbox, track])

  const recordFluency = useCallback(async (record: FluencyInput) => {
    const saved = await track(outbox.submit<FluencyRecord>('fluency', record))
    setRecords((current) => current && { ...current, fluency: addOnce(current.fluency, saved) })
    if (record.activityId) await syncMainline()
  }, [outbox, track, syncMainline])

  const attachFluencyAudioAnalysis = useCallback(async (sessionId: string, rep: number, analysis: AudioAnalysis) => {
    const updated = await track(learnApi.attachFluencyAudioAnalysis(sessionId, rep, analysis))
    setRecords((current) => current && {
      ...current,
      fluency: current.fluency.map((row) => row.kind === 'reread' && row.sessionId === sessionId && row.rep === rep ? updated : row),
    })
  }, [track])

  const recordListening = useCallback(async (record: ListeningInput) => {
    const saved = await track(outbox.submit<ListeningRecord>('listening', record))
    setRecords((current) => current && { ...current, listening: addOnce(current.listening, saved) })
    if (record.activityId) await syncMainline()
  }, [outbox, track, syncMainline])

  const recordSpeaking = useCallback(async (record: SpeakingInput) => {
    const saved = await track(outbox.submit<SpeakingRecord>('speaking', record))
    setRecords((current) => current && { ...current, speaking: addOnce(current.speaking, saved) })
    if (record.activityId) await syncMainline()
  }, [outbox, track, syncMainline])

  const recordWriting = useCallback(async (record: WritingInput) => {
    const saved = await track(outbox.submit<WritingRecord>('writing', record))
    setRecords((current) => current && { ...current, writing: addOnce(current.writing, saved) })
    if (record.activityId) await syncMainline()
  }, [outbox, track, syncMainline])

  const saveSettings = useCallback(async (settings: Partial<LearnSettings>) => {
    // Shown at once; if the write fails, the stored settings are read back.
    setRecords((current) => current && { ...current, settings: { ...current.settings, ...settings } })
    try {
      const saved = await track(learnApi.saveSettings(settings))
      setRecords((current) => current && { ...current, settings: saved })
    } catch (reason) {
      setGeneration((count) => count + 1)
      throw reason
    }
  }, [track])

  const recordReading = useCallback((record: ReadingInput): Promise<void> => {
    if (savedReadings.current.has(record.sessionId)) return Promise.resolve()
    const ongoing = readingWrites.current.get(record.sessionId)
    if (ongoing) return ongoing
    const pinned = queuedReadings.current.get(record.sessionId) ?? { ...record, clientId: recordId() }
    queuedReadings.current.set(record.sessionId, pinned)
    const write = track(outbox.submit<ReadingRecord>('reading', pinned).then((saved) => {
      savedReadings.current.add(record.sessionId)
      queuedReadings.current.delete(record.sessionId)
      setRecords((current) => current && { ...current, reading: addOnce(current.reading, saved) })
    }).catch((reason: unknown) => {
      // Refused, so no longer queued: the page's next save is a new try with what it holds then.
      if (!outbox.entries().some((entry) => entry.id === pinned.clientId)) queuedReadings.current.delete(record.sessionId)
      // Still queued (outbox.ts): sent again later, and by 重试保存阅读进度.
      if (record.kind === 'free' && outbox.entries().some((entry) => entry.kind === 'reading' && entry.payload.sessionId === record.sessionId)) {
        savedReadings.current.add(record.sessionId)
        setReadingSaveError(reason instanceof Error ? reason.message : '阅读进度没有保存上。')
      }
      throw reason
    }).finally(() => {
      readingWrites.current.delete(record.sessionId)
    }))
    readingWrites.current.set(record.sessionId, write)
    return write
  }, [outbox, track])

  // The learner asking, like 现在重试: also sends a head that failed too often, which holds the reading back.
  const retryReading = useCallback(() => outbox.retry(true), [outbox])
  const retryRecords = useCallback(() => outbox.retry(true), [outbox])
  const discardRejectedRecords = useCallback(() => outbox.discardRejected(), [outbox])
  const holdRecordQueue = useCallback(() => outbox.hold(), [outbox])
  const registerBeforeFlush = useCallback((save: () => Promise<void>) => {
    beforeFlush.current.add(save)
    return () => { beforeFlush.current.delete(save) }
  }, [])

  const flush = useCallback(async () => {
    const prepared = await Promise.allSettled([...beforeFlush.current].map((save) => save()))
    // Every record still queued is sent again here, so 重试保存 at quit can actually succeed
    // (free-reading progress whose reader page is already gone included), then the mainline sync.
    await outbox.retry(true)
    if (syncFailed.current) await syncMainline()
    const results = await Promise.allSettled([...pending.current])
    return [...prepared, ...results].every((result) => result.status === 'fulfilled') && outbox.size === 0 && !syncFailed.current
  }, [outbox, syncMainline])

  const value = useMemo(() => ({ records, error, recordMaterialAttempt, recordAttempt, recordFluency, attachFluencyAudioAnalysis, recordReading, recordListening, recordWriting, recordSpeaking, flagItem, saveSettings, flush, registerBeforeFlush, readingSaveError, retryReading, reload, addMainlineEvent, mainlineSaveError, syncMainline, unsavedRecords: (outboxState?.waiting ?? 0) + (outboxState?.stuck ?? 0), outboxState, retryRecords, discardRejectedRecords, holdRecordQueue }),
    [records, error, recordMaterialAttempt, recordAttempt, recordFluency, attachFluencyAudioAnalysis, recordReading, recordListening, recordWriting, recordSpeaking, flagItem, saveSettings, flush, registerBeforeFlush, readingSaveError, retryReading, reload, addMainlineEvent, mainlineSaveError, syncMainline, outboxState, retryRecords, discardRejectedRecords, holdRecordQueue])
  return <RecordsContext.Provider value={value}>{children}</RecordsContext.Provider>
}

import prompts from '../../../content/mainline/prompts.json'
import documentsFile from '../../../content/speaking/documents.json'
import { LITERATURE } from './reading'
import { localDate } from './schedule'
import type { ReadingRecord, SpeakingRecord, WritingRecord } from './types'

export interface SpeakingDocument {
  id: string; level: 'A1' | 'A2' | 'B1' | 'B2'; titleFr: string; textFr: string; questionFr: string; questionZh: string; anglesZh: string[]
}
export const SPEAKING_DOCUMENTS = documentsFile.documents as SpeakingDocument[]
export const SPEAKING_SECONDS = prompts.speakingSeconds
export const RETELL_SECONDS = [240, 180, 120] as const
export const durationLabel = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)} 分 ${String(Math.round(seconds) % 60).padStart(2, '0')} 秒`
export const clockLabel = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, '0')}`
export const elapsedSeconds = (started: number, now: number, maximum: number) => Math.min(maximum, Math.max(0, (now - started) / 1000))

export function retellSummary(rounds: readonly number[]) {
  return rounds.length === 3 && rounds[0] > rounds[1] && rounds[1] > rounds[2]
    ? '同样的内容讲得越来越短，就是在练流利度。'
    : `这一次三轮的用时：${rounds.map(durationLabel).join('、')}。目标是同样的内容一轮比一轮讲得短。`
}

export function nextSpeakingDocument(records: SpeakingRecord[], documents = SPEAKING_DOCUMENTS) {
  const used = new Set(records.map((record) => record.documentId))
  const last = [...records].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  const level = documents.find((doc) => doc.id === last?.documentId)?.level === 'B1' ? 'B2' : 'B1'
  return documents.find((doc) => doc.level === level && !used.has(doc.id)) ?? documents.find((doc) => !used.has(doc.id))
}
export function todayOutput(writing: WritingRecord[], speaking: SpeakingRecord[], now = new Date()): 'writing' | 'speaking' {
  const latest = (records: { at: string }[]) => records.reduce((at, record) => Math.max(at, Date.parse(record.at) || 0), 0)
  const written = latest(writing.filter((record) => record.mode === 'daily'))
  const spoken = latest(speaking)
  const today = localDate(now)
  if ((written && localDate(new Date(written)) === today) || (spoken && localDate(new Date(spoken)) === today)) return written >= spoken ? 'writing' : 'speaking'
  return written <= spoken ? 'writing' : 'speaking'
}
export function recentSpeaking(records: SpeakingRecord[], now = new Date()) {
  const first = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13))
  const today = localDate(now)
  const recent = records.filter((record) => localDate(record.at) >= first && localDate(record.at) <= today).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const assessed = recent.filter((record) => record.recognized !== null)
  return { records: recent, assessed: assessed.length, okRatio: assessed.length ? assessed.filter((record) => record.recognized === 'ok').length / assessed.length : null }
}
export interface RetellSource { source: 'literature' | 'speaking' | 'textbook'; sourceId: string; title: string; text: string }
export const debateRetellSource = (doc: SpeakingDocument): RetellSource => ({ source: 'speaking', sourceId: doc.id, title: doc.titleFr, text: doc.textFr })
export function defaultRetellSource(reading: ReadingRecord[], speaking: SpeakingRecord[]): RetellSource {
  const candidates = [
    ...reading.flatMap((record) => {
      const doc = LITERATURE.find((item) => item.id === record.docId)
      return doc ? [{ at: record.at, value: { source: 'literature' as const, sourceId: `${doc.id}:${record.from}-${record.to}`,
        title: `${doc.title} · ${record.from}–${record.to}`, text: doc.paragraphs.slice(record.from - 1, record.to).join('\n\n') } }] : []
    }),
    ...speaking.flatMap((record) => {
      const doc = SPEAKING_DOCUMENTS.find((item) => item.id === record.documentId)
      return doc ? [{ at: record.at, value: debateRetellSource(doc) }] : []
    }),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return candidates[0]?.value ?? debateRetellSource(SPEAKING_DOCUMENTS[0])
}

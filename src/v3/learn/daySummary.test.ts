import { describe, expect, it } from 'vitest'
import { daySummary } from './daySummary'
import type { LearnRecords } from './types'

const at = (day: number, hour = 10) => new Date(2026, 11, day, hour).toISOString()
const names = { reading: (docId: string) => `《${docId}》`, writing: () => 'Une séance', speaking: (id: string) => `Débat ${id}` }
const empty: LearnRecords = { directory: '/tmp/test', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
const attempt = (day: number, itemId: string, correct: boolean, kind: 'first' | 'retry' = 'first') => ({ at: at(day), itemId, answer: 'x', correct, ms: 900, kind, sessionId: `s-${day}` })
const ref = { kind: 'textbook' as const, id: 'latelier-a2', unit: '2', label: 'L’atelier A2' }

describe('daySummary', () => {
  it('gives no line for a kind without records, and none at all for an empty day', () => {
    expect(daySummary(empty, '2026-12-06', names)).toEqual([])
    const lines = daySummary({ ...empty, attempts: [attempt(6, 'a', true)] }, '2026-12-06', names)
    expect(lines.map((line) => line.kind)).toEqual(['语法'])
  })

  it('does not call a skipped retell a retell', () => {
    const listened = (retell: unknown) => ({ ...empty, listening: [{ at: at(6), kind: 'blind', sourceId: 's', episodeId: 'e', title: 'Piste inventée', correct: 1, total: 2, gaps: 0, gapsCorrect: 0, replayed: false, seconds: 60, sessionId: 'l', retell } as unknown as LearnRecords['listening'][number]] })
    expect(daySummary(listened({ mode: 'skipped' }), '2026-12-06', names)[0].text).toBe('Piste inventée（1/2 题）')
    expect(daySummary(listened({ mode: 'spoken' }), '2026-12-06', names)[0].text).toBe('Piste inventée（1/2 题 · 有复述）')
  })
  it('counts first answers only and the earlier mistakes put right that day', () => {
    const records = { ...empty, attempts: [attempt(4, 'a', false), attempt(6, 'a', true), attempt(6, 'b', false), attempt(6, 'b', true, 'retry'), attempt(6, 'c', true)] }
    expect(daySummary(records, '2026-12-06', names)).toEqual([{ kind: '语法', text: '完成 3 题（对 2 题 · 67%），改对 1 道旧错题' }])
    expect(daySummary(records, '2026-12-04', names)).toEqual([{ kind: '语法', text: '完成 1 题（对 0 题 · 0%）' }])
  })

  it('lists the seven kinds in order from one day of records', () => {
    const records: LearnRecords = { ...empty,
      textbook: [{ type: 'page-view', at: at(6), sessionId: 'p', sourceRef: { ...ref, page: 20 } }, { type: 'page-view', at: at(6, 11), sessionId: 'p', sourceRef: { ...ref, page: 21 } }, { type: 'page-view', at: at(6, 12), sessionId: 'p', sourceRef: { ...ref, page: 20 } }],
      mainline: [{ type: 'core-complete', sessionId: 'core', at: at(6, 13), sourceRef: ref }],
      attempts: [attempt(6, 'a', true)],
      listening: [{ at: at(6), kind: 'blind', sourceId: 'rfi-journal-facile', episodeId: 'e', title: 'Cinéma de quartier', correct: 4, total: 5, gaps: 6, gapsCorrect: 6, replayed: false, seconds: 300, sessionId: 'l', retell: { mode: 'spoken' } } as unknown as LearnRecords['listening'][number]],
      reading: [{ at: at(6), kind: 'section', source: 'literature', docId: 'daudet', from: 1, to: 3, words: 200, seconds: 60, lookups: 1, sessionId: 'r1' }, { at: at(6, 15), kind: 'section', source: 'literature', docId: 'daudet', from: 4, to: 6, words: 280, seconds: 60, lookups: 3, sessionId: 'r2' }],
      fluency: [{ kind: 'conjugation', verb: 'aller', tense: 'présent', person: 'nous', answer: 'allons', correct: true, ms: 2000, at: at(6), sessionId: 'f' }, { kind: 'retell', source: 'literature', sourceId: 'daudet', rounds: [200, 160, 110], at: at(6), sessionId: 'f' }],
      writing: [{ at: at(6), kind: 'piece', mode: 'daily', sujetId: 's', text: 'Bonjour', words: 96, seconds: 600, provider: 'claude', corrections: [{ original: 'a', corrected: 'b', type: 'grammaire', explanationZh: '', accepted: true }, { original: 'c', corrected: 'd', type: 'accord', explanationZh: '', accepted: false }], structure: {} as never, sessionId: 'w' }],
      speaking: [{ at: at(6), kind: 'debate', documentId: 'd1', seconds: 160, transcript: '', recognized: 'ok', structure: null, followUps: [{ questionFr: 'q', answerTranscript: 'a' }, { questionFr: 'q', answerTranscript: 'a' }], sessionId: 'sp' }],
      tasks: [{ type: 'completed', taskId: 't', ladderId: 'A2-1', rung: 2, at: at(6), method: 'ai', score: 8, total: 10 }],
    }
    expect(daySummary(records, '2026-12-06', names)).toEqual([
      { kind: '课本', text: 'L’atelier A2 · U2（翻看 2 页） · 完成一局主线' },
      { kind: '语法', text: '完成 1 题（对 1 题 · 100%）' },
      { kind: '盲听', text: 'Cinéma de quartier（4/5 题 · 填空 6/6 · 有复述）', to: '/listening?result=l' },
      { kind: '阅读', text: '《daudet》（第 1–6 段 · 480 词 · 查词 4 次）' },
      { kind: '流利度', text: '变位 1 题（100%）、4/3/2 复述 1 轮' },
      { kind: '写作', text: 'Une séance · 96 词（纠正 2 处，接受 1 处）', to: '/writing?piece=w' },
      { kind: '口语', text: 'Débat d1 · 2:40（追问 2 轮）' },
      { kind: '阶梯任务', text: '通过第 2 级' },
    ])
    expect(daySummary(records, '2026-12-05', names)).toEqual([])
  })
})

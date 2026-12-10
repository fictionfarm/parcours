import { describe, expect, it } from 'vitest'
import type { MaterialLesson } from '@/types/materialLesson'
import { parsePrivateMaterialLesson, privateMaterialCatalogSchema } from './materialLessonValidation'

const lesson: MaterialLesson = {
  id: 'synthetic-private', version: 1, title: '原创测试', level: 'A1', weekIds: [1], minutes: 10, outcome: '理解原创片段',
  source: { resourceId: 'original', title: '原创', edition: '1', localPath: '/api/library/original', sha256: 'a'.repeat(64), license: 'original', attribution: '合成测试', url: '/api/library/original' },
  audio: { url: '/api/library/original/audio', title: '原创音轨', sha256: 'b'.repeat(64), expectedDurationSeconds: 100, sourcePage: 1, transcriptPage: 2 },
  blocks: [{ id: 'source', page: 1, exercise: '1', provenance: 'source-verbatim', title: '合成来源', text: 'La porte est ouverte.' }],
  steps: [{ id: 'listen', title: '听', instruction: '听原始音轨', kind: 'listen', blockIds: ['source'] },
    { id: 'questions', title: '作答', instruction: '回答', kind: 'questions', blockIds: ['source'], questions: [{ id: 'q1', blockId: 'source', provenance: 'authored-from-source', kind: 'choice', prompt: 'Comment est la porte ?', options: ['ouverte', 'fermée'], answers: ['ouverte'], explanation: '原文说明门开着。', evidence: 'La porte est ouverte.' }] }],
  phrases: [{ id: 'phrase', blockId: 'source', term: 'la porte', meaning: '门', example: 'La porte est ouverte.', recallPrompt: '门怎么说？', register: 'neutral' }],
  output: { prompt: '描述房间', minimumLines: 2, support: '写两句。' },
}
describe('local material response boundary', () => {
  it('keeps source, audio identity and teaching references for a valid local response', () => {
    expect(parsePrivateMaterialLesson(lesson, lesson.id)).toEqual(lesson)
  })
  it('rejects mismatched lesson identity, missing audio and remote source redirects', () => {
    expect(() => parsePrivateMaterialLesson(lesson, 'other')).toThrow()
    for (const change of [
      { ...lesson, audio: undefined },
      { ...lesson, audio: { ...lesson.audio!, url: 'https://example.com/private-audio' } },
      { ...lesson, source: { ...lesson.source, localPath: '//example.com/private.pdf' } },
      { ...lesson, audio: { ...lesson.audio!, sha256: 'unverified' } },
    ]) expect(() => parsePrivateMaterialLesson(change, lesson.id)).toThrow()
  })
  it('rejects detached evidence, unoffered answer keys and duplicate question identities', () => {
    for (const mutate of [
      (value: MaterialLesson) => { value.steps[1].questions![0].evidence = 'Not in this original.' },
      (value: MaterialLesson) => { value.steps[1].questions![0].answers = ['absente'] },
      (value: MaterialLesson) => { value.steps[1].questions!.push(value.steps[1].questions![0]) },
      (value: MaterialLesson) => { value.blocks.push({ ...value.blocks[0], id: 'elsewhere' }); value.steps[1].questions![0].blockId = 'elsewhere' },
    ]) { const changed = structuredClone(lesson); mutate(changed); expect(() => parsePrivateMaterialLesson(changed, lesson.id)).toThrow() }
  })
  it('allows unavailable catalog metadata with a precise issue but rejects broken page references', () => {
    const entry = { id: lesson.id, title: lesson.title, resourceId: 'original', level: 'A1', weekIds: [1], minutes: 10, pages: [1, 2], available: false, issue: '本机音轨缺失' }
    expect(privateMaterialCatalogSchema.parse({ lessons: [entry] }).lessons[0].issue).toBe('本机音轨缺失')
    expect(privateMaterialCatalogSchema.safeParse({ lessons: [{ ...entry, pages: [-1] }] }).success).toBe(false)
    expect(privateMaterialCatalogSchema.safeParse({ lessons: [{ ...entry, pages: [] }] }).success).toBe(false)
    expect(privateMaterialCatalogSchema.parse({ lessons: [{ ...entry, pages: [], sourceLabel: '2025-02-14 笔记' }] }).lessons[0].pages).toEqual([])
  })
  it('preserves dated text references and rejects fictional page or mismatched source formats', () => {
    const notes = structuredClone(lesson)
    notes.source.documentFormat = 'html'
    delete notes.audio
    notes.steps = notes.steps.slice(1)
    delete notes.blocks[0].page
    notes.blocks[0].sourceLabel = '2025-02-14 · 原创测试段落'
    notes.blocks[0].textAnchor = notes.blocks[0].text
    expect(parsePrivateMaterialLesson(notes, notes.id)).toEqual(notes)
    for (const mutate of [
      (value: MaterialLesson) => { value.blocks[0].page = 214 },
      (value: MaterialLesson) => { delete value.blocks[0].textAnchor },
      (value: MaterialLesson) => { delete value.blocks[0].sourceLabel },
      (value: MaterialLesson) => { value.source.documentFormat = 'pdf' },
    ]) { const changed = structuredClone(notes); mutate(changed); expect(() => parsePrivateMaterialLesson(changed, notes.id)).toThrow() }
  })
})

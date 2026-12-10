import type { MaterialLesson } from '@/types/materialLesson'

// Authored fixture for old-archive compatibility; no external material is read.
export const legacyMaterialFixture: MaterialLesson = {
  id: 'archive-authored', version: 1, title: '原创雨天记录', level: 'B1', weekIds: [21], minutes: 10, outcome: '区分背景与事件',
  source: { resourceId: 'original-test', title: '原创测试', edition: '1', localPath: '', sha256: 'a'.repeat(64), license: 'original', attribution: '测试原创', url: 'https://example.test/original' },
  blocks: [
    { id: 'scene', page: 1, exercise: '1', provenance: 'authored-from-source', title: '雨天', text: 'Il pleuvait. Léa a ouvert son parapluie.' },
    { id: 'reference', page: 2, exercise: '2', provenance: 'authored-from-source', title: '表达', text: 'Je vais ouvrir mon parapluie.' },
  ],
  steps: [
    { id: 'read', title: '读', instruction: '阅读', kind: 'read', blockIds: ['scene', 'reference'] },
    { id: 'questions', title: '答', instruction: '作答', kind: 'questions', blockIds: ['scene', 'reference'], questions: [
      { id: 'background', blockId: 'scene', provenance: 'authored-from-source', kind: 'choice', prompt: '天气背景？', options: ['Il pleuvait.', 'Léa a ouvert son parapluie.'], answers: ['Il pleuvait.'], explanation: '天气是背景。', evidence: 'Il pleuvait.' },
      { id: 'event', blockId: 'scene', provenance: 'authored-from-source', kind: 'fill', prompt: 'Léa ___ ouvert son parapluie.', answers: ['a'], explanation: 'ouvrir 用 avoir。', evidence: 'a ouvert' },
    ] },
    { id: 'output', title: '写', instruction: '写六行', kind: 'output', blockIds: ['scene'] },
    { id: 'collect', title: '收词', instruction: '收词', kind: 'collect', blockIds: ['scene', 'reference'] },
  ],
  phrases: [
    { id: 'umbrella', blockId: 'scene', term: 'ouvrir son parapluie', meaning: '撑开雨伞', example: 'Je vais ouvrir mon parapluie.', recallPrompt: '撑开雨伞？', register: 'neutral' },
    { id: 'rain', blockId: 'reference', term: 'Il pleuvait.', meaning: '当时下着雨。', example: 'Il pleuvait.', recallPrompt: '当时下着雨？', register: 'neutral' },
  ],
  output: { prompt: '写六行。', minimumLines: 6, support: '每行一句。' },
}

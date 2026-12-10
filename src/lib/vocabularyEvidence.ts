import type { VocabularyEntry } from '@/types/domain'

export const VOCABULARY_NOT_APPLICABLE = '不适用'

export function vocabularyCaptureErrors(entry: Pick<VocabularyEntry, 'term' | 'meaning'>): string[] {
  return [
    ['法语词或句块', entry.term],
    ['中文含义', entry.meaning],
  ].filter(([, value]) => !value.trim()).map(([label]) => `${label}不能为空`)
}

export function hasVocabularyCaptureEvidence(entry: Pick<VocabularyEntry, 'term' | 'meaning'>): boolean {
  return vocabularyCaptureErrors(entry).length === 0
}

export function vocabularyEvidenceErrors(entry: VocabularyEntry): string[] {
  const fields: Array<[string, string]> = [
    ['法语词或句块', entry.term],
    ['中文含义', entry.meaning],
    ['词性', entry.partOfSpeech],
    ['阴阳性或变位', entry.genderOrConjugation],
    ['固定介词', entry.fixedPreposition],
    ['搭配 1', entry.collocations[0]],
    ['搭配 2', entry.collocations[1]],
    ['词族', entry.wordFamily],
    ['反义或易混词', entry.antonymOrConfusable],
    ['个人例句', entry.personalExample],
  ]
  return fields.filter(([, value]) => !value.trim()).map(([label]) => `${label}不能为空；无适用内容时请明确填写“${VOCABULARY_NOT_APPLICABLE}”`)
}

export function hasCompleteVocabularyEvidence(entry: VocabularyEntry): boolean {
  return vocabularyEvidenceErrors(entry).length === 0
}

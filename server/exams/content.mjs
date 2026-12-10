import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { noSymlinks, safePath } from '../textbooks/paths.mjs'
import { contentItemRoot, listContentItems } from '../contentLibrary.mjs'
import { mockEligibility, mockDurations, productionItems } from './mock-rules.mjs'
import { prepAutomatic } from './prep-rules.mjs'

export const EXAM_ID = /^(?:delf-(?:a1-1|a1|a2|b1|b2)|dalf-(?:c1|c2)|abc-delf-b2|entrainez-delf-b2)-[a-z0-9-]+$/u
export class ExamError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}
export async function examManifest(content, id) {
  if (!EXAM_ID.test(id)) throw new ExamError('样题编号无效。')
  const manifest = JSON.parse(await readFile(await safePath(contentItemRoot(content, 'exams', id), `${id}/manifest.json`), 'utf8'))
  if (manifest.schemaVersion !== 1 || manifest.id !== id || manifest.dryRun || !manifest.sections || !manifest.fingerprint) throw new ExamError('样题尚未完成导入。', 409)
  return manifest
}
export async function examCatalogue(content) {
  // Bundled content library first, then the local archive; the library wins for the same exam.
  const result = []
  for (const entry of listContentItems(content, 'exams')) {
    if (!EXAM_ID.test(entry.name)) continue
    await noSymlinks(entry.root)
    try { result.push(await examManifest(content, entry.name)) }
    catch (error) { if (error.code !== 'ENOENT' && error.statusCode !== 409) throw error }
  }
  return result
}
const exerciseScoreId = (exam, section, exercise) => `ex-${createHash('sha256').update(JSON.stringify([exam, section, String(exercise), '整组'])).digest('hex').slice(0, 32)}`
export function gradingItems(manifest, section) {
  if (['pe', 'po'].includes(section)) return productionItems(manifest, section)
  const unique = new Map()
  for (const item of rawGradingItems(manifest, section)) {
    const previous = unique.get(item.itemId)
    unique.set(item.itemId, previous ? { ...item, reference: [previous.reference, item.reference].join('\n\n'), auto: false, points: null, referenceOnly: true } : item)
  }
  return [...unique.values()]
}
function rawGradingItems(manifest, section) {
  const data = manifest.sections[section]
  if (manifest.category === 'prep-book') return data.exercises.flatMap((ex) => ex.items.map((item) => ({ ...item,
    points: item.number === '整组' && item.type === 'open' && Number.isSafeInteger(item.points) && item.points > 0 ? item.points : 1,
    auto: prepAutomatic(item), exercise: ex.number })))
  const rows = (ex) => ex.items.map((item) => ({ ...item, auto: (ex.autoEligible ?? data.autoEligible) && item.auto, exercise: ex.number }))
  // Legacy manifests keep their original grading keys. New manifests never
  // discard a parsed official answer when an exercise needs grouped self-grading.
  if (!(data.totalsVerified ?? data.scoreVerified)) {
    const verified = data.exercises.filter((ex) => ex.scoreVerified && ex.autoEligible)
    const known = verified.reduce((sum, ex) => sum + ex.total, 0)
    const accepted = known <= data.total ? verified : []
    const remainder = data.total - (known <= data.total ? known : 0)
    return [
      ...data.exercises.flatMap((ex) => accepted.includes(ex) ? rows(ex) : rows(ex).map((i) => ({ ...i, auto: false, points: null, referenceOnly: true }))),
      ...(remainder > 0 ? [{ itemId: `manual-${createHash('sha256').update(`${manifest.id}:${section}:manual-section`).digest('hex').slice(0, 32)}`, number: accepted.length ? '未核对部分' : '整项', exercise: '整项核对', type: 'open', points: remainder, auto: false, options: [], reference: data.exercises.filter((ex) => !accepted.includes(ex)).map((e) => e.reference).filter(Boolean).join('\n\n') || '请按官方答案页核对尚未计分的部分，再填写自评分。', answer: null }] : []),
    ]
  }
  return data.exercises.flatMap((ex) => {
    const items = rows(ex)
    if (ex.scoreVerified ?? data.scoreVerified) return items
    return [
      ...items.map((i) => ({ ...i, auto: false, points: null, referenceOnly: true })),
      { itemId: exerciseScoreId(manifest.id, section, ex.number), number: '整组', exercise: ex.number, type: 'open', points: ex.total, auto: false, options: [], reference: ex.reference || '请按官方答案页核对本练习。', answer: null },
    ]
  })
}
const category = (manifest) => manifest.category ?? (/-grilles?|-epreuve-individuelle/u.test(manifest.id) ? 'materials' : 'paper')
export const missingAudio = (section) => !(section.audio ?? []).some((audio) => audio.path)
export function canPractice(manifest, code) {
  const section = manifest.sections[code]
  if (!section) return false
  // A listening section without a playable track can be browsed, never practised.
  if (code === 'co' && missingAudio(section)) return false
  if (!['pe', 'po'].includes(code)) return Boolean(section.practice)
  return category(manifest) === 'paper' && manifest.level !== 'C2' && section.pages.length > 0 && section.pagesLocated !== false
}
/** `titles` (paper id → title, from the catalogue) names a rubric borrowed from another paper by its title. */
export function publicExam(manifest, titles = new Map()) {
  return { id: manifest.id, title: manifest.title, level: manifest.level, audience: manifest.audience, category: category(manifest), sourceRef: manifest.sourceRef,
    ...(manifest.category === 'prep-book' ? { activityRange: manifest.activityRange } : {}),
    mock: { ...mockEligibility(manifest), durations: mockDurations(manifest) }, candidatePages: manifest.candidatePages, sections: Object.fromEntries(Object.entries(manifest.sections).map(([key, section]) => [key, {
      code: key, pages: section.pages, pagesLocated: section.pagesLocated ?? section.pages.length > 0, rubricPages: section.rubricPages, practice: canPractice(manifest, key), ...(key === 'co' && missingAudio(section) ? { missingAudio: true } : {}), note: section.note,
      durationMinutes: section.durationMinutes, audio: section.audio, total: section.total, autoCount: section.autoCount, autoPoints: section.autoPoints,
      hasPromptText: Boolean(section.promptText?.trim()), hasRubricText: Boolean(section.rubricText?.trim()), rubricSource: section.rubricSource ?? null,
      rubricSourceTitle: section.rubricSource ? (section.rubricSource === manifest.id ? manifest.title : titles.get(section.rubricSource) ?? null) : null,
      reasons: section.reasons, scoreVerified: section.scoreVerified,
      exercises: section.exercises.map((ex) => ({ number: ex.number, total: ex.total, page: ex.page ?? null })),
      items: gradingItems(manifest, key).map((item) => ({ itemId: item.itemId, number: item.number, exercise: item.exercise, type: item.type,
        points: item.type === 'matching' ? null : item.points, auto: item.auto, options: item.options,
        requiresJustification: item.requiresJustification, referenceOnly: item.referenceOnly })),
    }])) }
}

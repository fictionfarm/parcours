import { join } from 'node:path'
import { normalized } from './parsers.mjs'
import { readJson, safePath, repository } from './storage.mjs'

// Lexical hints only. No model invocation and no automatic learning-path changes.
const hints = {
  'infinitif-apres-verbe': ['infinitif'], 'present-irreguliers': ['present', 'irregulier'],
  'passe-compose-auxiliaire-accord': ['passe compose'], 'imparfait-formation': ['imparfait'],
  'futur-simple': ['futur simple'], 'pronoms-complements': ['pronoms complements', 'pronom complement', 'pronoms personnels', 'complement d objet'],
  'passe-compose-imparfait-recit': ['passe compose', 'imparfait'], 'plus-que-parfait': ['plus que parfait'],
  'conditionnel-present': ['conditionnel present'], 'subjonctif-present': ['subjonctif'], 'passif': ['passif', 'passive'],
  'gerondif-participe-present': ['gerondif', 'participe present'], 'relatifs-dont-ce-qui': ['relatifs', 'dont'],
  'discours-indirect-present': ['discours indirect'], 'conditionnel-passe': ['conditionnel passe'],
  'subjonctif-concession-but': ['concession', 'subjonctif'], 'concordance-discours-indirect-passe': ['discours indirect', 'concordance'],
  'relatifs-composes': ['relatifs composes'], 'futur-anterieur': ['futur anterieur'],
  'mise-en-relief-nominalisation': ['mise en relief', 'nominalisation'], 'passe-simple-reconnaissance': ['passe simple'],
}
const stop = new Set('les des une dans pour avec etre avoir vous nous par sur aux ces est sont exercices chapitre present'.split(' '))
const tokens = (s) => [...new Set(normalized(s).split(' ').filter((w) => w.length > 3 && !stop.has(w)))]
export function candidateMappings(chapters, points, units) {
  return chapters.map((chapter) => {
    const title = normalized(chapter.title), words = tokens(chapter.title)
    const grammarPoints = points.flatMap((point) => {
      const matched = (hints[point.key] ?? [normalized(point.key)]).filter((h) => ` ${title} `.includes(` ${h} `))
      return matched.length ? [{ key: point.key, label: point.label, level: point.level, evidence: { method: 'chapter-title-keywords', matched, chapterTitle: chapter.title }, review: 'pending-claude' }] : []
    })
    const textbookUnits = units.flatMap((unit) => {
      const evidence = unit.evidence.flatMap((e) => {
        const available = new Set(tokens(e.text)), matched = words.filter((w) => available.has(w))
        return matched.length >= Math.min(2, words.length) && matched.length > 0 ? [{ ...e, matched }] : []
      }).slice(0, 5)
      return evidence.length ? [{ book: unit.book, unit: unit.unit, title: unit.title, sourceRef: unit.sourceRef, evidence, review: 'pending-claude' }] : []
    })
    return { chapter: { number: chapter.number, title: chapter.title }, review: 'pending-claude', applied: false, grammarPoints, textbookUnits,
      unresolved: [!grammarPoints.length && 'no-grammar-keyword-match', !textbookUnits.length && 'no-textbook-evidence-match'].filter(Boolean) }
  })
}
export async function buildCandidates(chapters, { pointsFile, textbooks } = {}) {
  const path = pointsFile ?? join(repository, 'content/grammar/points.json'), points = (await readJson(path)).points
  if (!Array.isArray(points) || points.some((p) => !p.key || !p.label)) throw new Error('语法点表无效')
  const units = [], issues = []
  if (textbooks) {
    for (const book of ['latelier-a1', 'latelier-a2', 'latelier-b1', 'latelier-b2']) {
      let manifest
      try { manifest = await readJson(await safePath(textbooks, `${book}/manifest.json`)) }
      catch (e) { if (e.code !== 'ENOENT') throw e; issues.push({ type: 'textbook-manifest-missing', book }); continue }
      for (const unit of manifest.units ?? []) {
        const evidence = [{ text: unit.title, kind: 'unit-title', page: unit.startPage }]
        const sections = unit.sections ?? []
        const targets = sections.filter((s) => /fabrique|m[eé]mo/iu.test(s.title))
        for (const p of manifest.pages ?? []) {
          // With no section metadata, restrict to the unit's first page.
          if (targets.length ? !targets.some((s) => p.page >= s.startPage && p.page <= s.endPage) : p.page !== unit.startPage) continue
          const text = await readJson(await safePath(textbooks, `${book}/text/${p.key}.json`))
          for (const line of text.lines ?? []) evidence.push({ text: line.text, kind: 'textbook-line', page: p.page, lineId: line.id })
        }
        units.push({ book, unit: String(unit.unit), title: unit.title, sourceRef: unit.sourceRef, evidence })
      }
    }
  } else issues.push({ type: 'textbook-library-not-supplied' })
  return { schemaVersion: 1, review: 'pending-claude', applied: false, pointsSource: path, textbookSource: textbooks ?? null,
    method: 'lexical-candidates-only', issues, chapters: candidateMappings(chapters, points, units) }
}

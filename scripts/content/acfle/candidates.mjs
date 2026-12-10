import { tagsFor, buildCandidates } from './metadata.mjs'
import { fileURLToPath } from 'node:url'
import { readCorpus, readJson, privateOutput, writeNewDirectory } from './check-data.mjs'

// Grammar labels only. A sentence merely containing "cause" or "temps" is
// never inspected here; 7a supplies titles, instructions and section headings.
const ADVANCED = [
  ['subjonctif', /subjonctif/u],
  ['indefinis', /\bindefinis\b|(?:adjectifs?|pronoms?|determinants?) indefini/u],
  ['place-adjectif', /adjectifs?.*(?:place|position)|place.*adjectif/u],
  ['accord-participe', /(?:accord|accorder).*participes? passes?|participes? passes?.*(?:accord|accorder)/u],
  ['gerondif', /gerondif/u], ['participe-present', /participe present/u], ['adjectif-verbal', /adjectif verbal/u],
  ['cause', /\b(?:cause|causalite)\b|grace a/u], ['consequence', /consequence/u],
  ['relatifs', /(?:pronoms?|propositions?) relatif/u], ['plus-que-parfait', /plus[ -]que[ -]parfait/u],
  ['discours-indirect', /discours indirect/u], ['relief', /mise en relief/u],
  ['nominalisation', /nominalisation/u], ['passif', /(?:forme|voix) passive|\bpassif\b/u],
  ['condition', /\bcondition\b|hypothese/u], ['conditionnel', /conditionnel/u],
  ['opposition', /opposition/u], ['concession', /concession/u], ['doubles-pronoms', /doubles pronoms|pronoms doubles/u],
  ['reprise', /reprise nominale|reprise.*pronominale/u],
  ['passe', /temps du passe|passe compose|imparfait|plus[ -]que[ -]parfait/u],
  ['futur', /futur/u], ['opinion', /verbes?.*opinion/u], ['interrogation', /interrogation|(?:phrase|forme)s? interrogativ/u],
  ['restriction', /restriction/u], ['superlatif', /superlatif/u],
  ['temps-expression', /expressions? de temps|prepositions? de temps/u],
  ['probabilite', /probabilite/u], ['ajout', /ajout d.informations/u],
  ['doute', /\bdoute\b/u], ['certitude', /certitude/u], ['but', /\bbut\b/u],
]
export function advancedTags(text) {
  const folded = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’ʼ]/gu, "'")
  return [...new Set([...tagsFor(text), ...ADVANCED.filter(([, pattern]) => pattern.test(folded)).map(([tag]) => tag)])]
}
export function extendCandidates(previous, pages, items, grammars) {
  const additionalBooks = { ...previous?.additionalBooks }
  for (const grammar of grammars) {
    if (!['latelier-b1', 'latelier-b2'].includes(grammar.book)) throw new Error('仅扩展 B1/B2 候选')
    additionalBooks[grammar.book] = buildCandidates(pages, items, grammar, advancedTags)
  }
  // Preserve every legacy A1/A2 field, including previously reviewed candidates.
  return { ...structuredClone(previous ?? { schemaVersion: 1, status: 'candidate' }), additionalBooks }
}
export async function candidates({ from, to }) {
  const output = await privateOutput(to, [from]), data = await readCorpus(from)
  const grammars = await Promise.all(['b1', 'b2'].map((level) => readJson(fileURLToPath(new URL(`../../../content/mainline/units-grammar-${level}.json`, import.meta.url)))))
  const candidateData = { ...extendCandidates(data.candidates, data.manifest.pages, data.items, grammars), exercisesSha256: data.manifest.exercisesSha256 }
  await writeNewDirectory(output, { 'unit-candidates.json': candidateData })
  return { output, counts: Object.fromEntries(Object.entries(candidateData.additionalBooks).map(([book, value]) => [book, value.counts])) }
}

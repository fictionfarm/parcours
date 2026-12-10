// Official DELF/DALF writing grids, read by Claude from the grid pages on 2026-10-31. Their PDF text
// keeps the item names but loses each item's maximum (every row reads « 0 0,5 … 5 »), so a model split
// the A1 letter evenly into 2.5-point items. A grid applies only when its marker labels are in the
// rubric text and the paper's exercise points match; otherwise the estimate keeps the general checks.
const CURRENT_FIVE = (max, values) => ['Réalisation de la tâche', 'Cohérence et cohésion', 'Adéquation sociolinguistique', 'Lexique', 'Morphosyntaxe']
  .map((nameFr) => ({ nameFr, max, values }))

export const GRIDS = [
  { id: 'a1-2010', levels: ['A1'], markers: ['capacite a informer'], exercises: [{ points: 10, criteria: null }, { points: 15, criteria: [
    { nameFr: 'Respect de la consigne', max: 2 }, { nameFr: 'Correction sociolinguistique', max: 2 },
    { nameFr: 'Capacité à informer et / ou à décrire', max: 4 }, { nameFr: 'Lexique / orthographe lexicale', max: 3 },
    { nameFr: 'Morphosyntaxe / orthographe grammaticale', max: 3 }, { nameFr: 'Cohérence et cohésion', max: 1 }] }] },
  { id: 'a1-2023', levels: ['A1'], markers: ['realisation de la tache', 'adequation sociolinguistique'],
    exercises: [{ points: 10, criteria: null }, { points: 15, criteria: CURRENT_FIVE(3, [0, 0.5, 2, 3]) }] },
  { id: 'a2-2010', levels: ['A2'], markers: ['capacite a raconter', 'capacite a interagir'], exercises: [
    { points: 13, criteria: [{ nameFr: 'Respect de la consigne', max: 1 }, { nameFr: 'Capacité à raconter et à décrire', max: 4 },
      { nameFr: 'Capacité à donner ses impressions', max: 2 }, { nameFr: 'Lexique / orthographe lexicale', max: 2 },
      { nameFr: 'Morphosyntaxe / orthographe grammaticale', max: 2.5 }, { nameFr: 'Cohérence et cohésion', max: 1.5 }] },
    { points: 12, criteria: [{ nameFr: 'Respect de la consigne', max: 1 }, { nameFr: 'Correction sociolinguistique', max: 1 },
      { nameFr: 'Capacité à interagir', max: 4 }, { nameFr: 'Lexique / orthographe lexicale', max: 2 },
      { nameFr: 'Morphosyntaxe / orthographe grammaticale', max: 2.5 }, { nameFr: 'Cohérence et cohésion', max: 1.5 }] }] },
  { id: 'b1-2010', levels: ['B1'], markers: ['capacite a presenter des faits', 'exprimer sa pensee'], exercises: [{ points: 25, criteria: [
    { nameFr: 'Respect de la consigne', max: 2 }, { nameFr: 'Capacité à présenter des faits', max: 4 },
    { nameFr: 'Capacité à exprimer sa pensée', max: 4 }, { nameFr: 'Cohérence et cohésion', max: 3 },
    { nameFr: 'Étendue du vocabulaire', max: 2 }, { nameFr: 'Maîtrise du vocabulaire', max: 2 },
    { nameFr: 'Maîtrise de l’orthographe lexicale', max: 2 }, { nameFr: 'Degré d’élaboration des phrases', max: 2 },
    { nameFr: 'Choix des temps et des modes', max: 2 }, { nameFr: 'Morphosyntaxe – orthographe grammaticale', max: 2 }] }] },
  { id: 'b2-2010', levels: ['B2'], markers: ['capacite a presenter des faits', 'argumenter une prise de position'], exercises: [{ points: 25, criteria: [
    { nameFr: 'Respect de la consigne', max: 2 }, { nameFr: 'Correction sociolinguistique', max: 2 },
    { nameFr: 'Capacité à présenter des faits', max: 3 }, { nameFr: 'Capacité à argumenter une prise de position', max: 3 },
    { nameFr: 'Cohérence et cohésion', max: 4 }, { nameFr: 'Étendue du vocabulaire', max: 2 },
    { nameFr: 'Maîtrise du vocabulaire', max: 2 }, { nameFr: 'Maîtrise de l’orthographe', max: 1 },
    { nameFr: 'Choix des formes', max: 4 }, { nameFr: 'Degré d’élaboration des phrases', max: 2 }] }] },
  { id: 'b1-b2-2023', levels: ['B1', 'B2'], markers: ['realisation de la tache', 'adequation sociolinguistique'],
    exercises: [{ points: 25, criteria: CURRENT_FIVE(5, [0, 1, 3, 5]) }] },
  { id: 'c1-2010', levels: ['C1'], markers: ['capacite a traiter les textes', 'capacite a argumenter'], exercises: [
    { points: 13, criteria: [{ nameFr: 'Respect du contenu des documents', max: 1.5 }, { nameFr: 'Capacité à traiter les textes', max: 3 },
      { nameFr: 'Cohérence et cohésion', max: 3 }, { nameFr: 'Compétence lexicale / orthographe lexicale', max: 2.5 },
      { nameFr: 'Compétence grammaticale / orthographe grammaticale', max: 3 }] },
    { points: 12, criteria: [{ nameFr: 'Respect de la consigne', max: 1 }, { nameFr: 'Capacité à argumenter', max: 3 },
      { nameFr: 'Cohérence et cohésion', max: 3 }, { nameFr: 'Compétence lexicale / orthographe lexicale', max: 2.5 },
      { nameFr: 'Compétence grammaticale / orthographe grammaticale', max: 2.5 }] }] },
]

/** 10a: A2 temporarily uses the catalogued A1 2023 writing grid. */
export function taskCriteria(level, purpose = 'retell') {
  if (level === 'C1') {
    const exercise = GRIDS.find((g) => g.id === 'c1-2010').exercises[purpose === 'imitate' ? 1 : 0]
    return exercise.criteria.map(({ nameFr, max }) => ({ nameFr, maxPoints: max }))
  }
  const grid = GRIDS.find((g) => g.id === (['A1', 'A2'].includes(level) ? 'a1-2023' : 'b1-b2-2023'))
  return grid.exercises.find((e) => e.criteria)?.criteria.map(({ nameFr, max, values }) => ({ nameFr, maxPoints: max, values: [...values] }))
}

export const taskPurpose = (rung) => rung === 3 ? 'imitate' : rung === 5 ? 'synthesis' : 'retell'
// Used for the local self-assessment menu and the unchanged TASK_SYSTEM's values field.
// C1's official criteria remain without values; estimateErrors enforces the existing half-point rule.
export const taskScoreValues = (criterion) => criterion.values ?? Array.from({ length: criterion.maxPoints * 2 + 1 }, (_, i) => i / 2)

export const normalize = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/gu, ' ').replace(/\s+/gu, ' ')

/** Official criteria per itemId for a writing section, or null when no known grid applies. */
export function officialCriteria({ level, examId = '', rubricText = '', items = [] }) {
  // Children's (prim) grids weigh items differently and are not catalogued yet.
  if (/-prim$/u.test(examId)) return null
  const text = normalize(rubricText)
  const grid = GRIDS.find((g) => g.levels.includes(level) && g.markers.every((m) => text.includes(m))
    && g.exercises.length === items.length && g.exercises.every((e, i) => e.points === items[i].points))
  if (!grid) return null
  const result = {}
  grid.exercises.forEach((exercise, i) => { if (exercise.criteria) result[items[i].itemId] = exercise.criteria })
  return Object.keys(result).length ? { grid: grid.id, criteria: result } : null
}

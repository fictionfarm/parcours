import { describe, expect, it } from 'vitest'
import { prepareExerciseBlindReview, validateExerciseBlindReview } from './exerciseBlindReview.mjs'

const unit = { level: 'B1', kind: 'grammar', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], learnerContext: { scope: 'unit' } }
const mc = { id: 'choice', type: 'multiple-choice', prompt: 'Décrivez la lecture comme déjà en cours : quand Marc est entré, Léa ___ son livre.',
  options: ['lisait', 'a lu', 'lit', 'lira'], answer: 'lisait', acceptableAnswers: [], explanation: '教师私有解析标记', conceptKey: '教师私有知识标签', difficulty: 4 }
const fill = { id: 'fill', type: 'fill-blank', prompt: 'Complétez au passé composé avec arriver, sans préciser le genre : « Je ___ à Paris. »',
  options: [], answer: 'suis arrivé', acceptableAnswers: ['suis arrivée'], explanation: '教师私有解析标记', conceptKey: '教师私有知识标签', difficulty: 3 }
const prepare = (questions = [mc]) => prepareExerciseBlindReview(questions, unit)
const choiceResponse = (prepared, supported = ['lisait']) => ({ schemaVersion: 1, results: prepared.modelInput.tasks.map((task) => ({
  id: task.id, revision: task.revision, answerability: supported.length ? 'answerable' : 'impossible', coverage: 'complete', solutions: [],
  choices: task.options.map((option) => ({ optionId: option.id, grammar: 'yes', visibleTask: supported.includes(option.value) ? 'yes' : 'no', targetTenses: ['imp'], reason: '测试固定协议分支。' })),
})) })
const freeResponse = (prepared, answers = ['suis arrivé', 'suis arrivée']) => ({ schemaVersion: 1, results: prepared.modelInput.tasks.map((task) => ({
  id: task.id, revision: task.revision, answerability: 'answerable', coverage: 'complete', choices: [],
  solutions: answers.map((answer) => ({ answer, targetTenses: ['pc'], reason: '测试固定协议分支。' })),
})) })

describe('independent exercise solver projection', () => {
  it('never sends the key, reference variants, explanation, concept label, expected band or internal question ID', () => {
    const prepared = prepare([mc, fill]), input = JSON.stringify(prepared.modelInput)
    expect(input).not.toMatch(/教师私有|difficulty|requiredDifficulty|conceptKey|acceptableAnswers|explanation|"slot"/u)
    expect(input).not.toContain('suis arrivé')
    expect(prepared.modelInput.tasks[0].id).not.toBe(mc.id)
    expect(prepared.modelInput.tasks[1]).toMatchObject({ type: 'fill-blank', options: [] })
    expect(prepared.modelInput.tasks[0].options.map((option) => option.value).sort()).toEqual([...mc.options].sort())
    expect(() => { prepared.modelInput.tasks[0].prompt = 'Changed' }).toThrow()
  })
  it('keeps option order and opaque IDs independent of a changed answer key, while binding the revision to it', () => {
    const before = prepare(), after = prepare([{ ...mc, answer: 'a lu' }])
    expect(before.modelInput.tasks[0].options).toEqual(after.modelInput.tasks[0].options)
    expect(before.modelInput.tasks[0].id).toBe(after.modelInput.tasks[0].id)
    expect(before.modelInput.tasks[0].revision).not.toBe(after.modelInput.tasks[0].revision)
    expect(validateExerciseBlindReview(after, choiceResponse(before)).protocolErrors).toMatchObject([{ code: 'REVISION_MISMATCH' }])
  })
  it('retains malformed original French in every option surface without silently repairing it', () => {
    const prepared = prepare([{ ...mc, prompt: 'Au passé : « Ils ___ déménager. »', options: ['ont décidé', 'décidaient', 'décident', 'décideront'], answer: 'ont décidé' }])
    expect(prepared.modelInput.tasks[0].options.every((option) => option.sentence.includes(`${option.value} déménager`))).toBe(true)
    expect(prepared.modelInput.tasks[0].options.some((option) => option.sentence.includes(' de déménager'))).toBe(false)
  })
  it('does not let a serialized or forged projection claim trusted host answer bindings', () => {
    const prepared = prepare()
    expect(() => validateExerciseBlindReview(structuredClone(prepared), choiceResponse(prepared))).toThrow(/当前宿主/)
  })
  it('does not extend the B1 PC/IMP protocol to other courses', () => {
    const prepared = prepareExerciseBlindReview([mc], { ...unit, level: 'A2' })
    expect(prepared.applicable).toBe(false)
    expect(prepared.modelInput.tasks).toEqual([])
    expect(validateExerciseBlindReview(prepared, {}).agreements).toEqual([])
  })
})

describe('independent solution versus host key', () => {
  it('records answer agreement without asserting final teaching approval or changing the original question', () => {
    const original = structuredClone(mc), prepared = prepare([original])
    const result = validateExerciseBlindReview(prepared, choiceResponse(prepared))
    expect(result.agreements).toMatchObject([{ questionId: 'choice' }])
    expect(result.repairs).toEqual([]); expect(result.protocolErrors).toEqual([])
    expect(result).not.toHaveProperty('ok'); expect(result).not.toHaveProperty('approved')
    expect(original).toEqual(mc)
  })
  it.each([
    [[], 'NO_SUPPORTED_OPTION'], [['lisait', 'a lu'], 'MULTIPLE_VALID_ANSWERS'], [['a lu'], 'REFERENCE_ANSWER_INVALID'],
  ])('routes independent choices %j to content repair %s', (supported, code) => {
    const prepared = prepare(), result = validateExerciseBlindReview(prepared, choiceResponse(prepared, supported))
    expect(result.agreements).toEqual([])
    expect(result.repairs).toMatchObject([{ id: 'choice', requiredDifficulty: 4, code }])
    expect(result.protocolErrors).toEqual([])
  })
  it('requires full-sentence grammar even if a choice matches the task and key', () => {
    const prepared = prepare(), response = choiceResponse(prepared)
    response.results[0].choices.forEach((choice) => { choice.grammar = 'no' })
    expect(validateExerciseBlindReview(prepared, response).repairs).toMatchObject([{ code: 'NO_SUPPORTED_OPTION' }])
  })
  it('compares reported target tenses to the host scope, without accepting a grammatical PQP as PC', () => {
    const prepared = prepare(), response = choiceResponse(prepared)
    response.results[0].choices.forEach((choice) => { choice.targetTenses = ['pqp'] })
    expect(validateExerciseBlindReview(prepared, response).repairs).toMatchObject([{ code: 'NO_SUPPORTED_OPTION' }])
  })
  it('agrees on covered gender variants without leaking them into the independent prompt', () => {
    const prepared = prepare([fill])
    expect(validateExerciseBlindReview(prepared, freeResponse(prepared)).agreements).toMatchObject([{ questionId: 'fill' }])
    expect(JSON.stringify(prepared.modelInput)).not.toContain('suis arrivée')
  })
  it.each([
    ['suis arrivée'], ['suis arrivé', 'suis arrivée', 'suis bien arrivé'], ['suis arrive'],
  ])('holds nonidentical free solutions %j for comparison rather than marking the reference or learner wrong', (...values) => {
    const answers = values.flat()
    const prepared = prepare([fill]), result = validateExerciseBlindReview(prepared, freeResponse(prepared, answers))
    expect(result.agreements).toEqual([]); expect(result.repairs).toEqual([])
    expect(result.comparisons).toMatchObject([{ code: 'FREE_ANSWER_COMPARISON_REQUIRED', independentAnswers: answers }])
  })
  it('holds a discovered missing gender variant for comparison', () => {
    const prepared = prepare([{ ...fill, acceptableAnswers: [] }])
    expect(validateExerciseBlindReview(prepared, freeResponse(prepared)).comparisons).toMatchObject([{ independentAnswers: ['suis arrivé', 'suis arrivée'], referenceAnswers: ['suis arrivé'] }])
  })
  it('permits only clear typography normalization, preserving accents and word order', () => {
    const prepared = prepare([fill])
    expect(validateExerciseBlindReview(prepared, freeResponse(prepared, ['SUIS ARRIVÉ.', 'suis  arrivée'])).agreements).toHaveLength(1)
    expect(validateExerciseBlindReview(prepared, freeResponse(prepared, ['suis arrive', 'suis arrivée'])).comparisons).toHaveLength(1)
  })
  it.each(['grammar', 'visibleTask', 'coverage', 'answerability'])('holds %s uncertainty rather than requesting changes to the candidate', (field) => {
    const prepared = prepare(), response = choiceResponse(prepared)
    if (['grammar', 'visibleTask'].includes(field)) response.results[0].choices[0][field] = 'uncertain'
    else response.results[0][field] = 'uncertain'
    const result = validateExerciseBlindReview(prepared, response)
    expect(result.uncertain).toHaveLength(1); expect(result.repairs).toEqual([]); expect(result.agreements).toEqual([])
  })
  it.each(['missing-option', 'duplicate-option', 'unknown-option', 'unknown-task', 'duplicate-task', 'missing-task', 'changed-revision', 'added-key', 'no-solution'])('rejects malformed %s evidence', (fault) => {
    const prepared = prepare(), response = choiceResponse(prepared), solved = response.results[0]
    if (fault === 'missing-option') solved.choices.pop()
    if (fault === 'duplicate-option') solved.choices[1].optionId = solved.choices[0].optionId
    if (fault === 'unknown-option') solved.choices[0].optionId = 'unknown'
    if (fault === 'unknown-task') solved.id = 'unknown'
    if (fault === 'duplicate-task') response.results.push(structuredClone(solved))
    if (fault === 'missing-task') response.results = []
    if (fault === 'changed-revision') solved.revision = 'old'
    if (fault === 'added-key') solved.answer = 'lisait'
    if (fault === 'no-solution') { solved.answerability = 'impossible' }
    const result = validateExerciseBlindReview(prepared, response)
    expect(result.protocolErrors).toHaveLength(1); expect(result.repairs).toEqual([]); expect(result.agreements).toEqual([])
  })
})

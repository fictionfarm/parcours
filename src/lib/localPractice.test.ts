import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { OFFLINE_GRAMMAR_QUESTIONS } from '@/data/offlineGrammarQuestions'
import { STUDY_UNITS } from '@/legacy/studyCatalog'
import { ParcoursDatabase } from '@/db/db'
import {
  buildPracticeLearnerContext,
  isCorrectExerciseAnswer,
  practiceEvidenceDomainForUnit,
  practiceTaskCategoryForUnit,
  practiceTaskIdForUnit,
} from '@/lib/adaptivePractice'
import type { PracticeLearnerContext } from '@/lib/adaptivePractice'
import { CURATED_QUESTIONS, generateLocalExercise, localPracticeCapacity, localPracticeCoverage, localQuestionBankIssues, replaceRejectedAIQuestions, selectLocalPracticeQuestions } from '@/lib/localPractice'
import { recordExerciseOutcome } from '@/lib/learningEvidence'
import type { Level, StudyUnit } from '@/types/domain'

const databases: ParcoursDatabase[] = []
const makeDb = () => {
  const database = new ParcoursDatabase(`local-practice-${crypto.randomUUID()}`)
  databases.push(database)
  return database
}

const unit = (kind: StudyUnit['kind'] = 'grammar', level: Level = 'A1'): StudyUnit => ({
  id: `${kind}-${level}`,
  kind,
  title: `${level} 测试单元`,
  level,
  description: '离线集成测试',
  objectives: ['建立本地能力基线'],
  concepts: ['基础能力'],
  sourceResourceIds: [],
  weekIds: [3],
})

afterEach(async () => {
  await Promise.all(databases.splice(0).map((database) => database.delete()))
})

describe('deterministic offline practice', () => {
  it('passes structural checks for every built-in item without claiming semantic uniqueness', () => {
    expect(localQuestionBankIssues()).toEqual([])
    expect(CURATED_QUESTIONS).toHaveLength(32)
    expect(OFFLINE_GRAMMAR_QUESTIONS).toHaveLength(229)
    for (const question of [...CURATED_QUESTIONS, ...OFFLINE_GRAMMAR_QUESTIONS]) {
      for (const answer of [question.answer, ...(question.acceptableAnswers ?? [])]) {
        expect(isCorrectExerciseAnswer(question, answer), `${question.id}: ${answer}`).toBe(true)
      }
      expect(isCorrectExerciseAnswer(question, ''), question.id).toBe(false)
      for (const option of question.options.filter((value) => value !== question.answer)) {
        expect(isCorrectExerciseAnswer(question, option), `${question.id}: ${option}`).toBe(false)
      }
    }
  })

  it.each([['A1', 39], ['A2', 49], ['B1', 96], ['B2', 77]] as const)('reports %s capacity without borrowing lower-level questions', (level, count) => {
    const targetUnit = STUDY_UNITS.find((item) => item.kind === 'grammar' && item.level === level)!
    expect(localPracticeCapacity(targetUnit, 'level').maxQuestionCount).toBe(count)
    expect(localPracticeCapacity(targetUnit, 'unit').maxQuestionCount).toBeLessThan(count)
    const bank = [...CURATED_QUESTIONS, ...OFFLINE_GRAMMAR_QUESTIONS]
    for (const requested of [25, 50, 75]) {
      const context = { scope: 'level' as const, targetQuestionCount: requested, recentFingerprints: [], contextHash: `level-${level}-${requested}` }
      const questions = selectLocalPracticeQuestions(targetUnit, context)
      expect(questions).toHaveLength(Math.min(count, requested))
      expect(new Set(questions.map((question) => question.fingerprint)).size).toBe(questions.length)
      expect(questions.every((question) => bank.find((candidate) => candidate.id === question.id)?.level === level)).toBe(true)
    }
  })

  it.each<Level>(['diagnostic', 'A1', 'A2', 'B1', 'B2'])('builds a focused six-question standard session for %s without a network call', (level) => {
    const targetQuestionCount = level === 'diagnostic' ? 8 : 6
    const context = {
      durationMinutes: 15,
      targetQuestionCount,
      skillStates: [],
      recentFingerprints: [],
      recentPrompts: [],
      pendingErrors: [],
      generationReason: '建立第一组能力基线',
      contextHash: `ctx-${level}`,
    }
    const generated = generateLocalExercise(unit('grammar', level), context)

    expect(generated.questions).toHaveLength(targetQuestionCount)
    expect(new Set(generated.questions.map((question) => question.fingerprint)).size).toBe(targetQuestionCount)
    expect(generated.questions.every((question) => question.qualityStatus === 'validated')).toBe(true)
    expect(generated.questions.every((question) => /\p{Script=Han}/u.test(question.explanation))).toBe(true)
    expect(generated.questions.every((question) => typeof question.difficulty === 'number')).toBe(true)
    expect(generated.generationReason).not.toMatch(/[。；]；/u)
    expect(generated.generationReason).toMatch(/。$/u)
    expect(generated.generationReason).not.toContain('不能完成周任务')
  })

  it.each([12, 18])('supports the larger %i-question local fallback without duplicate fingerprints', (targetQuestionCount) => {
    const generated = generateLocalExercise(unit('grammar', 'B1'), {
      durationMinutes: targetQuestionCount === 12 ? 30 : 45,
      targetQuestionCount,
      skillStates: [],
      recentFingerprints: [],
      recentPrompts: [],
      pendingErrors: [],
      generationReason: '建立强化练习',
      contextHash: `ctx-${targetQuestionCount}`,
    })

    expect(generated.questions).toHaveLength(targetQuestionCount)
    expect(new Set(generated.questions.map((question) => question.fingerprint)).size).toBe(targetQuestionCount)
    expect(new Set(generated.questions.map((question) => question.type)).size).toBeGreaterThanOrEqual(2)
  })

  it('replaces only rejected AI slots with same-type, in-band local questions', () => {
    const context = {
      scope: 'level' as const,
      durationMinutes: 25,
      targetQuestionCount: 3,
      skillStates: [],
      recentFingerprints: [],
      recentPrompts: [],
      pendingErrors: [],
      learnerLevel: 'A1' as const,
      generationReason: '测试定向替换',
      contextHash: 'hybrid-repair',
    }
    const questions = [
      { id: 'ai-1', type: 'multiple-choice' as const, prompt: 'Lina ___ étudiante.', options: ['est', 'suis', 'es', 'sommes'], answer: 'est', acceptableAnswers: [], explanation: '主语 Lina 使用 est。', conceptKey: 'etre', fingerprint: 'ai-1', difficulty: 1 as const, qualityStatus: 'validated' as const, qualityIssues: [] },
      { id: 'ai-2', type: 'fill-blank' as const, prompt: 'Nous ___ à Nantes.（habiter）', options: [], answer: 'habitons', acceptableAnswers: [], explanation: 'nous 的词尾是 -ons。', conceptKey: 'present', fingerprint: 'ai-2', difficulty: 2 as const, qualityStatus: 'validated' as const, qualityIssues: [] },
      { id: 'ai-3', type: 'rewrite' as const, prompt: '改为否定句：Paul parle vite.', options: [], answer: 'Paul ne parle pas vite.', acceptableAnswers: [], explanation: 'ne…pas 包围 parle。', conceptKey: 'negation', fingerprint: 'ai-3', difficulty: 1 as const, qualityStatus: 'rejected' as const, qualityIssues: ['难度覆盖不足'], replacementType: 'rewrite' as const, replacementDifficulty: 2 as const },
    ]

    const result = replaceRejectedAIQuestions(unit('grammar', 'A1'), context, questions)

    expect(result.replacedCount).toBe(1)
    expect(result.questions[0]).toEqual(questions[0])
    expect(result.questions[1]).toEqual(questions[1])
    expect(result.questions[2]).toMatchObject({ type: 'rewrite', qualityStatus: 'validated' })
    expect(result.questions[2].id).toMatch(/^local-replacement-3-/)
    expect(result.questions[2].difficulty).toBe(2)
    expect(result.questions[2].qualityIssues).toContain('AI 冲突题已由本地题库定向替换')
  })

  it('avoids the immediately preceding set before rotating used fingerprints', () => {
    const firstContext = { targetQuestionCount: 8, recentFingerprints: [], contextHash: 'first' }
    const first = selectLocalPracticeQuestions(unit(), firstContext)
    const firstFingerprints = first.map((question) => question.fingerprint ?? '')
    const second = selectLocalPracticeQuestions(unit(), {
      targetQuestionCount: 8,
      recentFingerprints: firstFingerprints,
      contextHash: 'second',
    })

    expect(second.map((question) => question.fingerprint)).not.toEqual(firstFingerprints)
    expect(second.every((question) => !firstFingerprints.includes(question.fingerprint ?? ''))).toBe(true)
  })

  it('rotates repeat diagnostic questions without changing the calibrated difficulty scale', () => {
    const diagnostic = STUDY_UNITS.find((candidate) => candidate.id === 'grammar-week-1')!
    const first = selectLocalPracticeQuestions(diagnostic, {
      targetQuestionCount: 8,
      recentFingerprints: [],
      contextHash: 'diagnostic-first',
    })
    const second = selectLocalPracticeQuestions(diagnostic, {
      targetQuestionCount: 8,
      recentFingerprints: first.map((question) => question.fingerprint ?? ''),
      contextHash: 'diagnostic-repeat',
      learnerLevel: 'B1',
    })

    expect(first.map((question) => question.difficulty)).toEqual([1, 1, 2, 2, 3, 3, 4, 5])
    expect(second.map((question) => question.difficulty)).toEqual([1, 1, 2, 2, 3, 3, 4, 5])
  })

  it('grades normalized answers locally, including accepted variants', () => {
    const question = {
      answer: 'Est-ce que tu habites à Lyon ?',
      acceptableAnswers: ['Est-ce que tu habites à Lyon'],
    }
    expect(isCorrectExerciseAnswer(question, '  EST-CE QUE TU HABITES À LYON ')).toBe(true)
    expect(isCorrectExerciseAnswer(question, 'Tu habites à Paris')).toBe(false)
  })

  it('prioritizes unit concepts and blocks task completion when the bank does not cover them deeply enough', () => {
    const context = { targetQuestionCount: 8, recentFingerprints: [], contextHash: 'coverage' }
    const coveredUnit = { ...unit(), concepts: ['现在时诊断', '基础疑问与否定诊断'] }
    const covered = selectLocalPracticeQuestions(coveredUnit, context)
    expect(covered.slice(0, 4).map((question) => question.conceptKey)).toEqual(expect.arrayContaining([
      expect.stringMatching(/present|question|negation/),
    ]))
    expect(localPracticeCoverage(coveredUnit, covered).completionEligible).toBe(true)

    const uncoveredUnit = { ...unit(), concepts: ['D1/D3/D7/D14/D30/D60 复习规则', '错误分类'] }
    const uncovered = selectLocalPracticeQuestions(uncoveredUnit, context)
    expect(localPracticeCoverage(uncoveredUnit, uncovered)).toMatchObject({
      completionEligible: false,
      matchedConcepts: [],
      relevantQuestionCount: 0,
    })
  })

  it('can complete every scheduled grammar unit with concept-aligned offline questions', () => {
    const failures = STUDY_UNITS
      .filter((targetUnit) => targetUnit.kind === 'grammar')
      .map((targetUnit) => {
        const questions = selectLocalPracticeQuestions(targetUnit, {
          targetQuestionCount: targetUnit.level === 'diagnostic' ? 8 : 6,
          recentFingerprints: [],
          contextHash: `coverage-${targetUnit.id}`,
        })
        return { unitId: targetUnit.id, coverage: localPracticeCoverage(targetUnit, questions) }
      })
      .filter(({ coverage }) => !coverage.completionEligible)
      .map(({ unitId, coverage }) => `${unitId}: ${coverage.reason}`)

    expect(failures).toEqual([])
  })

  it('keeps the week-three standard session at A1 and eligible for its own task', () => {
    const targetUnit = STUDY_UNITS.find((candidate) => candidate.id === 'grammar-week-3')!
    const questions = selectLocalPracticeQuestions(targetUnit, {
      targetQuestionCount: 6,
      recentFingerprints: [],
      contextHash: 'week-three-standard',
      learnerLevel: 'A1',
    })

    expect(questions).toHaveLength(6)
    expect(questions.every((question) => (question.difficulty ?? 5) <= 2)).toBe(true)
    expect(localPracticeCoverage(targetUnit, questions).completionEligible).toBe(true)
  })

  it.each([
    [3, ['a1-etre-je', 'a1-article-film', 'a1-avoir-nous'], ['w10-a1-integration', 'a1-negation']],
    [11, ['a2-passe-compose', 'a2-partitive', 'a2-recent-past'], ['a2-future', 'a2-pronoun-y']],
    [21, [], ['b1-plus-que-parfait', 'b1-subjonctif']],
    [37, ['b2-concession', 'b2-evidence-limits'], ['w64-evidence', 'b2-future-perfect']],
  ] as const)('excludes future same-level content from the entire course %i pool', (course, allowedCuratedIds, forbiddenIds) => {
    const targetUnit = STUDY_UNITS.find((candidate) => candidate.id === `grammar-week-${course}`)!
    // Exhaust the pool: checking only the first six would miss an eligible future item.
    const questions = selectLocalPracticeQuestions(targetUnit, {
      scope: 'unit', targetQuestionCount: 1_000, recentFingerprints: [], contextHash: `start-${course}`,
    })
    expect(questions.length).toBeGreaterThanOrEqual(6)
    for (const id of forbiddenIds) expect(questions.some((question) => question.id === id)).toBe(false)
    const sameLevelCurated = questions.filter((question) => CURATED_QUESTIONS.some((item) => item.id === question.id && item.level === targetUnit.level))
    expect(sameLevelCurated.map((question) => question.id).sort()).toEqual([...allowedCuratedIds].sort())
    for (const question of questions) {
      const bound = OFFLINE_GRAMMAR_QUESTIONS.find((item) => item.id === question.id && item.level === targetUnit.level)
      if (bound) expect(bound.unitIds.some((id) => Number(id.replace('grammar-week-', '')) <= course), bound.id).toBe(true)
    }
    const comprehensive = selectLocalPracticeQuestions(targetUnit, {
      scope: 'level', targetQuestionCount: 1_000, recentFingerprints: [], contextHash: `all-${course}`,
    })
    expect(comprehensive.map((question) => question.id)).toEqual(expect.arrayContaining([...forbiddenIds]))
  })

  it('rotates follow-up questions within the available pool without borrowing future lessons', () => {
    const failures = STUDY_UNITS
      .filter((targetUnit) => targetUnit.kind === 'grammar')
      .map((targetUnit) => {
        const first = selectLocalPracticeQuestions(targetUnit, {
          targetQuestionCount: 8,
          recentFingerprints: [],
          contextHash: `rotation-first-${targetUnit.id}`,
        })
        const firstFingerprints = first.map((question) => question.fingerprint ?? '')
        const second = selectLocalPracticeQuestions(targetUnit, {
          targetQuestionCount: 8,
          recentFingerprints: firstFingerprints,
          contextHash: `rotation-second-${targetUnit.id}`,
        })
        const repeated = second.filter((question) => firstFingerprints.includes(question.fingerprint ?? '')).length
        const capacity = localPracticeCapacity(targetUnit).uniqueQuestionCount
        const unavoidableRepeats = Math.max(0, first.length + second.length - capacity)
        return { unitId: targetUnit.id, repeated, allowedRepeats: Math.max(4, unavoidableRepeats) }
      })
      .filter(({ repeated, allowedRepeats }) => repeated > allowedRepeats)

    expect(failures).toEqual([])
  })

  it('places due error retests inside the local set instead of only mentioning them in the reason', () => {
    const targetUnit = STUDY_UNITS.find((candidate) => candidate.id === 'grammar-week-33')!
    const questions = selectLocalPracticeQuestions(targetUnit, {
      targetQuestionCount: 8,
      recentFingerprints: [],
      contextHash: 'due-error-route',
      learnerLevel: 'B1',
      pendingErrors: [{
        id: 'error-due',
        category: 'mood',
        componentKey: '虚拟式触发语义',
        original: 'Je doute qu’il a raison.',
        correction: 'Je doute qu’il ait raison.',
        rule: 'douter que 触发虚拟式。',
        nextRetestDate: '2026-07-25',
        retestEligible: true,
        retestQuestion: { id: 'retest-error-due', type: 'rewrite', prompt: '将括号中的动词改为适当语式：Je doute qu’il (avoir) raison.',
          options: [], answer: 'Je doute qu’il ait raison.', acceptableAnswers: [], explanation: '怀疑触发虚拟式。',
          retestErrorId: 'error-due', retestPolicy: 'semantic', retestContextBinding: 'source-binding', retestRoundKey: 'round-key' },
      }],
    })

    expect(questions[0]).toMatchObject({
      retestErrorId: 'error-due',
      type: 'rewrite',
      answer: 'Je doute qu’il ait raison.',
      qualityStatus: 'validated',
    })
    expect(questions.filter((question) => question.retestErrorId)).toHaveLength(1)
  })

  it('turns a selected not-due error into a new exercise without closing the original debt', () => {
    const targetUnit = STUDY_UNITS.find((candidate) => candidate.id === 'grammar-week-33')!
    const questions = selectLocalPracticeQuestions(targetUnit, {
      targetQuestionCount: 8,
      recentFingerprints: [],
      contextHash: 'not-due-error-route',
      learnerLevel: 'B1',
      pendingErrors: [{
        id: 'error-future',
        category: 'mood',
        componentKey: '虚拟式触发语义',
        original: 'Je doute qu’il a raison.',
        correction: 'Je doute qu’il ait raison.',
        rule: 'douter que 触发虚拟式。',
        nextRetestDate: '2099-01-01',
        retestEligible: false,
      }],
    })

    expect(questions.some((question) => question.prompt.includes('Je doute qu’il a raison.'))).toBe(false)
    expect(questions.some((question) => question.answer === 'Je doute qu’il ait raison.')).toBe(false)
    expect(questions.some((question) => question.conceptKey === 'subjonctif' || question.conceptKey === 'mood-choice')).toBe(true)
    expect(questions.every((question) => question.retestErrorId === undefined)).toBe(true)
  })

  it('uses a selected error category for the targeted group before unrelated unit questions', () => {
    const targetUnit = STUDY_UNITS.find((candidate) => candidate.id === 'grammar-week-11')!
    const targetedContext: PracticeLearnerContext = {
      durationMinutes: 15,
      targetQuestionCount: 6,
      skillStates: [],
      recentFingerprints: [],
      recentPrompts: [],
      contextHash: 'targeted-preposition-from-diagnostic',
      learnerLevel: 'A2',
      targetedErrorCount: 1,
      generationReason: '根据你选中的 1 条错题生成同类新练习',
      pendingErrors: [{
        id: 'error-preposition',
        category: 'preposition',
        componentKey: 'unmapped-place-relation',
        rule: '阴性国家前使用介词 en。',
        nextRetestDate: '2099-01-01',
        retestEligible: false,
      }],
    }
    const generated = generateLocalExercise(targetUnit, targetedContext)
    const questions = generated.questions

    expect(questions).toHaveLength(6)
    expect(questions[0].conceptKey).toMatch(/介词|preposition/u)
    expect(questions[0].prompt).not.toBe('Il ___ parle pas allemand.')
    expect(
      questions.filter((question) => /介词|preposition/u.test(question.conceptKey ?? '')).length,
    ).toBeGreaterThanOrEqual(4)
    expect(questions.every((question) => question.retestErrorId === undefined)).toBe(true)
    expect(generated.instructions).toContain('优先选相关结构，题库不足时包含基础题')
    expect(generated.generationReason).toContain('不关联或完成课程任务')
    expect(generated.generationReason).not.toContain('本周概念覆盖')
  })

  // These independent responses are checked against the shipped bank, not a test-built answer list.
  it.each([
    ['b1-concession', 'Il continue bien qu’il soit fatigué.', 'Il continue bien qu’il est fatigué.'],
    ['b2-past-condition', 'Si j’avais su, je serais venue.', 'Si j’aurais su, je serais venue.'],
    ['b2-past-condition', 'Je serais venu si j’avais su.', 'Je serai venu si j’avais su.'],
    ['b2-past-condition', 'Je serais venue si j’avais su.', 'Je serais venue si j’aurais su.'],
    ['w10-a1-integration', 'Hier, nous sommes allées au marché.', 'Hier, nous avons allées au marché.'],
    ['w30-purpose-inf', 'Je révise afin de réussir.', 'Je révise pour réussis.'],
    ['w30-purpose-inf', 'Afin de réussir, je révise.', 'Afin de réussisse, je révise.'],
    ['w30-purpose-inf', 'Pour réussir, je révise.', 'Pour je réussis, je révise.'],
    ['w30-purpose-extra', 'Afin de voyager, elle économise.', 'Afin de voyage, elle économise.'],
    ['w35-gerund', 'Elle écoute un podcast en cuisinant.', 'Elle écoute un podcast en cuisine.'],
    ['w35-gerund', 'En écoutant un podcast, elle cuisine.', 'En écouter un podcast, elle cuisine.'],
    ['w35-gerund', 'En cuisinant, elle écoute un podcast.', 'En cuisinante, elle écoute un podcast.'],
    ['w35-gerund', 'Elle cuisine tout en écoutant un podcast.', 'Elle cuisine tout en écouter un podcast.'],
    ['w61-formal', 'Je vous serais reconnaissante de bien vouloir me répondre rapidement.', 'Je vous serai reconnaissante de bien vouloir me répondre rapidement.'],
  ])('grades the real %s item with a valid variant and a grammatical error', (id, valid, invalid) => {
    const question = [...CURATED_QUESTIONS, ...OFFLINE_GRAMMAR_QUESTIONS].find((item) => item.id === id)!
    expect(question, id).toBeDefined()
    expect(isCorrectExerciseAnswer(question, valid), `${id}: ${valid}`).toBe(true)
    expect(isCorrectExerciseAnswer(question, invalid), `${id}: ${invalid}`).toBe(false)
  })

  it.each([
    ['a1-aller-ils', '直陈式现在时', 'vont', 'iront'],
    ['a2-passe-compose', '复合过去时', 'est allée', 'allait'],
    ['a2-imparfait', '未完成过去时', 'jouais', 'ai joué'],
    ['a2-future', '简单将来时', 'partirons', 'partons'],
    ['b1-gerondif', '副动词', 'en écoutant', 'écoutant'],
    ['b1-plus-que-parfait', '愈过去时', 'avait fini', 'a fini'],
    ['b2-future-perfect', '先将来时', 'aurons lu', 'lirons'],
    ['b2-subjunctive-indicative', '用虚拟式', 'puisse', 'peut'],
    ['w37-result-depth', '因果结果', 'par conséquent', 'néanmoins'],
    ['w06-aller', '直陈式现在时', 'allons', 'irons'],
    ['w11-etre-aux', '复合过去时', 'est', 'sera'],
    ['w14-future', '简单将来时', 'finirai', 'finis'],
    ['w22-pqp', 'déjà 放在助动词和过去分词之间', 'était déjà partie', 'était partie'],
    ['w33-mood-contrast', '直陈式现在时', 'est', 'sera'],
    ['w34-cond-past', '条件式过去时', 'aurions fini', 'finirions'],
    ['w34-real-condition', '简单将来时', 'pourrez', 'pourriez'],
    ['w41-formal-request', 'Pourriez-vous', 'Pourriez-vous me transmettre le dossier ?', 'Veuillez me transmettre le dossier.'],
    ['w45-past-system', '被动态愈过去时', 'avait été prise', 'a été prise'],
    ['w51-time-clause', '先将来时', 'aurons reçu', 'recevrons'],
    ['w51-time-extra', '先将来时', 'aura vérifié', 'vérifiera'],
    ['w55-present-participle', '现在分词', 'possédant', 'qui possèdent'],
    ['w55-compound-participle', '复合分词', 'Ayant lu', 'Après avoir lu'],
    ['w57-future-perfect', '先将来时', 'aurons terminé', 'terminerons'],
    ['w57-future-extra', '先将来时', 'auront installé', 'installeront'],
    ['w59-rhythm', 'néanmoins 放在 coûteuse 前', 'Utile, la mesure reste néanmoins coûteuse.', 'La mesure est utile, mais elle reste coûteuse.'],
    ['w62-nominal-style', 'prendre la décision de', 'Le comité a pris la décision de reporter le vote.', 'Le report du vote a été décidé par le comité.'],
    ['w64-style', '保留 vraiment 和 clair', 'Cela n’est pas vraiment clair.', 'Cela manque de clarté.'],
    ['w64-style-extra', 'Nous avons constaté que', 'Nous avons constaté que cela ne fonctionne pas.', 'Il a été constaté que cela ne fonctionne pas.'],
  ])('makes the target explicit before restricting otherwise grammatical responses for %s', (id, requirement, target, differentConstruction) => {
    const question = [...CURATED_QUESTIONS, ...OFFLINE_GRAMMAR_QUESTIONS].find((item) => item.id === id)!
    expect(question.prompt).toContain(requirement)
    expect(isCorrectExerciseAnswer(question, target)).toBe(true)
    // The alternative can be grammatical French; it does not follow this exercise's explicit target.
    expect(isCorrectExerciseAnswer(question, differentConstruction)).toBe(false)
  })

  it('keeps W64 coverage tied to French integration rather than application bookkeeping', () => {
    const targetUnit = STUDY_UNITS.find((item) => item.id === 'grammar-week-64')!
    const questions = OFFLINE_GRAMMAR_QUESTIONS.filter((item) => item.unitIds.includes(targetUnit.id))
    expect(targetUnit.concepts).toContain('复杂句中的时态与语式')
    expect(questions).toHaveLength(6)
    expect(questions.every((item) => !/关闭错误债务|六步掌握|迁移证据/u.test(item.prompt))).toBe(true)
    expect(localPracticeCoverage(targetUnit, questions)).toMatchObject({ completionEligible: true, relevantQuestionCount: 6 })
    expect(isCorrectExerciseAnswer(questions.find((item) => item.id === 'w64-evidence')!, 'aient été adoptées')).toBe(true)
    expect(isCorrectExerciseAnswer(questions.find((item) => item.id === 'w64-evidence')!, 'aient été adopté')).toBe(false)
    expect(isCorrectExerciseAnswer(questions.find((item) => item.id === 'w64-evidence-extra')!, 'aurait été')).toBe(true)
    expect(isCorrectExerciseAnswer(questions.find((item) => item.id === 'w64-evidence-extra')!, 'serait')).toBe(false)
  })

  it('writes an offline wrong answer to attempts, errors and the retest foundation', async () => {
    const database = makeDb()
    const targetUnit = unit()
    const context = await buildPracticeLearnerContext(targetUnit, 8, database)
    const generated = generateLocalExercise(targetUnit, context)
    await database.exerciseSets.add({
      ...generated,
      id: 'offline-set',
      unitId: targetUnit.id,
      level: targetUnit.level,
      generator: 'local',
      createdAt: '2026-07-25T08:00:00.000Z',
    })
    await database.sessions.add({
      id: 'offline-session',
      kind: 'practice',
      unitId: targetUnit.id,
      sourceId: 'offline-set',
      startedAt: '2026-07-25T08:00:00.000Z',
      lastActiveAt: '2026-07-25T08:00:00.000Z',
      activeSeconds: 10,
      status: 'active',
    })

    const question = generated.questions[0]
    const attempt = await recordExerciseOutcome({
      setId: 'offline-set',
      sessionId: 'offline-session',
      question,
      answer: 'réponse incorrecte',
      correct: isCorrectExerciseAnswer(question, 'réponse incorrecte'),
      componentKey: question.conceptKey ?? 'general',
      domain: practiceEvidenceDomainForUnit(targetUnit),
      attemptedAt: '2026-07-25T08:01:00.000Z',
    }, database)

    expect(attempt.correct).toBe(false)
    const error = await database.errors.get(attempt.errorId ?? '')
    expect(error).toMatchObject({
      sourceType: 'exercise',
      sourceId: attempt.id,
      status: 'pending',
      correction: question.prompt.replace(/_{2,}|\[…\]|\[\.\.\.\]/, question.answer),
    })
    expect(error?.nextRetestDate).toBe('2026-07-26')
    expect(await database.evidenceEvents.where('sourceId').equals(error?.id ?? '').count()).toBe(1)
  })
})

describe('practice task mapping', () => {
  it.each([
    ['grammar', 'grammar', 'grammar', 'task-w3-grammar'],
    ['course', 'vocabulary', 'vocabulary', undefined],
    ['article', 'input', 'review', undefined],
    ['film', 'review', 'review', undefined],
  ] as const)('maps %s evidence to %s without completing autonomous-study tasks', (kind, category, domain, expectedTaskId) => {
    const targetUnit = unit(kind)
    expect(practiceTaskCategoryForUnit(targetUnit)).toBe(category)
    expect(practiceTaskIdForUnit(targetUnit)).toBe(expectedTaskId)
    expect(practiceEvidenceDomainForUnit(targetUnit)).toBe(domain)
  })

  it('does not map a multi-week grammar unit to the first week', () => {
    expect(practiceTaskIdForUnit({ kind: 'grammar', weekIds: [3, 4] })).toBeUndefined()
  })
})

describe('lesson-scoped AI repair', () => {
  const targetUnit = STUDY_UNITS.find((item) => item.id === 'grammar-week-21')!
  const context: PracticeLearnerContext = { scope: 'unit', targetQuestionCount: 25, durationMinutes: 25, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], contextHash: 'w21-repair-regression', generationReason: '复合过去时与未完成过去时' }
  const rejected = (index: number, type: 'fill-blank' | 'rewrite' = 'rewrite') => ({ id: `rejected-${index}`, type, prompt: `待替换 ${index}`, options: [], answer: 'invalide', acceptableAnswers: [], explanation: '冲突题', conceptKey: 'imparfait', difficulty: 3 as const, qualityStatus: 'rejected' as const })

  it('replaces a lesson conflict with an actual related bank item, leaving accepted AI content untouched', () => {
    const accepted = { ...rejected(0, 'fill-blank'), id: 'accepted-ai', prompt: 'Elle ___ à Paris autrefois.（habiter）', answer: 'habitait', qualityStatus: 'validated' as const }
    const original = [accepted, rejected(1, 'fill-blank')]
    const result = replaceRejectedAIQuestions(targetUnit, { ...context, targetQuestionCount: 2 }, original)
    expect(result.questions[0]).toEqual(accepted)
    const replacement = result.questions[1]
    expect(localPracticeCoverage(targetUnit, [replacement]).relevantQuestionCount).toBe(1)
    expect([...CURATED_QUESTIONS, ...OFFLINE_GRAMMAR_QUESTIONS].some((item) => replacement.id.endsWith(item.id) && replacement.prompt === item.prompt && replacement.answer === item.answer)).toBe(true)
    expect(original[1].qualityStatus).toBe('rejected')
  })

  it('rejects the observed W21 one-fill/eight-rewrite shortfall instead of borrowing W19/W27/W30 or repeating a question', () => {
    const questions = [rejected(0, 'fill-blank'), ...Array.from({ length: 8 }, (_, index) => rejected(index + 1))]
    const before = structuredClone(questions)
    expect(() => replaceRejectedAIQuestions(targetUnit, context, questions)).toThrow(/本课目标范围.*不重复.*完整的 25 题.*重试生成/)
    expect(questions).toEqual(before)
  })

  it.each(['fill-blank', 'rewrite'] as const)('does not downgrade a W21 %s reservation after the two difficulty-4 replacements are exhausted', (type) => {
    const item = { ...rejected(0, type), difficulty: 4 as const, replacementType: type, replacementDifficulty: 4 as const }
    const items = Array.from({ length: 3 }, (_, index) => ({ ...item, id: `rejected-d4-${index}` }))
    const before = structuredClone(items)
    expect(() => replaceRejectedAIQuestions(targetUnit, context, items)).toThrow(/本课目标范围.*同类型且难度 4.*完整的 25 题/)
    expect(items).toEqual(before)
    // A matching difficulty-3 item remains usable; this is not a blanket ban
    // on local recovery after a failed AI review.
    const valid = replaceRejectedAIQuestions(targetUnit, { ...context, targetQuestionCount: 1 }, [rejected(0, type)])
    expect(valid.questions[0]).toMatchObject({ type, difficulty: 3, qualityStatus: 'validated' })
  })

  it('does not duplicate the only eligible rewrite already retained in the AI set', () => {
    const first = replaceRejectedAIQuestions(targetUnit, { ...context, targetQuestionCount: 1 }, [rejected(0)])
    const source = first.questions[0]
    expect(localPracticeCoverage(targetUnit, [source]).relevantQuestionCount).toBe(1)
    const requests = Array.from({ length: 8 }, (_, index) => rejected(index + 1))
    expect(() => replaceRejectedAIQuestions(targetUnit, context, [source, ...requests])).toThrow(/不重复/)
  })
})

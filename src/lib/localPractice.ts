import { createQuestionFingerprint, diagnosticCoverageEligible, EXERCISE_PROMPT_SIMILARITY_THRESHOLD, normalizeFrenchAnswer, promptSimilarity, validateQuestionQuality } from '@/lib/adaptivePractice'
import { OFFLINE_GRAMMAR_QUESTIONS, type OfflineGrammarQuestion } from '@/data/offlineGrammarQuestions'
import type { ExerciseQuestion, ExerciseSet, Level, StudyUnit } from '@/types/domain'
import type { PracticeLearnerContext } from '@/lib/adaptivePractice'

interface CuratedQuestion extends ExerciseQuestion {
  level: Exclude<Level, 'diagnostic'>
  conceptKey: string
  difficulty: 1 | 2 | 3 | 4 | 5
  qualityStatus: 'validated'
}

const mc = (
  id: string,
  level: CuratedQuestion['level'],
  difficulty: CuratedQuestion['difficulty'],
  conceptKey: string,
  prompt: string,
  options: [string, string, string, string],
  answer: string,
  explanation: string,
): CuratedQuestion => ({
  id, level, difficulty, conceptKey, type: 'multiple-choice', prompt, options, answer,
  acceptableAnswers: [], explanation, qualityStatus: 'validated', qualityIssues: [],
})

const fill = (
  id: string,
  level: CuratedQuestion['level'],
  difficulty: CuratedQuestion['difficulty'],
  conceptKey: string,
  prompt: string,
  answer: string,
  explanation: string,
  acceptableAnswers: string[] = [],
): CuratedQuestion => ({
  id, level, difficulty, conceptKey, type: 'fill-blank', prompt, options: [], answer,
  acceptableAnswers, explanation, qualityStatus: 'validated', qualityIssues: [],
})

const rewrite = (
  id: string,
  level: CuratedQuestion['level'],
  difficulty: CuratedQuestion['difficulty'],
  conceptKey: string,
  prompt: string,
  answer: string,
  explanation: string,
  acceptableAnswers: string[] = [],
): CuratedQuestion => ({
  id, level, difficulty, conceptKey, type: 'rewrite', prompt, options: [], answer,
  acceptableAnswers, explanation, qualityStatus: 'validated', qualityIssues: [],
})

// 本地题库按题干指定的结构与列明的变体判分，不进行开放表达的语义判断。
// 每级八题；本课短练只纳入本课或前置基础，同级综合复习使用整级题库。
export const CURATED_QUESTIONS: CuratedQuestion[] = [
  mc('a1-etre-je', 'A1', 1, 'etre-present', 'Je ___ étudiant.', ['suis', 'es', 'est', 'sommes'], 'suis', '主语 je 搭配 être 的第一人称单数 suis。'),
  mc('a1-article-film', 'A1', 1, 'articles', 'Nous regardons ___ film.', ['un', 'une', 'des', 'de la'], 'un', 'film 是阳性单数，这里首次提到，用不定冠词 un。'),
  mc('a1-avoir-nous', 'A1', 1, 'avoir-present', 'Nous ___ deux frères.', ['avons', 'avez', 'ont', 'ai'], 'avons', '主语 nous 搭配 avoir 的第一人称复数 avons。'),
  mc('a1-negation', 'A1', 2, 'negation', 'Il ___ parle pas anglais.', ['ne', "n'", 'non', 'jamais'], 'ne', 'ne…pas 包围变位动词；parle 以辅音开头，所以使用 ne。'),
  fill('a1-aller-ils', 'A1', 2, 'aller-present', "用直陈式现在时填空：Ils ___ au marché.（aller）", 'vont', 'aller 在 ils 现在时中变为 vont。'),
  fill('a1-adjective', 'A1', 2, 'adjective-agreement', 'Marie est ___.（français）', 'française', '形容词修饰阴性单数 Marie，要使用 française。'),
  rewrite('a1-question', 'A1', 2, 'question', '用 est-ce que 改成问句：Tu habites à Lyon.', 'Est-ce que tu habites à Lyon ?', 'est-ce que 放在陈述句前即可构成一般疑问句。', ['Est-ce que tu habites à Lyon']),
  rewrite('a1-plural', 'A1', 2, 'plural', '改成复数：Le livre est intéressant.', 'Les livres sont intéressants.', '冠词、名词、动词和形容词都要与复数主语一致。'),

  mc('a2-passe-compose', 'A2', 2, 'passe-compose', "用复合过去时填空：Hier, elle ___ au musée.", ['est allée', 'a allé', 'va', 'allait'], 'est allée', 'aller 的复合过去时使用 être，阴性主语还要配合为 allée。'),
  mc('a2-partitive', 'A2', 2, 'partitive', 'Je voudrais ___ eau.', ["de l'", 'du', 'de la', 'des'], "de l'", 'eau 是以元音开头的不可数名词，使用部分冠词 de l’。'),
  mc('a2-pronoun-y', 'A2', 2, 'pronoun-y', 'Tu vas à Paris ? Oui, j’___ vais demain.', ['y', 'en', 'le', 'lui'], 'y', '地点补语 à Paris 可由副代词 y 替代。'),
  mc('a2-comparison', 'A2', 2, 'comparison', 'Paul est ___ grand que Marc.', ['plus', 'très', 'beaucoup', 'mieux'], 'plus', '比较两个人的身高使用 plus + 形容词 + que。'),
  fill('a2-imparfait', 'A2', 3, 'imparfait', "用未完成过去时填空：Quand j’étais petit, je ___ au football.（jouer）", 'jouais', '过去的习惯用未完成过去时；je 的词尾是 -ais。'),
  fill('a2-future', 'A2', 3, 'future-simple', "用简单将来时填空：Demain, nous ___ tôt.（partir）", 'partirons', '简单将来时使用不定式词干 partir- 加 nous 词尾 -ons。'),
  rewrite('a2-cod', 'A2', 3, 'object-pronoun', '用代词替换 le film：Je regarde le film.', 'Je le regarde.', '直接宾语代词 le 放在变位动词 regarde 前。'),
  rewrite('a2-recent-past', 'A2', 3, 'recent-past', '用 venir de 表达“我刚吃完”：Je mange.', 'Je viens de manger.', '最近过去时结构是 venir de + 动词不定式。'),

  mc('b1-subjonctif', 'B1', 3, 'subjonctif', 'Il faut que nous ___ à l’heure.', ['arrivions', 'arriverons', 'arrivons', 'arriverions'], 'arrivions', 'il faut que 触发虚拟式；arriver 的 nous 虚拟式是 arrivions。'),
  mc('b1-relative-dont', 'B1', 3, 'relative-pronoun', 'C’est le livre ___ j’ai besoin.', ['dont', 'que', 'qui', 'où'], 'dont', 'avoir besoin de 带 de，因此关系代词使用 dont。'),
  mc('b1-condition', 'B1', 3, 'conditional', 'Si j’avais le temps, je ___ davantage.', ['lirais', 'lirai', 'lis', 'lise'], 'lirais', 'si + 未完成过去时，对应主句使用条件式现在时。'),
  mc('b1-gerondif', 'B1', 3, 'gerund', "用副动词（en + 现在分词）表达学习方式：Il apprend le français ___ des podcasts.", ['en écoutant', 'écoutant', 'en écoute', 'à écouter'], 'en écoutant', '同时发生的方式或动作可用 en + 现在分词。'),
  fill('b1-plus-que-parfait', 'B1', 4, 'plus-que-parfait', "用愈过去时填空：Lorsqu’elle est partie, elle ___ déjà son travail.（finir）", 'avait fini', '按题目要求用愈过去时 avait fini，表示工作在离开之前已经完成；déjà 本身不唯一决定时态。'),
  fill('b1-indirect-speech', 'B1', 4, 'reported-speech', 'Il dit : « Je viendrai. » → Il dit qu’il ___.', 'viendra', '引述动词在现在时，间接引语中的简单将来时保持不变。'),
  rewrite('b1-passive', 'B1', 4, 'passive', "改成被动态，保留施事者与时态：Les élèves lisent ce roman.", 'Ce roman est lu par les élèves.', '被动态由 être + 过去分词构成，过去分词与主语 roman 配合。'),
  rewrite('b1-concession', 'B1', 4, 'concession', '用 bien que 合并两个完整分句，être 用虚拟式现在时：Il est fatigué. Il continue.', 'Bien qu’il soit fatigué, il continue.', 'bien que 表让步并触发虚拟式，所以 être 变为 soit。', ['Il continue bien qu’il soit fatigué.']),

  mc('b2-subjunctive-indicative', 'B2', 4, 'mood-choice', "用虚拟式表示所寻对象尚不确定：Sans savoir si cette personne existe, je cherche un spécialiste qui ___ m’aider.", ['puisse', 'peut', 'pourra', 'pouvait'], 'puisse', '题目要求用虚拟式突出所寻对象尚不确定，选择 puisse；不同表达立场下也可能使用直陈式。'),
  mc('b2-concession', 'B2', 4, 'concession', '___ les difficultés, le projet a abouti.', ['Malgré', 'Bien que', 'Pour que', 'À condition que'], 'Malgré', 'malgré 后直接接名词短语；其他选项需要从句。'),
  mc('b2-evidence-limits', 'B2', 4, 'argument-evidence', 'Pendant deux week-ends d’essai, le bruit a diminué dans une zone piétonne. 在这些观察的范围内，可以得出：___',
    ['Le bruit a diminué dans cette zone pendant l’essai ; il reste à vérifier si cet effet dure.', 'La mesure supprimera définitivement le bruit dans toute la ville.', 'La mesure n’a aucun inconvénient pour les habitants.', 'Ces résultats prouvent que les transports publics sont inutiles.'],
    'Le bruit a diminué dans cette zone pendant l’essai ; il reste à vérifier si cet effet dure.',
    '观察只涉及一个步行区的两个试行周末。可以报告该时段的噪声变化，并保留效果是否持续的问题；不能推及整座城市、永久效果、所有居民的利弊或公交的作用。'),
  mc('b2-register', 'B2', 4, 'register', '正式邮件中最合适的请求是：___', ['Pourriez-vous me transmettre le dossier ?', 'Envoie-moi le dossier.', 'Tu peux me filer le dossier ?', 'Donne le dossier.'], 'Pourriez-vous me transmettre le dossier ?', '条件式疑问句搭配正式动词 transmettre，语域最适合正式邮件。'),
  fill('b2-future-perfect', 'B2', 5, 'future-perfect', "用先将来时填空：Dès que nous ___ le rapport, nous vous répondrons.（lire）", 'aurons lu', '表示先于另一将来动作完成，用先将来时 aurons lu。'),
  fill('b2-nominalisation', 'B2', 5, 'nominalisation', '把 décider 名词化：La ___ du comité sera publiée demain.', 'décision', '动词 décider 对应名词 décision，适合正式书面表达。'),
  rewrite('b2-emphasis', 'B2', 5, 'emphasis', "用 c’est…que 强调原因：Je suis parti parce que j’étais épuisé.", 'C’est parce que j’étais épuisé que je suis parti.', 'c’est…que 可以突出原因成分 parce que j’étais épuisé。'),
  rewrite('b2-past-condition', 'B2', 5, 'past-conditional', '改写为过去的未实现条件：Je ne savais pas, donc je ne suis pas venu.', 'Si j’avais su, je serais venu.', '过去未实现条件使用 si + 愈过去时，主句用条件式过去时；女性说话者的过去分词写作 venue。', ['Si j’avais su, je serais venue.', 'Je serais venu si j’avais su.', 'Je serais venue si j’avais su.']),
]

// 同级通用题从哪一课起可作为前置基础。不能只凭难度或模糊概念匹配
// 将后续时态、语式题提前混入当前课；低一级题仍属于入门前提。
const CURATED_INTRODUCTION_COURSE: Record<string, number> = {
  'a1-etre-je': 3, 'a1-article-film': 3, 'a1-avoir-nous': 3,
  'a1-negation': 4, 'a1-aller-ils': 6, 'a1-adjective': 5, 'a1-question': 4, 'a1-plural': 5,
  'a2-passe-compose': 11, 'a2-partitive': 11, 'a2-pronoun-y': 16, 'a2-comparison': 18,
  'a2-imparfait': 13, 'a2-future': 14, 'a2-cod': 15, 'a2-recent-past': 11,
  'b1-subjonctif': 33, 'b1-relative-dont': 25, 'b1-condition': 34, 'b1-gerondif': 35,
  'b1-plus-que-parfait': 22, 'b1-indirect-speech': 35, 'b1-passive': 32, 'b1-concession': 31,
  'b2-subjunctive-indicative': 39, 'b2-concession': 37, 'b2-evidence-limits': 37, 'b2-register': 41,
  'b2-future-perfect': 57, 'b2-nominalisation': 49, 'b2-emphasis': 51, 'b2-past-condition': 41,
}

const LEVEL_INDEX: Record<Level, number> = { diagnostic: 0, A1: 0, A2: 1, B1: 2, B2: 3 }
const ALLOWED_DIFFICULTIES: Record<Level, Array<1 | 2 | 3 | 4 | 5>> = {
  diagnostic: [1, 2, 3, 4, 5], A1: [1, 2], A2: [2, 3], B1: [3, 4], B2: [4, 5],
}
const DIAGNOSTIC_DIFFICULTY_ORDER = [1, 1, 2, 2, 3, 3, 4, 5] as const

const CONCEPT_ALIASES: Record<string, string[]> = {
  'etre-present': ['être', '现在时', '主语与谓语'],
  articles: ['冠词', '阴阳性'],
  'avoir-present': ['avoir', '现在时', '主语与谓语'],
  negation: ['否定'],
  'aller-present': ['aller', '现在时', '主语与谓语'],
  'adjective-agreement': ['形容词', '性数配合', '配合'],
  question: ['疑问'],
  plural: ['复数', '性数配合', '配合'],
  'passe-compose': ['复合过去时', '助动词', '过去分词'],
  partitive: ['部分冠词', '数量表达', '否定句后的 de'],
  'pronoun-y': ['副代词 y', '代词顺序', 'à＋名词'],
  comparison: ['比较级', '最高级', '比较'],
  imparfait: ['未完成过去时', '过去时体系'],
  'future-simple': ['简单将来时', '将来时'],
  'object-pronoun': ['cod', '宾语代词', '前置 cod', '代词位置'],
  'recent-past': ['最近过去时', '最近将来时'],
  subjonctif: ['虚拟式', '语式选择'],
  'relative-pronoun': ['关系代词', 'dont', 'lequel', '关系从句'],
  conditional: ['条件式', 'si 句', '假设体系'],
  gerund: ['副动词', '现在分词', '动形容词'],
  'plus-que-parfait': ['愈过去时', '过去时间轴', '过去时体系'],
  'reported-speech': ['间接引语', '时态呼应'],
  passive: ['被动态', '施事者'],
  concession: ['让步', '对立'],
  'mood-choice': ['语式', '虚拟式', '直陈式'],
  'logical-connectors': ['原因与结果', '逻辑关系', '衔接'],
  'argument-evidence': ['论证组织', '来源与证据', '数据限定'],
  register: ['语域', '正式请求', '礼貌'],
  'future-perfect': ['先将来时', '将来时'],
  nominalisation: ['名词化', '抽象名词'],
  emphasis: ['强调结构', '叙事焦点'],
  'past-conditional': ['条件式过去时', 'si 句', '假设体系'],
}

const ERROR_CATEGORY_CONCEPTS: Record<string, string[]> = {
  'article-gender': ['冠词', '阴阳性', '部分冠词'],
  tense: ['现在时', '过去时', '将来时', '时态'],
  mood: ['虚拟式', '条件式', '语式'],
  'pronoun-position': ['代词位置', '宾语代词', '副代词'],
  preposition: ['介词', '关系代词', '固定介词'],
  agreement: ['性数配合', '过去分词配合', '形容词'],
  'word-order': ['语序', '疑问', '强调结构'],
  collocation: ['搭配', '固定表达'],
  register: ['语域', '正式请求', '礼貌'],
  cohesion: ['衔接', '逻辑关系', '让步', '原因与结果'],
}

export interface LocalPracticeCoverage {
  matchedConcepts: string[]
  relevantQuestionCount: number
  totalQuestionCount: number
  completionEligible: boolean
  reason: string
}

function compactConcept(value: string): string {
  return normalizeFrenchAnswer(value).replace(/[^\p{L}\p{N}]+/gu, '')
}

function questionMatchesConcept(question: Pick<ExerciseQuestion, 'conceptKey' | 'prompt' | 'explanation'>, concept: string): boolean {
  const conceptText = compactConcept(concept)
  const key = question.conceptKey ?? ''
  const aliases = [key, ...(CONCEPT_ALIASES[key] ?? [])]
  return aliases.some((alias) => {
    const normalized = compactConcept(alias)
    return normalized.length >= 2 && (conceptText.includes(normalized) || normalized.includes(conceptText))
  })
}

function questionMatchesErrorFocus(
  question: Pick<ExerciseQuestion, 'conceptKey' | 'prompt' | 'explanation'>,
  error: PracticeLearnerContext['pendingErrors'][number],
): boolean {
  const focusConcepts = [
    error.componentKey,
    error.rule,
    error.category,
    ...(ERROR_CATEGORY_CONCEPTS[error.category] ?? []),
  ].filter((value): value is string => Boolean(value?.trim()))
  return focusConcepts.some((concept) => questionMatchesConcept(question, concept))
}

function questionRelevance(unit: Pick<StudyUnit, 'concepts'>, question: Pick<ExerciseQuestion, 'conceptKey' | 'prompt' | 'explanation'>): number {
  return unit.concepts.filter((concept) => questionMatchesConcept(question, concept)).length
}

export function localPracticeCoverage(
  unit: Pick<StudyUnit, 'kind' | 'level' | 'concepts'>,
  questions: Array<Pick<ExerciseQuestion, 'conceptKey' | 'prompt' | 'explanation' | 'difficulty'>>,
): LocalPracticeCoverage {
  const matchedConcepts = unit.concepts.filter((concept) => questions.some((question) => questionMatchesConcept(question, concept)))
  const relevantQuestionCount = questions.filter((question) => questionRelevance(unit, question) > 0).length
  const minimumConcepts = Math.min(2, unit.concepts.length)
  const minimumQuestions = Math.max(3, Math.ceil(questions.length / 2))
  const diagnosticBands = new Set(questions.map((question) => question.difficulty).filter((value): value is NonNullable<typeof value> => value !== undefined))
  const completionEligible = unit.kind === 'grammar' && (
    unit.level === 'diagnostic'
      ? diagnosticCoverageEligible(questions)
      : matchedConcepts.length >= minimumConcepts && relevantQuestionCount >= minimumQuestions
  )
  const reason = completionEligible
    ? unit.level === 'diagnostic'
      ? `诊断题跨越 ${diagnosticBands.size} 个难度层级，可用于校准当前程度`
      : `已覆盖 ${matchedConcepts.length} 个单元概念、${relevantQuestionCount}/${questions.length} 道相关题`
    : `仅覆盖 ${matchedConcepts.length}/${unit.concepts.length} 个单元概念、${relevantQuestionCount}/${questions.length} 道相关题；本组可记录能力证据，若用于课程任务还需要更多题目覆盖`
  return {
    matchedConcepts,
    relevantQuestionCount,
    totalQuestionCount: questions.length,
    completionEligible,
    reason,
  }
}

function seededRank(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function withoutUnitBindings(question: OfflineGrammarQuestion): CuratedQuestion {
  const { unitIds, ...candidate } = question
  void unitIds
  return candidate
}

function candidateQuestions(unit: StudyUnit, scope: 'unit' | 'level' = 'unit'): CuratedQuestion[] {
  if (scope === 'level' && unit.level !== 'diagnostic') {
    return [...CURATED_QUESTIONS, ...OFFLINE_GRAMMAR_QUESTIONS.map(withoutUnitBindings)]
      .filter((question) => question.level === unit.level)
  }
  if (unit.level === 'diagnostic') {
    return [...CURATED_QUESTIONS, ...OFFLINE_GRAMMAR_QUESTIONS.map(withoutUnitBindings)]
  }
  const target = LEVEL_INDEX[unit.level]
  const courseMatch = /^grammar-week-(\d+)$/u.exec(unit.id)
  const course = courseMatch ? Number(courseMatch[1]) : undefined
  const unitQuestions = OFFLINE_GRAMMAR_QUESTIONS
    .filter((question) => question.unitIds.includes(unit.id))
    .map(withoutUnitBindings)
  const adjacentQuestions = CURATED_QUESTIONS.filter((question) => {
    const level = LEVEL_INDEX[question.level]
    if (level > target || level < target - 1) return false
    return level < target || course === undefined || (CURATED_INTRODUCTION_COURSE[question.id] ?? Infinity) <= course
  })
  const supplementalQuestions = OFFLINE_GRAMMAR_QUESTIONS
    .filter((question) => {
      const level = LEVEL_INDEX[question.level]
      if (question.unitIds.includes(unit.id) || level > target || level < target - 1) return false
      return level < target || course === undefined || question.unitIds.some((id) => {
        const match = /^grammar-week-(\d+)$/u.exec(id)
        return match !== null && Number(match[1]) < course
      })
    })
    .map(withoutUnitBindings)
  return [...unitQuestions, ...adjacentQuestions, ...supplementalQuestions]
}

function errorRetestQuestions(
  unit: StudyUnit,
  context: Pick<PracticeLearnerContext, 'pendingErrors' | 'learnerLevel'>,
): CuratedQuestion[] {
  const level = context.learnerLevel && context.learnerLevel !== 'diagnostic'
    ? context.learnerLevel
    : unit.level === 'diagnostic' ? 'A1' : unit.level
  const difficulty = Math.max(1, LEVEL_INDEX[level] + 2) as CuratedQuestion['difficulty']
  return context.pendingErrors
    .filter((error) => error.retestEligible && error.retestQuestion)
    .map((error) => {
    const question: CuratedQuestion = {
      ...error.retestQuestion!,
      level,
      difficulty,
      conceptKey: error.componentKey || error.category,
      qualityStatus: 'validated',
      qualityIssues: [],
      retestErrorId: error.id,
    }
    return { ...question, fingerprint: createQuestionFingerprint(question) }
  })
}

export function localPracticeCapacity(unit: StudyUnit, scope: 'unit' | 'level' = 'unit') {
  const candidates = candidateQuestions(unit, scope)
  const unique = [...new Map(candidates.map((question) => [createQuestionFingerprint(question), question])).values()]
  const coverage = localPracticeCoverage(unit, unique)
  const relevantQuestionCount = coverage.relevantQuestionCount
  const maxQuestionCount = scope === 'level'
    ? unique.length
    : unit.level === 'diagnostic' ? 8
    : coverage.matchedConcepts.length >= Math.min(2, unit.concepts.length) && relevantQuestionCount >= 3
      ? Math.min(unique.length, relevantQuestionCount * 2)
      : 0
  return { uniqueQuestionCount: unique.length, relevantQuestionCount, maxQuestionCount }
}

export function selectLocalPracticeQuestions(
  unit: StudyUnit,
  context: Pick<PracticeLearnerContext, 'targetQuestionCount' | 'recentFingerprints' | 'contextHash' | 'learnerLevel' | 'scope'>
    & Partial<Pick<PracticeLearnerContext, 'pendingErrors' | 'targetedErrorCount'>>,
): ExerciseQuestion[] {
  const usage = new Map<string, number>()
  for (const fingerprint of context.recentFingerprints) usage.set(fingerprint, (usage.get(fingerprint) ?? 0) + 1)
  const prepared = candidateQuestions(unit, context.scope).map((question) => {
    const fingerprint = createQuestionFingerprint(question)
    return { ...question, fingerprint }
  })
  const compareCandidates = (left: CuratedQuestion, right: CuratedQuestion) => {
    const usageDifference = (usage.get(left.fingerprint ?? '') ?? 0) - (usage.get(right.fingerprint ?? '') ?? 0)
    if (usageDifference) return usageDifference
    const relevanceDifference = questionRelevance(unit, right) - questionRelevance(unit, left)
    if (relevanceDifference) return relevanceDifference
    const difficultyDifference = left.difficulty - right.difficulty
    if (difficultyDifference) return difficultyDifference
    return seededRank(`${unit.id}|${context.contextHash}|${left.id}`) - seededRank(`${unit.id}|${context.contextHash}|${right.id}`)
  }
  prepared.sort(compareCandidates)
  const dueErrorCount = (context.pendingErrors ?? []).filter((error) => error.retestEligible && error.original && error.correction).length
  const targetCount = Math.min(context.targetQuestionCount, prepared.length + dueErrorCount)
  const selected = unit.level === 'diagnostic'
    ? (() => {
      const groups = new Map(ALLOWED_DIFFICULTIES.diagnostic.map((difficulty) => [
        difficulty,
        prepared.filter((question) => question.difficulty === difficulty),
      ]))
      const calibrated: typeof prepared = []
      for (const difficulty of DIAGNOSTIC_DIFFICULTY_ORDER) {
        const question = groups.get(difficulty)?.shift()
        if (question) calibrated.push(question)
      }
      const chosenIds = new Set(calibrated.map((question) => question.id))
      for (const question of prepared) {
        if (calibrated.length >= targetCount) break
        if (!chosenIds.has(question.id)) calibrated.push(question)
      }
      return calibrated.slice(0, targetCount)
    })()
    : (() => {
      const retestLimit = Math.min(3, Math.max(1, Math.floor(targetCount / 4)))
      const isTargeted = Boolean(context.targetedErrorCount)
      const retests = context.scope === 'level' ? [] : errorRetestQuestions(unit, {
        pendingErrors: context.pendingErrors ?? [],
        learnerLevel: context.learnerLevel,
      })
        .sort(compareCandidates)
        .slice(0, retestLimit)
      const chosen: CuratedQuestion[] = [...retests]
      const chosenFingerprints = new Set(chosen.map((question) => question.fingerprint))
      const transferErrors = context.scope === 'level' ? [] : isTargeted
        ? context.pendingErrors ?? []
        : (context.pendingErrors ?? []).filter((error) => !error.retestEligible)
      const transferCandidates = prepared.filter((question) => transferErrors.some((error) => questionMatchesErrorFocus(question, error)))
      const transferLimit = isTargeted ? targetCount : retestLimit
      for (const question of transferCandidates) {
        if (chosen.length >= targetCount || chosen.length >= transferLimit) break
        if (!chosenFingerprints.has(question.fingerprint)) {
          chosen.push(question)
          chosenFingerprints.add(question.fingerprint)
        }
      }
      const desiredRelevant = Math.max(3, Math.ceil(targetCount / 2))
      const relevant = prepared.filter((question) => questionRelevance(unit, question) > 0)
      for (const question of relevant) {
        if (chosen.length >= targetCount) break
        const relevantCount = chosen.filter((candidate) => questionRelevance(unit, candidate) > 0).length
        if (relevantCount >= desiredRelevant) break
        if (!chosenFingerprints.has(question.fingerprint)) {
          chosen.push(question)
          chosenFingerprints.add(question.fingerprint)
        }
      }
      for (const question of prepared) {
        if (chosen.length >= targetCount) break
        if (!chosenFingerprints.has(question.fingerprint)) {
          chosen.push(question)
          chosenFingerprints.add(question.fingerprint)
        }
      }
      return chosen
    })()
  return selected.map(({ level, ...question }) => {
    void level
    return question
  })
}

export function replaceRejectedAIQuestions(
  unit: StudyUnit,
  context: PracticeLearnerContext,
  questions: ExerciseQuestion[],
): { questions: ExerciseQuestion[]; replacedCount: number } {
  const rejectedIndexes = questions
    .map((question, index) => question.qualityStatus === 'rejected' ? index : -1)
    .filter((index) => index >= 0)
  if (!rejectedIndexes.length) return { questions, replacedCount: 0 }

  // Repair is a scope boundary, not a new adaptive session. The general session
  // selector may include review/error items; a rejected lesson slot must not.
  const candidates = candidateQuestions(unit, context.scope)
    .filter((question) => context.scope === 'level' || unit.level === 'diagnostic' || questionRelevance(unit, question) > 0)
    .map((question) => ({ ...question, fingerprint: createQuestionFingerprint(question) }))
  const repaired = structuredClone(questions)
  const retained = repaired.filter((question) => question.qualityStatus !== 'rejected')
  const usedFingerprints = new Set(retained.map((question) => question.fingerprint ?? createQuestionFingerprint(question)))
  const usedPrompts = retained.map((question) => question.prompt)
  const recentFingerprints = new Set(context.recentFingerprints)
  const allowedDifficulties = ALLOWED_DIFFICULTIES[unit.level]

  for (const index of rejectedIndexes) {
    const rejected = repaired[index]
    const requiredType = rejected.replacementType ?? rejected.type
    const requiredDifficulty = rejected.replacementDifficulty ?? rejected.difficulty
    const matchingTypeAndBand = candidates
      .filter((candidate) => candidate.type === requiredType)
      .filter((candidate) => candidate.difficulty !== undefined && allowedDifficulties.includes(candidate.difficulty))
    const matchingDifficulty = matchingTypeAndBand.filter((candidate) => candidate.difficulty === requiredDifficulty)
    const ranked = matchingDifficulty
      .filter((candidate) => {
        const fingerprint = candidate.fingerprint ?? createQuestionFingerprint(candidate)
        return !usedFingerprints.has(fingerprint)
          && usedPrompts.every((prompt) => promptSimilarity(prompt, candidate.prompt) < EXERCISE_PROMPT_SIMILARITY_THRESHOLD)
      })
      .map((candidate, order) => {
        const fingerprint = candidate.fingerprint ?? createQuestionFingerprint(candidate)
        const historySimilarity = context.recentPrompts.reduce(
          (highest, prompt) => Math.max(highest, promptSimilarity(prompt, candidate.prompt)), 0,
        )
        const score = (recentFingerprints.has(fingerprint) ? 20 : 0)
          + (historySimilarity >= EXERCISE_PROMPT_SIMILARITY_THRESHOLD ? 10 : 0)
          + order / 10_000
        return { candidate, fingerprint, score }
      })
      .sort((left, right) => left.score - right.score)
    const replacement = ranked[0]
    if (!replacement) {
      const scopeLabel = context.scope === 'level' ? `${unit.level} 同级范围` : unit.level === 'diagnostic' ? '诊断范围' : '本课目标范围'
      throw new Error(`${scopeLabel}内没有足够的、不重复的同类型且难度 ${requiredDifficulty} 的题目替换第 ${index + 1} 题，无法组成完整的 ${context.targetQuestionCount} 题。未保存不完整题组；请重试生成，或主动选择同级综合复习、6 题本地短练（含基础回顾）。`)
    }
    repaired[index] = {
      ...replacement.candidate,
      id: `local-replacement-${index + 1}-${replacement.candidate.id}`,
      fingerprint: replacement.fingerprint,
      qualityStatus: 'validated',
      qualityIssues: ['AI 冲突题已由本地题库定向替换'],
    }
    usedFingerprints.add(replacement.fingerprint)
    usedPrompts.push(replacement.candidate.prompt)
  }

  return { questions: repaired, replacedCount: rejectedIndexes.length }
}

export function generateLocalExercise(
  unit: StudyUnit,
  context: PracticeLearnerContext,
): Omit<ExerciseSet, 'id' | 'unitId' | 'taskId' | 'level' | 'generator' | 'createdAt'> {
  const questions = selectLocalPracticeQuestions(unit, context)
  if (questions.length !== context.targetQuestionCount) throw new Error(`本地题库不足，无法建立完整的 ${context.targetQuestionCount} 题练习。`)
  const coverage = localPracticeCoverage(unit, questions)
  const repeatedCount = questions.filter((question) => context.recentFingerprints.includes(question.fingerprint ?? '')).length
  const rotation = repeatedCount
    ? `题库已按历史使用次数轮换；为保持本课概念覆盖，本组保留 ${repeatedCount} 道核心复习题`
    : '本组已避开近期出现过的题目'
  const scopeReason = context.scope === 'level'
    ? `${unit.level} 同级综合复习；仅使用本级题目，不关联课程任务`
    : context.targetedErrorCount
    ? `本组以 ${context.targetedErrorCount} 条待巩固错误为线索优先安排相关结构；题库不足时补入基础回顾，不关联或完成课程任务`
    : coverage.reason
  const generationReason = [context.generationReason, rotation, scopeReason]
    .map((part) => part.trim().replace(/[。；;]+$/u, ''))
    .filter(Boolean)
    .join('；')
  return {
    title: `${unit.title} · 本地分级练习`,
    instructions: context.targetedErrorCount
      ? `这是一组以 ${context.targetedErrorCount} 条待巩固错误为线索的本地练习。优先选相关结构，题库不足时包含基础题；提交后即时批改，不会冒充课程任务完成证据。`
      : '逐题作答。所有题目均由本地确定性题库提供，提交后即时批改。',
    questions,
    durationMinutes: context.durationMinutes,
    learnerContextHash: context.contextHash,
    generationReason: `${generationReason}。`,
  }
}

export function localQuestionBankIssues(): string[] {
  const issues: string[] = []
  const ids = new Set<string>()
  const fingerprints = new Set<string>()
  for (const question of CURATED_QUESTIONS) {
    if (!Number.isInteger(CURATED_INTRODUCTION_COURSE[question.id])) issues.push(`${question.id}: 缺少课程起点`)
  }
  for (const question of [...CURATED_QUESTIONS, ...OFFLINE_GRAMMAR_QUESTIONS]) {
    if (ids.has(question.id)) issues.push(`${question.id}: id 重复`)
    ids.add(question.id)
    const fingerprint = createQuestionFingerprint(question)
    if (fingerprints.has(fingerprint)) issues.push(`${question.id}: fingerprint 重复`)
    fingerprints.add(fingerprint)
    if (!/\p{Script=Han}/u.test(question.explanation)) issues.push(`${question.id}: 缺少中文解释`)
    if (question.qualityStatus !== 'validated') issues.push(`${question.id}: 未通过结构检查`)
    if (question.type === 'multiple-choice') {
      const options = question.options.map(normalizeFrenchAnswer)
      if (options.length !== 4 || new Set(options).size !== 4) issues.push(`${question.id}: 选项不唯一`)
      if (options.filter((option) => option === normalizeFrenchAnswer(question.answer)).length !== 1) issues.push(`${question.id}: 答案不唯一`)
    }
    for (const issue of validateQuestionQuality({ ...question, fingerprint }, { recentFingerprints: [], recentPrompts: [] }).issues) {
      issues.push(`${question.id}: ${issue}`)
    }
  }
  return issues
}

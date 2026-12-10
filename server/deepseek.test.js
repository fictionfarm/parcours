import { afterEach, describe, expect, it, vi } from 'vitest'
import { deepSeekFetch, exerciseDifficultyPlan, exerciseQuestionTypePlan, promptSimilarity, requestDeepSeekJson, validateExerciseQuestions } from './deepseek.mjs'
import { STUDY_UNITS } from '../src/legacy/studyCatalog.ts'
import { OFFLINE_GRAMMAR_QUESTIONS } from '../src/data/offlineGrammarQuestions'
import { replaceRejectedAIQuestions } from '../src/lib/localPractice'
import { api } from '../src/lib/api'

const originalKey = process.env.DEEPSEEK_API_KEY

afterEach(() => {
  if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
  else process.env.DEEPSEEK_API_KEY = originalKey
  vi.unstubAllGlobals()
})

describe('DeepSeek structured completion', () => {
  it('requires a balanced mix of choice, fill-blank, and rewrite questions', () => {
    expect(exerciseQuestionTypePlan(8)).toEqual({ 'multiple-choice': 3, 'fill-blank': 3, rewrite: 2 })
    expect(exerciseQuestionTypePlan(10)).toEqual({ 'multiple-choice': 4, 'fill-blank': 3, rewrite: 3 })
    expect(exerciseQuestionTypePlan(12)).toEqual({ 'multiple-choice': 4, 'fill-blank': 4, rewrite: 4 })
    expect(exerciseQuestionTypePlan(25)).toEqual({ 'multiple-choice': 9, 'fill-blank': 8, rewrite: 8 })
    expect(exerciseDifficultyPlan(8, 'diagnostic')).toEqual({ 1: 2, 2: 2, 3: 2, 4: 1, 5: 1 })
    expect(exerciseDifficultyPlan(25, 'diagnostic')).toEqual({ 1: 5, 2: 5, 3: 5, 4: 5, 5: 5 })
    expect(exerciseDifficultyPlan(25, 'B2')).toEqual({ 4: 13, 5: 12 })

    const questions = [
      { id: 'q1', type: 'multiple-choice', prompt: 'Je ___ étudiant.', options: ['suis', 'es', 'est', 'êtes'], answer: 'suis', acceptableAnswers: [], explanation: '主语 je 搭配 suis。', conceptKey: 'etre', difficulty: 1 },
      { id: 'q2', type: 'multiple-choice', prompt: 'Nous ___ un film.', options: ['regardons', 'regardez', 'regardent', 'regarde'], answer: 'regardons', acceptableAnswers: [], explanation: '主语 nous 搭配 regardons。', conceptKey: 'present', difficulty: 1 },
      { id: 'q3', type: 'multiple-choice', prompt: 'Elle ___ à Lyon.', options: ['habite', 'habites', 'habitons', 'habitez'], answer: 'habite', acceptableAnswers: [], explanation: '主语 elle 搭配 habite。', conceptKey: 'present', difficulty: 2 },
      { id: 'q4', type: 'fill-blank', prompt: 'Demain, nous ___ tôt.（partir）', options: ['ignored'], answer: 'partirons', acceptableAnswers: [], explanation: '简单将来时的 nous 形式是 partirons。', conceptKey: 'future', difficulty: 2 },
      { id: 'q5', type: 'fill-blank', prompt: 'Marie est ___.（français）', options: [], answer: 'française', acceptableAnswers: [], explanation: '形容词要与阴性主语配合。', conceptKey: 'agreement', difficulty: 2 },
      { id: 'q6', type: 'fill-blank', prompt: 'Ils ___ au marché.（aller）', options: [], answer: 'vont', acceptableAnswers: [], explanation: 'aller 的 ils 现在时是 vont。', conceptKey: 'aller', difficulty: 3 },
      { id: 'q7', type: 'rewrite', prompt: '改为否定句：Il parle français.', options: [], answer: 'Il ne parle pas français.', acceptableAnswers: [], explanation: 'ne 和 pas 包围变位动词。', conceptKey: 'negation', difficulty: 3 },
      { id: 'q8', type: 'rewrite', prompt: '用 est-ce que 改写：Tu habites à Paris.', options: [], answer: 'Est-ce que tu habites à Paris ?', acceptableAnswers: ['Est-ce que tu habites à Paris'], explanation: '在陈述句前添加 est-ce que。', conceptKey: 'question', difficulty: 3 },
    ]
    const context = { learnerContext: { targetQuestionCount: 8, recentFingerprints: [], recentPrompts: [] } }

    const validated = validateExerciseQuestions(structuredClone(questions), context)
    expect(validated.map((question) => question.type)).toEqual([
      'multiple-choice', 'multiple-choice', 'multiple-choice',
      'fill-blank', 'fill-blank', 'fill-blank', 'rewrite', 'rewrite',
    ])
    expect(validated[3].options).toEqual([])

    const choiceOnly = questions.map((question, index) => ({
      ...question,
      type: 'multiple-choice',
      prompt: `Contexte ${index + 1} : Nous ___ mot${index + 1}.`,
      options: [`forme${index + 1}`, `erreur${index + 1}`, `autre${index + 1}`, `variante${index + 1}`],
      answer: `forme${index + 1}`,
    }))
    expect(() => validateExerciseQuestions(choiceOnly, context)).toThrow(/题型配额/)

    const b2Questions = questions.map((question, index) => ({ ...question, difficulty: index % 2 === 0 ? 4 : 5 }))
    expect(validateExerciseQuestions(structuredClone(b2Questions), { ...context, level: 'B2' })).toHaveLength(8)
    expect(() => validateExerciseQuestions(b2Questions.map((question) => ({ ...question, difficulty: 1 })), { ...context, level: 'B2' })).toThrow(/难度超出/)
    expect(() => validateExerciseQuestions(b2Questions.map((question) => ({ ...question, difficulty: 4 })), { ...context, level: 'B2' })).toThrow(/难度覆盖不足/)
  })

  it('compares exercise content instead of repeated instruction boilerplate', () => {
    expect(promptSimilarity(
      '改为否定句：Dans cette situation, Camille prend le métro le dimanche.',
      '请改写为否定句：Dans cette situation, Camille prend le métro le dimanche.',
    )).toBe(1)
    expect(promptSimilarity(
      '改为否定句：Dans cette situation, Camille prend le métro le dimanche.',
      '请改写为否定句：Le samedi, Hugo prépare le déjeuner pour ses amis.',
    )).toBeLessThan(0.5)
    expect(promptSimilarity(
      'Transformez la phrase suivante à la forme négative : Il parle français avec sa voisine.',
      'Réécrivez à la forme négative : Il parle français avec sa voisine.',
    )).toBe(1)
  })

  it('marks every slot needed to restore the exact diagnostic difficulty scale', () => {
    const types = ['multiple-choice', 'fill-blank', 'rewrite']
    const questions = Array.from({ length: 10 }, (_, index) => {
      const type = types[index % types.length]
      const common = {
        id: `q${index + 1}`, type, answer: `forme${index + 1}`, acceptableAnswers: [],
        explanation: `中文解释 ${index + 1}。`, conceptKey: `concept-${index + 1}`, difficulty: 1,
      }
      if (type === 'multiple-choice') return { ...common, prompt: `Camille ___ terme${index + 1}.`, options: [common.answer, `b${index}`, `c${index}`, `d${index}`] }
      if (type === 'fill-blank') return { ...common, prompt: `Camille ___ notion${index + 1}.`, options: [] }
      return { ...common, prompt: `改写：Camille emploie la structure cible${index + 1}.`, options: [] }
    })

    const validated = validateExerciseQuestions(questions, {
      level: 'diagnostic',
      learnerContext: { targetQuestionCount: 10, recentFingerprints: [], recentPrompts: [] },
    }, { allowRepairs: true })

    const replacements = validated.filter((question) => question.qualityStatus === 'rejected')
    expect(replacements).toHaveLength(8)
    expect(replacements.map((question) => question.replacementDifficulty).sort()).toEqual([2, 2, 3, 3, 4, 4, 5, 5])
    expect(validated.filter((question) => question.qualityStatus === 'validated')).toHaveLength(2)
  })

  it('rejects the reported ne before a vowel and exact history repeats', () => {
    const invalid = [{
      id: 'q1', type: 'multiple-choice', prompt: 'Je ___ aime pas le français.', options: ['ne', "n'", 'pas', 'non'],
      answer: 'ne', acceptableAnswers: [], explanation: '元音前应发生省音。', conceptKey: 'negation', difficulty: 1,
    }]
    expect(() => validateExerciseQuestions(invalid, { learnerContext: { targetQuestionCount: 1, recentFingerprints: [], recentPrompts: [] } })).toThrow(/省音/)

    const valid = [{
      ...invalid[0], prompt: 'Je ___ parle pas français.', answer: 'ne', explanation: '在辅音 p 前使用 ne。',
    }]
    const first = validateExerciseQuestions(valid, { learnerContext: { targetQuestionCount: 1, recentFingerprints: [], recentPrompts: [] } })
    expect(() => validateExerciseQuestions(structuredClone(valid), { learnerContext: { targetQuestionCount: 1, recentFingerprints: [first[0].fingerprint], recentPrompts: [] } })).toThrow(/历史题目重复/)
  })

  it('disables thinking for JSON output and retries one intermittent empty response', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '' } }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"summary":"完成","strengths":[],"priorities":[],"corrections":[],"nextStep":"继续"}' } }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestDeepSeekJson('writing', { body: 'Bonjour' }, 'deepseek-v4-pro')).resolves.toMatchObject({
      model: 'deepseek-v4-pro', data: { summary: '完成' },
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    for (const call of fetchMock.mock.calls.slice(1)) {
      const init = call[1] ?? {}
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}')
      expect(body).toMatchObject({
        model: 'deepseek-v4-pro', response_format: { type: 'json_object' }, thinking: { type: 'disabled' }, stream: false,
      })
    }
  })

  it('retries a transient 503 before returning structured content', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response('service busy', { status: 503, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"summary":"完成","strengths":[],"priorities":[],"corrections":[],"nextStep":"继续"}' } }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestDeepSeekJson('writing', { body: 'Bonjour' }, 'deepseek-v4-pro')).resolves.toMatchObject({
      data: { summary: '完成' },
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('sends once with retries: false (AI 对话), even on a transient 503 or a network error', async () => {
    const busy = vi.fn(() => Promise.resolve(new Response('service busy', { status: 503, headers: { 'Retry-After': '0' } })))
    vi.stubGlobal('fetch', busy)
    await expect(deepSeekFetch('/chat/completions', { key: 'test-key-with-more-than-twenty-characters' }, { method: 'POST', body: '{}', retries: false })).rejects.toThrow(/503/)
    expect(busy).toHaveBeenCalledTimes(1)
    const offline = vi.fn(() => Promise.reject(new TypeError('fetch failed')))
    vi.stubGlobal('fetch', offline)
    await expect(deepSeekFetch('/chat/completions', { key: 'test-key-with-more-than-twenty-characters' }, { method: 'POST', body: '{}', retries: false })).rejects.toThrow(/网络请求失败/)
    expect(offline).toHaveBeenCalledTimes(1)
  })
  it('stops after two retries and does not retry a non-transient 400', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const unavailable = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockImplementation(() => Promise.resolve(new Response('service busy', { status: 503, headers: { 'Retry-After': '0' } })))
    vi.stubGlobal('fetch', unavailable)
    await expect(requestDeepSeekJson('writing', { body: 'Bonjour' }, 'deepseek-v4-pro')).rejects.toThrow(/503，已重试 2 次/)
    expect(unavailable).toHaveBeenCalledTimes(4)

    const invalid = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response('invalid request', { status: 400 }))
    vi.stubGlobal('fetch', invalid)
    await expect(requestDeepSeekJson('writing', { body: 'Bonjour' }, 'deepseek-v4-pro')).rejects.toThrow(/400/)
    expect(invalid).toHaveBeenCalledTimes(2)
  })

  it('mentions JSON in every structured exercise completion prompt', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const question = {
      id: 'q1', type: 'multiple-choice', prompt: 'Je ___ étudiant.', options: ['suis', 'es', 'est', 'êtes'],
      answer: 'suis', acceptableAnswers: [], explanation: '主语 Je 与 suis 搭配。', conceptKey: 'etre-present', difficulty: 1,
    }
    const draft = { title: '现在时练习', instructions: '选择正确形式。', questions: [question] }
    const reviewed = { questions: [question] }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(draft) } }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reviewed) } }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestDeepSeekJson('exercise', {
      learnerContext: { targetQuestionCount: 1, recentFingerprints: [], recentPrompts: [] },
    }, 'deepseek-v4-flash')).resolves.toMatchObject({ model: 'deepseek-v4-flash', reviewModel: 'deepseek-v4-pro' })

    for (const call of fetchMock.mock.calls.slice(1)) {
      const init = call[1] ?? {}
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}')
      const prompt = body.messages.map((message) => message.content).join('\n')
      expect(body.response_format).toEqual({ type: 'json_object' })
      expect(prompt).toMatch(/json/i)
    }
  })

  it('repairs only the slots needed to restore the requested type plan', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const choice = { id: 'q1', type: 'multiple-choice', prompt: 'Je ___ étudiant.', options: ['suis', 'es', 'est', 'êtes'], answer: 'suis', acceptableAnswers: [], explanation: '主语 je 搭配 suis。', conceptKey: 'etre', difficulty: 1 }
    const rejected = {
      questions: [
        choice,
        { ...choice, id: 'q2', prompt: 'Nous ___ à Lyon.', options: ['habitons', 'habitez', 'habitent', 'habite'], answer: 'habitons' },
        { ...choice, id: 'q3', prompt: 'Tu ___ français.', options: ['parles', 'parle', 'parlons', 'parlez'], answer: 'parles' },
      ],
    }
    const repaired = {
      questions: [
        choice,
        { ...choice, id: 'q2', type: 'fill-blank', prompt: 'Nous ___ à Lyon.（habiter）', options: [], answer: 'habitons', explanation: 'nous 的现在时词尾是 -ons。', conceptKey: 'present', difficulty: 2 },
        { ...choice, id: 'q3', type: 'rewrite', prompt: '改为否定句：Tu parles français.', options: [], answer: 'Tu ne parles pas français.', explanation: 'ne 和 pas 包围变位动词。', conceptKey: 'negation', difficulty: 3 },
      ],
    }
    const draft = { title: '混合练习', instructions: '逐题作答。', ...rejected }
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion(draft))
      .mockResolvedValueOnce(completion(rejected))
      .mockResolvedValueOnce(completion({ questions: repaired.questions.slice(1) }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await requestDeepSeekJson('exercise', {
      learnerContext: { targetQuestionCount: 3, recentFingerprints: [], recentPrompts: [] },
    }, 'deepseek-v4-flash')

    expect(result.data.questions.map((question) => question.type)).toEqual(['multiple-choice', 'fill-blank', 'rewrite'])
    expect(result.data.questions[0]).toMatchObject(choice)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    const repairBody = JSON.parse(fetchMock.mock.calls[3][1].body)
    expect(repairBody.messages[1].content).toMatch(/题型配额需要/)
    expect(repairBody.messages.map((message) => message.content).join('\n')).toMatch(/json/i)
  })

  it('replaces only conflicting questions and preserves the accepted review', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const choice = { id: 'q1', type: 'multiple-choice', prompt: 'Je ___ étudiant.', options: ['suis', 'es', 'est', 'êtes'], answer: 'suis', acceptableAnswers: [], explanation: '主语 je 搭配 suis。', conceptKey: 'etre', difficulty: 1 }
    const fill = { id: 'q2', type: 'fill-blank', prompt: 'Nous ___ à Lyon.（habiter）', options: [], answer: 'habitons', acceptableAnswers: [], explanation: 'nous 的现在时词尾是 -ons。', conceptKey: 'present', difficulty: 2 }
    const conflict = { id: 'q3', type: 'rewrite', prompt: '改为否定句：Dans cette situation, Camille prend toujours le métro le dimanche.', options: [], answer: 'Dans cette situation, Camille ne prend pas toujours le métro le dimanche.', acceptableAnswers: [], explanation: 'ne 和 pas 包围变位动词。', conceptKey: 'negation', difficulty: 3 }
    const replacement = { ...conflict, prompt: '用 ne…jamais 改写：Le samedi, Hugo prend parfois le bus pour aller au marché.', answer: 'Le samedi, Hugo ne prend jamais le bus pour aller au marché.', explanation: 'ne…jamais 表示从不，并包围变位动词 prend。' }
    const reviewed = { questions: [choice, fill, conflict] }
    const draft = { title: '混合练习', instructions: '逐题作答。', ...reviewed }
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion(draft))
      .mockResolvedValueOnce(completion(reviewed))
      .mockResolvedValueOnce(completion({ questions: [replacement] }))
    vi.stubGlobal('fetch', fetchMock)

    const onProgress = vi.fn()
    const result = await requestDeepSeekJson('exercise', {
      learnerContext: {
        targetQuestionCount: 3,
        recentFingerprints: [],
        recentPrompts: ['请改写为否定句：Dans cette situation, Camille prend toujours le métro le dimanche.'],
      },
    }, 'deepseek-v4-flash', { onProgress })

    expect(result.data.questions[0]).toMatchObject(choice)
    expect(result.data.questions[1]).toMatchObject(fill)
    expect(result.data.questions[2]).toMatchObject({ id: 'q3', prompt: replacement.prompt, qualityStatus: 'validated' })
    expect(result.recovery).toEqual({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(onProgress.mock.calls.map(([progress]) => progress.stage).filter(Boolean)).toEqual(['generating', 'reviewing', 'repairing'])
    expect(onProgress.mock.calls.filter(([progress]) => progress.stage).every(([progress]) => progress.completedQuestions === 0)).toBe(true)
    const targetedBody = JSON.parse(fetchMock.mock.calls[3][1].body)
    expect(targetedBody.messages[0].content).toMatch(/禁止改写或返回其他合格题/)
    const targetedPayload = JSON.parse(targetedBody.messages[1].content.split('\n').at(-1))
    expect(targetedPayload.rejectedQuestions).toHaveLength(1)
    expect(targetedPayload.protectedQuestions.map((question) => question.id)).toEqual(['q1', 'q2'])
  })

  it('splits a large targeted repair into bounded batches', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const types = ['multiple-choice', 'fill-blank', 'rewrite']
    const reviewedQuestions = Array.from({ length: 9 }, (_, index) => {
      const number = index + 1
      const type = types[index % types.length]
      const common = {
        id: `q${number}`,
        type,
        answer: `forme${number}`,
        acceptableAnswers: [],
        explanation: `中文解释：第 ${number} 题。`,
        conceptKey: `concept-${number}`,
        difficulty: (index % 5) + 1,
      }
      if (type === 'multiple-choice') return { ...common, prompt: `Repère ${number} : Camille ___ forme${number}.`, options: [`forme${number}`, `erreur-a-${number}`, `erreur-b-${number}`, `erreur-c-${number}`] }
      if (type === 'fill-blank') return { ...common, prompt: `Repère ${number} : Camille ___ notion${number}.`, options: [] }
      return { ...common, prompt: `改写句子：Camille décrit le repère ${number}.`, options: [] }
    })
    const replacements = reviewedQuestions.map((question, index) => {
      const number = index + 1
      if (question.type === 'multiple-choice') return { ...question, prompt: `Contexte neuf ${number} : Hugo ___ solution${number}.` }
      if (question.type === 'fill-blank') return { ...question, prompt: `Contexte neuf ${number} : Hugo ___ réponse${number}.` }
      return { ...question, prompt: `换一种方式表达：Hugo explique ${['son atelier', 'ce voyage', 'le dossier'][Math.floor(index / 3)]}.` }
    })
    const reviewed = { questions: reviewedQuestions }
    const draft = { title: '批量修复', instructions: '逐题作答。', ...reviewed }
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion(draft))
      .mockResolvedValueOnce(completion(reviewed))
      .mockResolvedValueOnce(completion({ questions: replacements.slice(0, 8) }))
      .mockResolvedValueOnce(completion({ questions: replacements.slice(8) }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await requestDeepSeekJson('exercise', {
      learnerContext: {
        targetQuestionCount: 9,
        recentFingerprints: [],
        recentPrompts: reviewedQuestions.map((question) => question.prompt),
      },
    }, 'deepseek-v4-flash')

    expect(result.data.questions.map((question) => question.prompt)).toEqual(replacements.map((question) => question.prompt))
    expect(result.recovery).toEqual({ repairAttempts: 1, repairedQuestionCount: 9, localReplacementRequired: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(5)
    const firstBatch = JSON.parse(JSON.parse(fetchMock.mock.calls[3][1].body).messages[1].content.split('\n').at(-1))
    const secondBatch = JSON.parse(JSON.parse(fetchMock.mock.calls[4][1].body).messages[1].content.split('\n').at(-1))
    expect(firstBatch.rejectedQuestions).toHaveLength(8)
    expect(secondBatch.rejectedQuestions).toHaveLength(1)
  })

  it('returns only unresolved conflict slots for local replacement after targeted retries', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const choice = { id: 'q1', type: 'multiple-choice', prompt: 'Je ___ étudiant.', options: ['suis', 'es', 'est', 'êtes'], answer: 'suis', acceptableAnswers: [], explanation: '主语 je 搭配 suis。', conceptKey: 'etre', difficulty: 1 }
    const fill = { id: 'q2', type: 'fill-blank', prompt: 'Nous ___ à Lyon.（habiter）', options: [], answer: 'habitons', acceptableAnswers: [], explanation: 'nous 的现在时词尾是 -ons。', conceptKey: 'present', difficulty: 2 }
    const conflict = { id: 'q3', type: 'rewrite', prompt: '改为否定句：Camille prend toujours le métro avec ses collègues le dimanche.', options: [], answer: 'Camille ne prend pas toujours le métro avec ses collègues le dimanche.', acceptableAnswers: [], explanation: 'ne 和 pas 包围变位动词。', conceptKey: 'negation', difficulty: 3 }
    const reviewed = { questions: [choice, fill, conflict] }
    const draft = { title: '混合练习', instructions: '逐题作答。', ...reviewed }
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion(draft))
      .mockResolvedValueOnce(completion(reviewed))
      .mockImplementation(() => Promise.resolve(completion({ questions: [conflict] })))
    vi.stubGlobal('fetch', fetchMock)

    const result = await requestDeepSeekJson('exercise', {
      learnerContext: {
        targetQuestionCount: 3,
        recentFingerprints: [],
        recentPrompts: ['请改写为否定句：Camille prend toujours le métro avec ses collègues le dimanche.'],
      },
    }, 'deepseek-v4-flash')

    expect(result.data.questions.map((question) => question.qualityStatus)).toEqual(['validated', 'validated', 'rejected'])
    expect(result.recovery).toEqual({ repairAttempts: 3, repairedQuestionCount: 0, localReplacementRequired: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it('repairs a structurally invalid question without rewriting accepted questions', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const invalidChoice = { id: 'q1', type: 'multiple-choice', prompt: 'Choisissez la bonne réponse.', options: ['suis', 'es', 'est', 'êtes'], answer: 'suis', acceptableAnswers: [], explanation: '主语 je 搭配 suis。', conceptKey: 'etre', difficulty: 1 }
    const repairedChoice = { ...invalidChoice, prompt: 'Je ___ étudiant.' }
    const invalidFill = { id: 'q2', type: 'fill-blank', prompt: 'Conjuguez habiter avec nous à Lyon.', options: [], answer: 'habitons', acceptableAnswers: [], explanation: 'nous 的词尾是 -ons。', conceptKey: 'present', difficulty: 2 }
    const repairedFill = { ...invalidFill, prompt: 'Nous ___ à Lyon.（habiter）' }
    const rewrite = { id: 'q3', type: 'rewrite', prompt: '改为否定句：Tu parles français.', options: [], answer: 'Tu ne parles pas français.', acceptableAnswers: [], explanation: 'ne 和 pas 包围变位动词。', conceptKey: 'negation', difficulty: 3 }
    const reviewed = { questions: [invalidChoice, invalidFill, rewrite] }
    const draft = { title: '混合练习', instructions: '逐题作答。', ...reviewed }
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion(draft))
      .mockResolvedValueOnce(completion(reviewed))
      .mockResolvedValueOnce(completion({ questions: [repairedChoice, repairedFill] }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await requestDeepSeekJson('exercise', {
      learnerContext: { targetQuestionCount: 3, recentFingerprints: [], recentPrompts: [] },
    }, 'deepseek-v4-flash')

    expect(result.data.questions[0]).toMatchObject({ id: 'q1', prompt: repairedChoice.prompt, qualityStatus: 'validated' })
    expect(result.data.questions[1]).toMatchObject({ id: 'q2', prompt: repairedFill.prompt, qualityStatus: 'validated' })
    expect(result.data.questions[2]).toMatchObject(rewrite)
    expect(result.recovery).toEqual({ repairAttempts: 1, repairedQuestionCount: 2, localReplacementRequired: 0 })
    const repairBody = JSON.parse(fetchMock.mock.calls[3][1].body)
    expect(repairBody.messages[1].content).toMatch(/第 1 题不是单空格语境选择题/)
    expect(JSON.parse(repairBody.messages[1].content.split('\n').at(-1)).protectedQuestions.map((question) => question.id)).toEqual(['q3'])
  })

  it('fills a short Pro review with targeted questions instead of discarding the accepted review', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const choice = { id: 'q1', type: 'multiple-choice', prompt: 'Je ___ étudiant.', options: ['suis', 'es', 'est', 'êtes'], answer: 'suis', acceptableAnswers: [], explanation: '主语 je 搭配 suis。', conceptKey: 'etre', difficulty: 1 }
    const fill = { id: 'q2', type: 'fill-blank', prompt: 'Nous ___ à Lyon.（habiter）', options: [], answer: 'habitons', acceptableAnswers: [], explanation: 'nous 的词尾是 -ons。', conceptKey: 'present', difficulty: 2 }
    const missing = { id: 'repair-slot-3', type: 'rewrite', prompt: '改为否定句：Tu parles français.', options: [], answer: 'Tu ne parles pas français.', acceptableAnswers: [], explanation: 'ne 和 pas 包围变位动词。', conceptKey: 'negation', difficulty: 3 }
    const reviewed = { questions: [choice, fill] }
    const draft = { title: '混合练习', instructions: '逐题作答。', questions: [choice, fill, missing] }
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion(draft))
      .mockResolvedValueOnce(completion(reviewed))
      .mockResolvedValueOnce(completion({ questions: [missing] }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await requestDeepSeekJson('exercise', {
      learnerContext: { targetQuestionCount: 3, recentFingerprints: [], recentPrompts: [] },
    }, 'deepseek-v4-flash')

    expect(result.data.questions).toHaveLength(3)
    expect(result.data.questions[0]).toMatchObject(choice)
    expect(result.data.questions[1]).toMatchObject(fill)
    expect(result.data.questions[2]).toMatchObject({ id: 'repair-slot-3', prompt: missing.prompt, qualityStatus: 'validated' })
    expect(result.recovery).toEqual({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    const repairBody = JSON.parse(fetchMock.mock.calls[3][1].body)
    expect(repairBody.messages[1].content).toMatch(/只返回 2\/3 题/)
    expect(JSON.parse(repairBody.messages[1].content.split('\n').at(-1)).protectedQuestions.map((question) => question.id)).toEqual(['q1', 'q2'])
  })

  it('exposes a persistently malformed slot for local replacement instead of rejecting the set', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const invalidChoice = { id: 'q1', type: 'multiple-choice', prompt: 'Choisissez la bonne réponse.', options: ['suis', 'es', 'est', 'êtes'], answer: 'suis', acceptableAnswers: [], explanation: '主语 je 搭配 suis。', conceptKey: 'etre', difficulty: 1 }
    const fill = { id: 'q2', type: 'fill-blank', prompt: 'Nous ___ à Lyon.（habiter）', options: [], answer: 'habitons', acceptableAnswers: [], explanation: 'nous 的词尾是 -ons。', conceptKey: 'present', difficulty: 2 }
    const rewrite = { id: 'q3', type: 'rewrite', prompt: '改为否定句：Tu parles français.', options: [], answer: 'Tu ne parles pas français.', acceptableAnswers: [], explanation: 'ne 和 pas 包围变位动词。', conceptKey: 'negation', difficulty: 3 }
    const reviewed = { questions: [invalidChoice, fill, rewrite] }
    const draft = { title: '混合练习', instructions: '逐题作答。', ...reviewed }
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion(draft))
      .mockResolvedValueOnce(completion(reviewed))
      .mockImplementation(() => Promise.resolve(completion({ questions: [invalidChoice] })))
    vi.stubGlobal('fetch', fetchMock)

    const result = await requestDeepSeekJson('exercise', {
      learnerContext: { targetQuestionCount: 3, recentFingerprints: [], recentPrompts: [] },
    }, 'deepseek-v4-flash')

    expect(result.data.questions.map((question) => question.qualityStatus)).toEqual(['rejected', 'validated', 'validated'])
    expect(result.data.questions[0]).toMatchObject({ replacementType: 'multiple-choice', replacementDifficulty: 1 })
    expect(result.recovery).toEqual({ repairAttempts: 3, repairedQuestionCount: 0, localReplacementRequired: 1 })
  })

  it.each([50, 75])('builds %i questions in reviewed batches and stops after cancellation without starting the next batch', async (targetCount) => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const types = ['multiple-choice', 'fill-blank', 'rewrite']
    const makeBatch = (offset) => {
      const questions = Array.from({ length: 25 }, (_, index) => {
        const number = offset + index + 1
        const type = types[(offset + index) % types.length]
        const common = {
          id: `q${number}`,
          type,
          answer: `forme${number}`,
          acceptableAnswers: [],
          explanation: `中文解释：第 ${number} 题符合本批指定难度。`,
          conceptKey: `concept-${number}`,
          difficulty: (offset + index) % 2 === 0 ? 3 : 4,
        }
        if (type === 'multiple-choice') return { ...common, prompt: `Situation ${number} : Camille ___ terme${number}.`, options: [`forme${number}`, `erreur${number}`, `autre${number}`, `variante${number}`] }
        if (type === 'fill-blank') return { ...common, prompt: `Phrase ${number} : Camille ___ notion${number}.`, options: [] }
        return { ...common, prompt: `Transformation ${number} : réécrivez la phrase cible${number}.`, options: [] }
      })
      return { title: `批次 ${offset / 25 + 1}`, instructions: '逐题作答。', questions }
    }
    const firstBatch = makeBatch(0)
    const secondBatch = makeBatch(25)
    const thirdBatch = makeBatch(50)
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const models = () => new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(models())
      .mockResolvedValueOnce(completion(firstBatch))
      .mockResolvedValueOnce(completion({ questions: firstBatch.questions }))
      .mockResolvedValueOnce(models())
      .mockResolvedValueOnce(completion(secondBatch))
      .mockResolvedValueOnce(completion({ questions: secondBatch.questions }))
    if (targetCount === 75) fetchMock.mockResolvedValueOnce(models()).mockResolvedValueOnce(completion(thirdBatch)).mockResolvedValueOnce(completion({ questions: thirdBatch.questions }))
    vi.stubGlobal('fetch', fetchMock)
    const onProgress = vi.fn()

    const result = await requestDeepSeekJson('exercise', {
      level: 'B1',
      learnerContext: { targetQuestionCount: targetCount, recentFingerprints: [], recentPrompts: [] },
    }, 'deepseek-v4-flash', { onProgress })

    expect(result.data.questions).toHaveLength(targetCount)
    expect(new Set(result.data.questions.map((question) => question.id)).size).toBe(targetCount)
    expect(Object.fromEntries(types.map((type) => [type, result.data.questions.filter((question) => question.type === type).length]))).toEqual({
      'multiple-choice': Math.ceil(targetCount / 3), 'fill-blank': Math.floor((targetCount + 1) / 3), rewrite: Math.floor(targetCount / 3),
    })
    expect(result.data.questions.filter((question) => question.difficulty === 3)).toHaveLength(Math.ceil(targetCount / 2))
    expect(result.data.questions.filter((question) => question.difficulty === 4)).toHaveLength(Math.floor(targetCount / 2))
    expect(result.data.instructions).toContain(`共 ${targetCount} 题`)
    expect(fetchMock).toHaveBeenCalledTimes(targetCount / 25 * 3)
    expect(onProgress).toHaveBeenLastCalledWith({ completedQuestions: targetCount, totalQuestions: targetCount, batchIndex: targetCount / 25, batchCount: targetCount / 25 })

    const secondDraftBody = JSON.parse(fetchMock.mock.calls[4][1].body)
    const secondContext = JSON.parse(secondDraftBody.messages[1].content.split('\n').at(-1)).learnerContext
    expect(secondContext).toMatchObject({
      targetQuestionCount: 25,
      totalQuestionCount: targetCount,
      batchIndex: 2,
      batchCount: targetCount / 25,
      questionTypePlan: { 'multiple-choice': 8, 'fill-blank': 9, rewrite: 8 },
      difficultyPlan: { 3: 12, 4: 13 },
    })
    expect(secondContext.recentFingerprints).toHaveLength(25)
    const controller = new AbortController()
    fetchMock.mockReset().mockResolvedValueOnce(models()).mockResolvedValueOnce(completion(firstBatch)).mockResolvedValueOnce(completion({ questions: firstBatch.questions }))
    await expect(requestDeepSeekJson('exercise', { level: 'B1', learnerContext: { targetQuestionCount: targetCount, recentFingerprints: [], recentPrompts: [] } }, 'deepseek-v4-flash', {
      signal: controller.signal,
      onProgress: (progress) => { if (progress.completedQuestions === 25) controller.abort() },
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })


  it.each(['reviewing', 'repairing'])('cancels at the %s boundary before its upstream request', async (cancelStage) => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const invalid = { title: '练习', instructions: '作答。', questions: [] }
    const completion = () => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(invalid) } }] }), { status: 200 })
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 })).mockImplementation(() => Promise.resolve(completion()))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    const stages = []
    await expect(requestDeepSeekJson('exercise', { learnerContext: { targetQuestionCount: 3 } }, 'deepseek-v4-flash', {
      signal: controller.signal,
      onProgress: (progress) => { if (progress.stage) stages.push(progress.stage); if (progress.stage === cancelStage) controller.abort() },
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(stages).toEqual(cancelStage === 'reviewing' ? ['generating', 'reviewing'] : ['generating', 'reviewing', 'repairing'])
    expect(fetchMock).toHaveBeenCalledTimes(cancelStage === 'reviewing' ? 2 : 3)
  })

  it('aborts the active upstream fetch rather than only hiding generation progress', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const controller = new AbortController()
    const fetchMock = vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason))
      controller.abort()
    }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestDeepSeekJson('exercise', { learnerContext: { targetQuestionCount: 75 } }, 'deepseek-v4-flash', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true)
  })

  it('reports the finish reason after two empty responses', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: null } }] }), { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestDeepSeekJson('writing', { body: 'Bonjour' }, 'deepseek-v4-pro')).rejects.toThrow(/连续返回空内容.*length/)
  })

  it('repairs a Pro response whose explanatory fields are not Chinese before returning it', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const french = { summary: 'Bon début', strengths: ['Structure claire'], priorities: ['Accord'], corrections: [{ original: 'je suis allé', suggestion: 'je suis allée', reason: 'Accord avec le sujet' }], nextStep: 'Réviser' }
    const chinese = { summary: '开头清楚。', strengths: ['结构清晰。'], priorities: ['优先检查性数配合。'], corrections: [{ original: 'je suis allé', suggestion: 'je suis allée', reason: '过去分词需要与阴性主语配合。' }], nextStep: '先完成这一处修改。' }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(french) } }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(chinese) } }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestDeepSeekJson('writing', { body: 'Je suis allé.' }, 'deepseek-v4-pro')).resolves.toMatchObject({ data: { summary: '开头清楚。' } })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const request = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(request.messages[0].content).toMatch(/original 必须逐字来自正文/)
    expect(request.messages[0].content).toMatch(/不得重叠|不能与原文相同/)
  })
})

describe('evidence-backed teaching contracts', () => {
  const fill = { id: 'q1', type: 'fill-blank', prompt: 'Hier, je ___ (se lever) à sept heures et je suis parti au travail.', options: [], answer: 'me suis levé', acceptableAnswers: ['me suis levé', 'me suis levée'], explanation: '此处 se lever 的过去分词与叙述者配合。', conceptKey: 'passe-compose', difficulty: 3 }
  const context = { targetQuestionCount: 1, questionTypePlan: { 'multiple-choice': 0, 'fill-blank': 1, rewrite: 0 }, difficultyPlan: { 3: 1 } }
  const validate = (question, extra = {}) => validateExerciseQuestions([structuredClone(question)], { ...extra, learnerContext: { ...context, ...extra.learnerContext } })
  const lesson = { concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], learnerContext: { scope: 'unit' } }

  it('rejects the actual fixed masculine continuation with a feminine blank alternative', () => {
    expect(() => validate(fill)).toThrow(/性别配合矛盾/)
    expect(() => validate({ ...fill, acceptableAnswers: ['me suis levé'] })).not.toThrow()
    expect(() => validate({ ...fill, prompt: fill.prompt.replace('parti', 'partie'), answer: 'me suis levée', acceptableAnswers: ['me suis levée'] })).not.toThrow()
    expect(() => validate({ ...fill, prompt: fill.prompt.replace('je suis parti au travail', "j’ai pris le bus") })).not.toThrow()
  })

  it.each(['plus-que-parfait-先时性', 'plus-que-parfait-antériorité', 'conditionnel-passé-hypothèse', 'conditionnel-passé-悔恨'])('rejects %s as the assessed target of a PC/IMP unit, without banning background tenses', (conceptKey) => {
    const question = { ...fill, prompt: 'Selon la consigne, il ___ ce film.', answer: 'avait vu', acceptableAnswers: [], conceptKey }
    expect(() => validate(question, lesson)).toThrow(/主考点超出本课/)
    expect(() => validate(question, { ...lesson, learnerContext: { scope: 'level' } })).not.toThrow()
    expect(() => validate(question, { ...lesson, concepts: [...lesson.concepts, '愈过去时', '条件式过去时'] })).not.toThrow()
    expect(() => validate({ ...question, prompt: 'Elle avait déjà fini ; présentez comme fond de scène : il ___ froid.', answer: 'faisait', conceptKey: 'imparfait-background' }, lesson)).not.toThrow()
  })

  it('requires a viewpoint for bare avant de when only plus-que-parfait is accepted', () => {
    const question = { ...fill, prompt: 'Avant de sortir, il ___ (fermer) toutes les fenêtres.', answer: 'avait fermé', acceptableAnswers: ['avait fermé'], conceptKey: 'plus-que-parfait-先时性' }
    expect(() => validate(question)).toThrow(/缺少明确过去参照/)
    expect(() => validate({ ...question, prompt: '用愈过去时回看准备：Avant de sortir, il ___ (fermer) toutes les fenêtres.' })).not.toThrow()
    expect(() => validate({ ...question, prompt: 'À huit heures, il est sorti. Il ___ (fermer) toutes les fenêtres auparavant.' })).not.toThrow()
    expect(() => validate({ ...question, answer: 'a fermé', acceptableAnswers: ['a fermé'], conceptKey: 'passe-compose' })).not.toThrow()
    expect(() => validate({ ...question, acceptableAnswers: ['avait fermé', 'a fermé'] })).not.toThrow()
  })

  it('rejects actual Q9 surcomposé after full blank substitution despite a passé-composé concept label', () => {
    const question = { ...fill, type: 'multiple-choice', prompt: "Après qu'il ___ fini son discours, tout le monde a applaudi.", answer: 'a eu', acceptableAnswers: ['a eu'], options: ['a eu', 'avait', 'aura', 'eut'], conceptKey: 'passe-compose-achèvement' }
    const mcLesson = { ...lesson, learnerContext: { scope: 'unit', questionTypePlan: { 'multiple-choice': 1, 'fill-blank': 0, rewrite: 0 } } }
    expect(() => validate(question, mcLesson)).toThrow(/passé surcomposé/)
    expect(() => validate({ ...question, prompt: 'Choisissez le passé composé ou l’imparfait : ' + question.prompt, answer: 'a', acceptableAnswers: ['a'], options: ['a', 'avait', 'aura', 'eut'] }, mcLesson)).not.toThrow()
    expect(() => validate(question, { ...mcLesson, concepts: [...lesson.concepts, 'passé surcomposé'] })).not.toThrow()
    expect(() => validate(question, { ...mcLesson, learnerContext: { ...mcLesson.learnerContext, scope: 'level' } })).not.toThrow()
    expect(() => validate({ ...fill, prompt: 'Hier, elle ___ un reçu.', answer: 'a eu', acceptableAnswers: [], conceptKey: 'passe-compose' }, lesson)).not.toThrow()
    expect(() => validate({ ...fill, prompt: "Après qu'il a eu fini, elle ___ la parole. (prendre)", answer: 'a pris', acceptableAnswers: [], conceptKey: 'passe-compose' }, lesson)).not.toThrow()
  })

  const visibleScope = 'Choisissez entre le passé composé et l’imparfait.'
  const completedView = 'Présentez le fait comme un tout achevé'
  const backgroundView = 'Décrivez le fait comme un arrière-plan en cours'
  const choicesLesson = { ...lesson, learnerContext: { scope: 'unit', questionTypePlan: { 'multiple-choice': 1 } } }
  const run4Choices = [
    { ...fill, type: 'multiple-choice', prompt: 'Hier, après le déjeuner, nous ___ une longue discussion sur nos projets de vacances.', options: ['avions', 'avons eu', 'eûmes', 'avons'], answer: 'avons eu', acceptableAnswers: [] },
    { ...fill, type: 'multiple-choice', prompt: 'Elle ___ à Lyon pendant cinq ans avant de s’installer à Marseille.', options: ['a habité', 'habitait', 'habita', 'habite'], answer: 'a habité', acceptableAnswers: [] },
  ]
  it.each(run4Choices)('rejects Run4 $answer without inventing an implicit register or viewpoint', (question) => {
    expect(() => validate(question, choicesLesson)).toThrow(/可见题干/)
    expect(() => validate({ ...question, prompt: `${visibleScope} ${question.prompt}` }, choicesLesson)).toThrow(/叙事视角/)
    // The rejected source stays untouched; no default instruction is appended.
    expect(question.prompt).not.toContain(visibleScope)
    expect(() => validate({ ...question, prompt: `${visibleScope} ${completedView} : ${question.prompt}` }, choicesLesson)).not.toThrow()
    expect(() => validate({ ...question, prompt: `${visibleScope} ${backgroundView} : ${question.prompt}`, answer: question.options.find((option) => ['avions', 'habitait'].includes(option)) }, choicesLesson)).not.toThrow()
    expect(() => validate(question, { ...choicesLesson, learnerContext: { ...choicesLesson.learnerContext, scope: 'level' } })).not.toThrow()
  })

  it('repairs the ambiguous Run4 choice without changing count, slot type, difficulty or model routing', async () => {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const question = run4Choices[0]
    const corrected = { ...question, prompt: `${visibleScope} ${completedView} : L’an dernier, elle ___ à Lyon, puis elle a déménagé à Marseille.`, options: ['a habité', 'habitait', 'habita', 'habite'], answer: 'a habité' }
    const completion = (data) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion({ title: '叙事视角', questions: [question] }))
      .mockResolvedValueOnce(completion({ questions: [question] }))
      .mockResolvedValueOnce(completion({ questions: [corrected] }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await requestDeepSeekJson('exercise', { ...choicesLesson, learnerContext: { ...context, ...choicesLesson.learnerContext } }, 'deepseek-v4-flash')
    expect(result.data.questions).toHaveLength(1)
    expect(result.data.questions[0]).toMatchObject({ id: question.id, type: question.type, difficulty: question.difficulty, answer: corrected.answer })
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    const bodies = fetchMock.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body))
    expect(bodies.map((body) => body.model)).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-pro'])
    expect(bodies[2].messages[1].content).toContain('可见题干')
    for (const body of bodies) expect(body.messages[0].content).toContain('passé simple')
  })

  it('checks only the recorded ambiguity and does not impose a prefix, verb list or auxiliary', () => {
    const source = run4Choices[1]
    expect(() => validate({ ...source, prompt: `在复合过去时与未完成过去时之间选择，整体总结这段经历：${source.prompt}` }, choicesLesson)).not.toThrow()
    expect(() => validate({ ...source, prompt: `在复合过去时与未完成过去时之间选择，描绘当时背景：${source.prompt}`, answer: 'habitait' }, choicesLesson)).not.toThrow()
    expect(() => validate({ ...source, prompt: `Comparez le passé composé et l’imparfait. Racontez le fait comme un tout achevé : ${source.prompt}`, answer: 'habitait' }, choicesLesson)).toThrow(/答案键与可见/)
    expect(() => validate({ ...source, prompt: `${visibleScope} ${completedView} ou ${backgroundView} : ${source.prompt}` }, choicesLesson)).toThrow(/叙事视角歧义/)
    expect(() => validate({ ...source, prompt: `不要整体总结，只在复合过去时与未完成过去时中选择：${source.prompt}` }, choicesLesson)).toThrow(/叙事视角歧义/)
    const other = { ...source, prompt: 'Choisissez le passé composé ou l’imparfait : À cet instant, elle ___ soudain du nom oublié.', options: ['s’est souvenue', 'se souvenait', 'se souvient', 'se souviendra'], answer: 's’est souvenue' }
    expect(() => validate(other, choicesLesson)).not.toThrow()
    const partial = { ...source, prompt: 'PC ou IMP ? Racontez les faits comme un tout achevé : elle ___ fini son travail, puis elle est sortie.', options: ['a', 'avait', 'aura', 'eut'], answer: 'a' }
    expect(() => validate(partial, choicesLesson)).not.toThrow()
    // Passing these local checks does not certify the semantics of arbitrary
    // new questions; the existing generation/review step remains responsible.
  })

  it('requires an explicit viewpoint for actual Q15 without banning childhood habits or bounded PC repetitions', () => {
    const question = { ...fill, prompt: 'Pendant les vacances, nous ___ (aller) à la plage tous les jours.', answer: 'allions', acceptableAnswers: ['allions'], conceptKey: 'imparfait-habitude' }
    expect(() => validate(question, lesson)).toThrow(/题干未限定视角/)
    expect(() => validate({ ...question, prompt: '以未完成过去时展开习惯背景：' + question.prompt }, lesson)).not.toThrow()
    expect(() => validate({ ...question, prompt: "Quand nous étions enfants, pendant les vacances, nous ___ (aller) à la plage tous les jours." }, lesson)).not.toThrow()
    expect(() => validate({ ...question, acceptableAnswers: ['allions', 'sommes allés', 'sommes allées'] }, lesson)).not.toThrow()
    expect(() => validate({ ...question, prompt: "Quand j'étais petit, j’___ (aller) chez ma grand-mère tous les jours.", answer: 'allais', acceptableAnswers: ['allais'] }, lesson)).not.toThrow()
  })

  const holiday = { ...fill, prompt: 'Pendant les vacances, tous les jours, nous ___ à la plage.', answer: 'allions', acceptableAnswers: [], conceptKey: '未完成过去时深化' }
  it.each([
    'Choisissez la forme correcte du passé (passé composé ou imparfait)',
    'Choisissez entre le passé composé et l’imparfait',
    '请在复合过去时与未完成过去时之间选择',
    'Observez le mot imparfait dans le titre',
    'Ne complétez pas à l’imparfait',
    '不要用未完成过去时',
    '不要用未完成过去时展开习惯背景',
  ])('does not confuse a tense mention or negated instruction with a selected view: %s', (instruction) => {
    expect(() => validate({ ...holiday, prompt: `${instruction} : « ${holiday.prompt} »` }, lesson)).toThrow(/题干未限定视角/)
  })

  it.each([
    'Complétez à l’imparfait',
    'Conjuguez le verbe à l’imparfait',
    'Utilisez l’imparfait pour décrire une habitude',
    '请用未完成过去时填写',
    'Comparez le passé composé et l’imparfait. Complétez à l’imparfait',
  ])('retains an affirmative tense instruction for the recorded repetition: %s', (instruction) => {
    expect(() => validate({ ...holiday, prompt: `${instruction} : « ${holiday.prompt} »` }, lesson)).not.toThrow()
  })

  it('does not use the explanation or text inside quotation marks as an instruction', () => {
    expect(() => validate({ ...holiday, explanation: '请用未完成过去时展开背景。' }, lesson)).toThrow(/题干未限定视角/)
    expect(() => validate({ ...holiday, prompt: `Choisissez la forme correcte : « Complétez à l’imparfait. ${holiday.prompt} »` }, lesson)).toThrow(/题干未限定视角/)
  })

  it.each([
    ['Choisissez le passé composé', 'a habité'],
    ['Complétez à l’imparfait', 'habitait'],
    ['请用复合过去时填写', 'a habité'],
    ['请用未完成过去时填写', 'habitait'],
  ])('accepts one explicitly requested tense without requiring both names: %s', (instruction, answer) => {
    const question = { ...run4Choices[1], prompt: `${instruction} : ${run4Choices[1].prompt}`, answer }
    expect(() => validate(question, choicesLesson)).not.toThrow()
    expect(() => validate({ ...question, answer: answer === 'habitait' ? 'a habité' : 'habitait' }, choicesLesson)).toThrow(/答案键与可见/)
  })

  it('repairs the real comparison-prefix bypass before returning the choice', async () => {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const question = { ...holiday, type: 'multiple-choice', prompt: `Choisissez la forme correcte du passé (passé composé ou imparfait) : « ${holiday.prompt} »`, options: ['allions', 'sommes allés', 'allons', 'irons'] }
    const corrected = { ...question, prompt: `Complétez à l’imparfait pour décrire une habitude : « ${holiday.prompt} »` }
    const completion = (data) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion({ title: '固定样本', questions: [question] }))
      .mockResolvedValueOnce(completion({ questions: [question] }))
      .mockResolvedValueOnce(completion({ questions: [corrected] }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await requestDeepSeekJson('exercise', { ...choicesLesson, learnerContext: { ...context, ...choicesLesson.learnerContext } }, 'deepseek-v4-flash')
    expect(result.data.questions[0]).toMatchObject({ id: question.id, type: question.type, difficulty: question.difficulty, prompt: corrected.prompt })
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    const bodies = fetchMock.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body))
    expect(bodies[2].messages[1].content).toContain('题干未限定视角')
    expect(bodies.map((body) => body.model)).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-pro'])
  })

  it.each([
    ["Il a dit qu'il ___ (déjà voir) ce film.", 'avait déjà vu'],
    ['Il ___ déjà vu ce film.', 'avait'],
    ['Il avait déjà ___ ce film.', 'vu'],
    ['Elle ___ (arriver) avant midi.', 'était arrivée'],
    ['Il a expliqué qu’il ___ (courir) dix kilomètres avant le petit déjeuner.', 'avait couru'],
    ['Il a expliqué qu’il ___ (comprendre) la consigne avant de commencer.', 'avait très bien compris'],
    ['Elle a expliqué qu’elle ___ (se souvenir) de cette adresse avant notre appel.', 's’était souvenue'],
    ['Nous avons dit que nous nous ___ (se souvenir) de cette adresse.', 'étions souvenus'],
    ['Il ___ très bien compris la consigne.', 'avait'],
    ['Il avait très bien ___ la consigne.', 'compris'],
    ['Elle ___ (parcourir) tout le livre avant notre appel.', 'avait parcouru'],
    ['Elle ___ (courir) avant notre appel.', 'avait vraiment très souvent couru'],
  ])('checks the constructed PQP predicate despite a false concept label: %s', (prompt, answer) => {
    const question = { ...fill, prompt, answer, acceptableAnswers: [], conceptKey: '复合过去时深化' }
    expect(() => validate(question, lesson)).toThrow(/完整答案构造了愈过去时/)
    expect(() => validate(question, { ...lesson, learnerContext: { scope: 'level' } })).not.toThrow()
    expect(() => validate(question, { ...lesson, concepts: [...lesson.concepts, '愈过去时'] })).not.toThrow()
  })

  it.each([
    ['Elle ___ une idée.', 'avait'],
    ['Elle ___ une idée.', 'avait déjà'],
    ['Elle ___ une idée.', 'avait aussi'],
    ['Elle ___ (être) fatiguée.', 'était'],
    ['Le ciel ___ (être) couvert.', 'était'],
    ['La porte ___ (être) fermée chaque soir par le gardien.', 'était'],
    ['Nous ___ (être) fatigués.', 'étions'],
    ['Il ___ (courir) dix kilomètres hier.', 'a couru'],
    ['Elle ___ (avoir) très peu de temps.', 'avait'],
    ['Elle avait déjà vu ce film quand Paul ___.', 'est arrivé'],
  ])('does not classify a noun, état adjective or unchanged background as a PQP target: %s', (prompt, answer) => {
    expect(() => validate({ ...fill, prompt, answer, acceptableAnswers: [], conceptKey: '复合过去时深化' }, lesson)).not.toThrow()
  })

  it('checks explicit requested tense, while reading rewrite answers instead of their erroneous source', () => {
    const rewriteLesson = { ...lesson, learnerContext: { scope: 'unit', questionTypePlan: { rewrite: 1 } } }
    const question = { ...fill, type: 'rewrite', prompt: "Réécrivez au plus-que-parfait : J'ai terminé mon rapport avant de partir.", answer: "J'avais terminé mon rapport avant de partir.", acceptableAnswers: [], conceptKey: '复合过去时深化' }
    expect(() => validate(question, rewriteLesson)).toThrow(/主考指令明确要求/)
    expect(() => validate({ ...question, prompt: '请改写为愈过去时：Elle a préparé le dîner.', answer: 'Elle avait préparé le dîner.' }, rewriteLesson)).toThrow(/主考指令明确要求/)
    expect(() => validate({ ...question, prompt: '用复合过去时代替愈过去时：Elle avait préparé le dîner.', answer: 'Elle a préparé le dîner.' }, rewriteLesson)).not.toThrow()
    expect(() => validate({ ...question, prompt: 'Corrigez seulement le dernier verbe : Elle avait déjà vu ce film quand Paul arrive.', answer: 'Elle avait déjà vu ce film quand Paul est arrivé.' }, rewriteLesson)).not.toThrow()
    expect(() => validate({ ...question, prompt: "Corrigez l’élision : Je allais à Lyon.", answer: "J'allais à Lyon." }, rewriteLesson)).not.toThrow()
  })

  it('checks elision across the actual clitic/answer boundary, including alternatives', () => {
    const question = { ...fill, prompt: "Quand j'étais adolescent, je ___ souvent au cinéma.", answer: 'allais', acceptableAnswers: [], conceptKey: 'imparfait' }
    expect(() => validate(question, lesson)).toThrow(/未省音/)
    expect(() => validate({ ...question, prompt: 'Pendant les vacances, je ___ (lire) trois romans.', answer: 'ai lu' }, lesson)).toThrow(/未省音/)
    expect(() => validate({ ...question, prompt: 'Pendant les vacances, j’___ (lire) trois romans.', answer: 'ai lu' }, lesson)).not.toThrow()
    expect(() => validate({ ...question, prompt: "Quand j'étais adolescent, j’___ souvent au cinéma." }, lesson)).not.toThrow()
    expect(() => validate({ ...question, prompt: 'Je ___ étudiant.', answer: 'suis' }, lesson)).not.toThrow()
    expect(() => validate({ ...question, prompt: 'Je ___ étudiant.', answer: 'suis', acceptableAnswers: ['étais'] }, lesson)).toThrow(/未省音/)
    expect(() => validate({ ...question, prompt: 'Le ___ est mon numéro préféré.', answer: 'onze' }, lesson)).not.toThrow()
  })

  it.each([
    ['Je ___ hais pas mon voisin.', 'ne'],
    ['___ haricot est vert.', 'le'],
    ['___ yaourt est frais.', 'le'],
    ['___ onze est son numéro.', 'le'],
    ['Il y a plus ___ onze personnes.', 'de'],
    ['___ oui a gagné.', 'le'],
    ['___ ouistiti grimpe.', 'le'],
    ['___ héros revient.', 'le'],
  ])('does not force elision from an uncertain h/y or protected vowel onset: %s', (prompt, answer) => {
    expect(() => validate({ ...fill, prompt, answer, acceptableAnswers: [], conceptKey: 'article' })).not.toThrow()
  })

  it.each(['past-perfect', 'elision', 'decision-preposition'])('routes the observed %s target through repair without changing the slot plan', async (defect) => {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const question = defect === 'past-perfect'
      ? { ...fill, prompt: "Il a dit qu'il ___ (déjà voir) ce film.", answer: 'avait déjà vu', acceptableAnswers: [], conceptKey: '复合过去时深化' }
      : defect === 'decision-preposition'
        ? { ...fill, prompt: "L'année dernière, ils ___ déménager à Lyon.", answer: 'ont décidé', acceptableAnswers: [], conceptKey: '复合过去时深化' }
        : { ...fill, prompt: "Quand j'étais adolescent, je ___ souvent au cinéma.", answer: 'allais', acceptableAnswers: [], conceptKey: 'imparfait' }
    const corrected = { ...fill, prompt: '用未完成过去时描述当时背景：Ce soir-là, nous ___ (préparer) le repas ensemble.', answer: 'préparions', acceptableAnswers: [], conceptKey: 'imparfait' }
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion({ title: '叙事', questions: [question] }))
      .mockResolvedValueOnce(completion({ questions: [question] }))
      .mockResolvedValueOnce(completion({ questions: [corrected] }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await requestDeepSeekJson('exercise', { ...lesson, learnerContext: { ...context, scope: 'unit' } }, 'deepseek-v4-flash')
    expect(result.data.questions).toHaveLength(1)
    expect(result.data.questions[0].answer).toBe('préparions')
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    const request = JSON.parse(fetchMock.mock.calls[3][1].body)
    expect(request.messages[1].content).toMatch(defect === 'past-perfect' ? /完整答案构造了愈过去时/ : defect === 'decision-preposition' ? /缺少介词/ : /未省音/)
  })

  it('retains legal bounded repetitions and sustained states in the passé composé', () => {
    for (const [prompt, answer] of [["Pendant cinq ans, j’___ (fréquenter) cette bibliothèque chaque soir.", 'ai fréquenté'], ['Elle ___ (être) malade pendant trois mois, puis elle a repris son travail.', 'a été']]) {
      expect(() => validate({ ...fill, prompt, answer, acceptableAnswers: [], conceptKey: 'passe-compose', explanation: '这里把一段已结束的经历作为整体总结，不按动作短暂或反复机械选时态。' }, lesson)).not.toThrow()
    }
  })

  it.each(['surcompose', 'holiday'])('routes the actual second-run %s defect to targeted repair', async (defect) => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const question = defect === 'surcompose'
      ? { ...fill, type: 'multiple-choice', prompt: "Après qu'il ___ fini son discours, tout le monde a applaudi.", options: ['a eu', 'avait', 'aura', 'eut'], answer: 'a eu', acceptableAnswers: ['a eu'], conceptKey: 'passe-compose-achèvement' }
      : { ...fill, prompt: 'Pendant les vacances, nous ___ (aller) à la plage tous les jours.', answer: 'allions', acceptableAnswers: ['allions'], conceptKey: 'imparfait-habitude' }
    const corrected = defect === 'surcompose'
      ? { ...question, prompt: 'Choisissez entre le passé composé et l’imparfait. Présentez le fait comme un tout achevé : elle ___ son travail, puis elle est sortie.', options: ['a terminé', 'terminait', 'termina', 'termine'], answer: 'a terminé', acceptableAnswers: [] }
      : { ...question, prompt: '用未完成过去时描绘童年的习惯背景：En été, j’___ (aller) au marché avec ma mère.', answer: 'allais', acceptableAnswers: [] }
    const completion = (data) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion({ title: '叙事练习', instructions: '按要求填空。', questions: [question] }))
      .mockResolvedValueOnce(completion({ questions: [question] }))
      .mockResolvedValueOnce(completion({ questions: [corrected] }))
    vi.stubGlobal('fetch', fetchMock)
    const questionTypePlan = { 'multiple-choice': defect === 'surcompose' ? 1 : 0, 'fill-blank': defect === 'holiday' ? 1 : 0, rewrite: 0 }
    const result = await requestDeepSeekJson('exercise', { ...lesson, learnerContext: { ...context, scope: 'unit', questionTypePlan } }, 'deepseek-v4-flash')
    expect(result.data.questions).toHaveLength(1)
    expect(result.data.questions[0].answer).toBe(corrected.answer)
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    const bodies = fetchMock.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body))
    expect(bodies.map((body) => body.model)).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-pro'])
    expect(bodies[2].messages[1].content).toContain(defect === 'surcompose' ? '完整答案回填为 passé surcomposé' : '题干未限定视角')
  })

  it('routes an inconsistent accepted alternative through the existing targeted repair, preserving count and models', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-key-with-more-than-twenty-characters'
    const corrected = { ...fill, prompt: 'Hier matin, elle ___ (se lever) à six heures, puis elle a pris le bus.', answer: 's’est levée', acceptableAnswers: ['s’est levée'] }
    const completion = (data) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion({ title: '叙事练习', instructions: '按要求填空。', questions: [fill] }))
      .mockResolvedValueOnce(completion({ questions: [fill] }))
      .mockResolvedValueOnce(completion({ questions: [corrected] }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await requestDeepSeekJson('exercise', { ...lesson, learnerContext: { ...context, scope: 'unit' } }, 'deepseek-v4-flash')
    expect(result.data.questions).toHaveLength(1)
    expect(result.data.questions[0]).toMatchObject({ answer: 's’est levée', qualityStatus: 'validated' })
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    const bodies = fetchMock.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body))
    expect(bodies.map((body) => body.model)).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-pro'])
    for (const body of bodies) {
      const instruction = body.messages[0].content
      expect(instruction).toContain('scope=unit')
      expect(instruction).toContain('把 answer 和每个 acceptableAnswer 分别回填完整原句')
      expect(instruction).toContain('复合过去时也可整体总结重复动作或持续状态')
      expect(instruction).toContain('连接词骨架')
    }
    expect(bodies[2].messages[1].content).toContain('性别配合矛盾')
  })
})


describe('bounded recovery preserves independent slots', () => {
  const questions = ['Camille regarde la fenêtre', 'Antoine lit un livre', 'Marion visite notre école', 'Pierre prépare du chocolat', 'Émilie rencontre ses voisins', 'Luc explore la montagne', 'Benoît observe cette fleur', 'Sophie répare mon vélo', 'Hugo traverse votre jardin'].map((sentence, index) => ({ id: `q${index + 1}`, type: 'rewrite', prompt: `用未完成过去时改写：${sentence}.`, answer: `Réponse ${index}.`, options: [], acceptableAnswers: [], explanation: '本题展开过去背景。', conceptKey: 'imparfait', difficulty: 3 }))
  const replacements = questions.map((question, index) => ({ ...question, prompt: `用未完成过去时改写：${['Paul mange une pomme', 'Isabelle ferme la porte', 'Louis cherche son chien', 'Claire choisit une robe', 'Marc joue au tennis', 'Alice écrit une lettre', 'Jean prend le train', 'Nina apprend le français', 'Olivier dessine un arbre'][index]}.` }))
  const payload = { level: 'B1', concepts: ['复合过去时', '未完成过去时', '叙事视角'], learnerContext: { scope: 'unit', targetQuestionCount: 9, questionTypePlan: { rewrite: 9 }, difficultyPlan: { 3: 9 }, recentPrompts: questions.map((question) => question.prompt) } }
  const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }] }), { status: 200 })
  const models = () => new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 })

  it.each(['wrong-id', 'invalid-field', 'current-duplicate'])('keeps seven valid slots and reaches the ninth when the eighth has %s', async (failure) => {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const requests = []
    const fetchMock = vi.fn().mockResolvedValueOnce(models())
      .mockResolvedValueOnce(completion({ title: '叙事', instructions: '按要求完成。', questions }))
      .mockResolvedValueOnce(completion({ questions }))
      .mockImplementation(async (_, init) => {
        const body = JSON.parse(init.body)
        const request = JSON.parse(body.messages[1].content.split('\n').at(-1))
        requests.push(request)
        return completion({ questions: request.rejectedQuestions.map(({ id }) => {
          const replacement = replacements.find((question) => question.id === id)
          return id !== 'q8' ? replacement : failure === 'wrong-id' ? { ...replacement, id: 'wrong-id' } : failure === 'invalid-field' ? { ...replacement, explanation: '' } : { ...replacement, prompt: replacements[6].prompt, answer: replacements[6].answer }
        }) })
      })
    vi.stubGlobal('fetch', fetchMock)
    const result = await requestDeepSeekJson('exercise', payload, 'deepseek-v4-flash')
    expect(requests.map((request) => request.rejectedQuestions.map((question) => question.id))).toEqual([
      ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'], ['q9'], ['q8'], ['q8'],
    ])
    if (failure === 'current-duplicate') expect(requests[2].rejectedQuestions[0].reason).toMatch(/重复|相似/)
    else expect(requests[2].rejectedQuestions[0].previousFailure).toMatch(failure === 'wrong-id' ? /缺少题号 q8/ : /缺少explanation/)
    expect(result.data.questions.filter((question) => question.qualityStatus === 'validated').map((question) => question.prompt)).toEqual(replacements.filter((question) => question.id !== 'q8').map((question) => question.prompt))
    expect(result.recovery).toEqual({ repairAttempts: 3, repairedQuestionCount: 8, localReplacementRequired: 1 })
  })

  it('continues past an unparseable repair batch and retries only its unresolved slots', async () => {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const ids = []
    const fetchMock = vi.fn().mockResolvedValueOnce(models())
      .mockResolvedValueOnce(completion({ title: '叙事', questions }))
      .mockResolvedValueOnce(completion({ questions }))
      .mockImplementation(async (_, init) => {
        const request = JSON.parse(JSON.parse(init.body).messages[1].content.split('\n').at(-1))
        ids.push(request.rejectedQuestions.map((question) => question.id))
        if (ids.length === 1) return completion('{"questions":[')
        if (ids.length === 3) expect(request.rejectedQuestions.every((question) => /不是有效 JSON/.test(question.previousFailure))).toBe(true)
        return completion({ questions: request.rejectedQuestions.map(({ id }) => replacements.find((question) => question.id === id)) })
      })
    vi.stubGlobal('fetch', fetchMock)
    const result = await requestDeepSeekJson('exercise', payload, 'deepseek-v4-flash')
    expect(ids.map((batch) => batch.length)).toEqual([8, 1, 8])
    expect(ids[1]).toEqual(['q9'])
    expect(result.recovery).toEqual({ repairAttempts: 2, repairedQuestionCount: 9, localReplacementRequired: 0 })
  })

  it('cancels before the bounded Pro structure retry without dispatching another request', async () => {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const fetchMock = vi.fn().mockResolvedValueOnce(models())
      .mockResolvedValueOnce(completion({ title: '叙事', questions }))
      .mockResolvedValueOnce(completion('{"questions":['))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    let reviews = 0
    await expect(requestDeepSeekJson('exercise', payload, 'deepseek-v4-flash', {
      signal: controller.signal,
      onProgress: ({ stage }) => { if (stage === 'reviewing' && ++reviews === 2) controller.abort() },
    })).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it.each([false, true])('bounds malformed Pro review recovery (still malformed: %s)', async (stillMalformed) => {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const fetchMock = vi.fn().mockResolvedValueOnce(models())
      .mockResolvedValueOnce(completion({ title: '叙事', questions }))
      .mockResolvedValueOnce(completion('{"questions":['))
      .mockResolvedValueOnce(completion(stillMalformed ? '{"questions":[' : { questions: replacements }))
    vi.stubGlobal('fetch', fetchMock)
    const run = requestDeepSeekJson('exercise', payload, 'deepseek-v4-flash')
    if (stillMalformed) await expect(run).rejects.toThrow(/审校结构重试后仍无效/)
    else {
      const result = await run
      expect(result.data.questions.map((question) => question.prompt)).toEqual(replacements.map((question) => question.prompt))
      expect(result.recovery.repairedQuestionCount).toBe(0)
    }
    expect(fetchMock).toHaveBeenCalledTimes(4)
    const review = JSON.parse(fetchMock.mock.calls[2][1].body)
    const retry = JSON.parse(fetchMock.mock.calls[3][1].body)
    expect(retry.model).toBe('deepseek-v4-pro')
    expect(retry.thinking).toEqual(review.thinking)
    expect(retry.max_tokens).toBe(review.max_tokens)
    expect(retry.messages.at(-1).content).toMatch(/上次审校响应无法读取/)
  })
})

describe('W21 real UI payload repair reservations', () => {
  // Captured course-only payload from the single 2026-09-05 browser run. No
  // source text, credentials or private learner data. The mock question text
  // below tests pipeline structure only; it is not a semantic acceptance set.
  const unit = STUDY_UNITS.find((item) => item.id === 'grammar-week-21')
  const context = { scope: 'unit', durationMinutes: 25, targetQuestionCount: 25, skillStates: [], recentFingerprints: [], recentPrompts: [], pendingErrors: [], learnerLevel: 'B1', targetedErrorCount: 0, generationReason: '建立B1单元的第一组能力基线', contextHash: '1cpqvgw' }
  const payload = { title: unit.title, level: unit.level, kind: unit.kind, objectives: unit.objectives, concepts: unit.concepts, sourceText: '', learnerContext: context }
  function questions() {
    return Array.from({ length: 25 }, (_, index) => {
      const type = index < 9 ? 'multiple-choice' : index < 17 ? 'fill-blank' : 'rewrite'
      const marker = `mot${index} exemple${index} scène${index} objet${index}`
      return { id: `q${index}`, type, difficulty: index < 13 ? 3 : 4, conceptKey: '复合过去时深化', acceptableAnswers: [], explanation: `合成管线样本 ${index}，不用于学习者。`, answer: `forme${index}`,
        prompt: type === 'multiple-choice' ? `Comparez PC et IMP : ${marker} : Camille ___ détail${index}.` : type === 'fill-blank' ? `${marker} : Camille ___ détail${index}.` : `Réécrivez ${marker} : Camille regarde détail${index}.`,
        options: type === 'multiple-choice' ? [`forme${index}`, `a${index}`, `b${index}`, `c${index}`] : [],
      }
    })
  }
  async function run(index, repairSucceeds) {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const good = questions()
    const bad = { ...good[index], prompt: 'Emplacement à reconstruire.' }
    const reviewed = good.map((question, i) => i === index ? bad : question)
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion({ title: '合成管线测试', instructions: '不能作为语义质量验收。', questions: reviewed }))
      .mockImplementation(() => Promise.resolve(completion({ questions: [repairSucceeds ? good[index] : bad] })))
    vi.stubGlobal('fetch', fetchMock)
    return { good, result: await requestDeepSeekJson('exercise', payload, 'deepseek-v4-flash'), fetchMock }
  }
  it('recovers the full 25 through a targeted AI repair, leaving 24 accepted slots unchanged', async () => {
    const { good, result, fetchMock } = await run(0, true)
    expect(result.data.questions).toHaveLength(25)
    expect(result.data.questions.every((q) => q.qualityStatus === 'validated')).toBe(true)
    expect(result.data.questions.map((q) => q.prompt)).toEqual(good.map((q) => q.prompt))
    expect(result.recovery).toEqual({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(result.pedagogyReviewRequired).toBe(true)
  })
  it('recovers an unresolved MC reservation with an exact W21 d3 item while preserving the other 24 questions', async () => {
    const { good, result } = await run(0, false)
    expect(result.data.questions).toHaveLength(25)
    expect(result.recovery).toEqual({ repairAttempts: 3, repairedQuestionCount: 0, localReplacementRequired: 1 })
    expect(result.data.questions[0]).toMatchObject({ qualityStatus: 'rejected', replacementType: 'multiple-choice', replacementDifficulty: 3 })
    expect(result.data.questions.slice(1).map((q) => q.prompt)).toEqual(good.slice(1).map((q) => q.prompt))
    const repaired = replaceRejectedAIQuestions(unit, context, result.data.questions)
    expect(repaired.replacedCount).toBe(1)
    expect(repaired.questions).toHaveLength(25)
    expect(repaired.questions[0]).toMatchObject({ type: 'multiple-choice', difficulty: 3, qualityStatus: 'validated' })
    expect(repaired.questions[0].id).toMatch(/^local-replacement-/)
    expect(repaired.questions.slice(1)).toEqual(result.data.questions.slice(1))
    expect(repaired.questions.some((q) => q.conceptKey === 'local-replacement' || q.qualityStatus === 'rejected' || q.prompt.includes('Réparation locale'))).toBe(false)
    expect(() => validateExerciseQuestions(repaired.questions, payload)).not.toThrow()
    // Recent history is a ranking penalty, not exclusion. Exhaust the actual
    // exact-difficulty pool by retaining its items in this same question set.
    const occupied = OFFLINE_GRAMMAR_QUESTIONS.filter((q) => q.unitIds.includes(unit.id) && q.type === 'multiple-choice' && q.difficulty === 3)
    expect(occupied).toHaveLength(8)
    const exhausted = [result.data.questions[0], ...occupied, ...result.data.questions.slice(9)]
    expect(exhausted).toHaveLength(25)
    const before = structuredClone(exhausted)
    expect(() => replaceRejectedAIQuestions(unit, context, exhausted)).toThrow(/本课目标范围.*同类型且难度 3.*完整的 25 题/)
    expect(exhausted).toEqual(before)
    // Serialization loses the private identity. Neither a reserved concept key
    // nor model-supplied rejected flags permit skipping real-question checks.
    expect(() => validateExerciseQuestions(structuredClone(result.data.questions), payload, { allowRepairs: true })).toThrow(/内部替换槽位/)
    const forged = structuredClone(result.data.questions)
    forged[0].conceptKey = '复合过去时深化'
    expect(() => validateExerciseQuestions(forged, payload, { allowRepairs: true })).toThrow(/可见题干/)
  })
  it('recovers all 25 with a real exact-difficulty W21 fill replacement and no internal reservation remaining', async () => {
    const { good, result } = await run(9, false)
    const repaired = replaceRejectedAIQuestions(unit, context, result.data.questions)
    expect(repaired.replacedCount).toBe(1)
    expect(repaired.questions).toHaveLength(25)
    expect(repaired.questions[9]).toMatchObject({ type: 'fill-blank', difficulty: 3, qualityStatus: 'validated' })
    expect(repaired.questions[9].id).toMatch(/^local-replacement-/)
    expect(repaired.questions.filter((_, i) => i !== 9).map((q) => q.prompt)).toEqual(good.filter((_, i) => i !== 9).map((q) => q.prompt))
    expect(repaired.questions.some((q) => q.conceptKey === 'local-replacement' || q.qualityStatus === 'rejected' || q.prompt.includes('Réparation locale'))).toBe(false)
    expect(() => validateExerciseQuestions(repaired.questions, payload)).not.toThrow()
  })
  it.each([0, 13])('transports reservation %s through the actual client schema before auditing its local replacement', async (index) => {
    const { result } = await run(index, false)
    const draft = JSON.parse(JSON.stringify(result))
    expect(draft.data.questions[index]).toMatchObject({
      qualityStatus: 'rejected', conceptKey: 'local-replacement',
      fingerprint: expect.stringMatching(/^repair-reservation:/),
    })
    let auditedInput
    const fetchMock = vi.fn(async (url, init) => {
      if (url === '/api/ai/exercise') return new Response(JSON.stringify(draft), { headers: { 'Content-Type': 'application/json' } })
      expect(url).toBe('/api/ai/exercise-pedagogy')
      auditedInput = JSON.parse(init.body).input
      // This test ends at the second endpoint; it does not claim model approval.
      return new Response(JSON.stringify({ error: '审核端点测试停靠点' }), { status: 503 })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.generateExercise(unit, '', context, 'deepseek-v4-flash')).rejects.toThrow('审核端点测试停靠点')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(auditedInput.exercise.questions).toHaveLength(25)
    expect(auditedInput.localReplacementIds).toEqual([auditedInput.exercise.questions[index].id])
    expect(auditedInput.exercise.questions[index]).toMatchObject({
      type: draft.data.questions[index].replacementType,
      difficulty: draft.data.questions[index].replacementDifficulty,
      qualityStatus: 'validated',
    })
    expect(auditedInput.exercise.questions.filter((_, i) => i !== index)).toEqual(draft.data.questions.filter((_, i) => i !== index))
    expect(auditedInput.exercise.questions.some((question) => question.conceptKey === 'local-replacement'
      || question.fingerprint.startsWith('repair-reservation:') || question.prompt.includes('Réparation locale'))).toBe(false)
    expect(() => validateExerciseQuestions(auditedInput.exercise.questions, payload)).not.toThrow()
    expect(() => validateExerciseQuestions(draft.data.questions, payload, { allowRepairs: true })).toThrow(/内部替换槽位/)
  })
})


describe('unchanged transformation contracts', () => {
  // Exact authorized product output from the 2026-09-05 W21 browser run.
  // These samples test a no-op contract failure, not general French quality.
  const observed = [
  {
    "id": "18",
    "type": "rewrite",
    "prompt": "Réécrivez la phrase en mettant le verbe à l'imparfait : « Je lisais un livre. »",
    "options": [],
    "answer": "Je lisais un livre.",
    "acceptableAnswers": [
      "Je lisais un livre."
    ],
    "explanation": "原句已是未完成过去时，保持原样。",
    "conceptKey": "未完成过去时深化",
    "difficulty": 3
  },
  {
    "id": "20",
    "type": "rewrite",
    "prompt": "Réécrivez avec un verbe à l'imparfait pour exprimer une habitude : « Je jouais au tennis tous les jours. »",
    "options": [],
    "answer": "Je jouais au tennis tous les jours.",
    "acceptableAnswers": [
      "Je jouais au tennis tous les jours."
    ],
    "explanation": "原句已表达习惯，保持原样。",
    "conceptKey": "未完成过去时深化",
    "difficulty": 3
  },
  {
    "id": "22",
    "type": "rewrite",
    "prompt": "Réécrivez avec une action en arrière-plan : « Je lisais quand le téléphone a sonné. »",
    "options": [],
    "answer": "Je lisais quand le téléphone a sonné.",
    "acceptableAnswers": [
      "Je lisais quand le téléphone a sonné."
    ],
    "explanation": "原句已符合要求，保持原样。",
    "conceptKey": "叙事视角",
    "difficulty": 4
  },
  {
    "id": "25",
    "type": "rewrite",
    "prompt": "Réécrivez avec un imparfait pour le décor : « Le soleil brillait, les oiseaux chantaient. »",
    "options": [],
    "answer": "Le soleil brillait, les oiseaux chantaient.",
    "acceptableAnswers": [
      "Le soleil brillait, les oiseaux chantaient."
    ],
    "explanation": "原句已用未完成过去时描述背景，保持原样。",
    "conceptKey": "叙事视角",
    "difficulty": 4
  }
]
  const validate = (question) => validateExerciseQuestions([structuredClone(question)], {
    level: 'B1', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'],
    learnerContext: { scope: 'unit', targetQuestionCount: 1, questionTypePlan: { rewrite: 1 }, difficultyPlan: { [question.difficulty]: 1 } },
  })
  const rewrite = (prompt, answer, acceptableAnswers = []) => ({ ...observed[0], prompt, answer, acceptableAnswers })

  it.each(observed)('rejects actual Q$id whose transformation accepts the unchanged source', (question) => {
    expect(() => validate(question)).toThrow(/第 1 题改写没有实际变化/)
  })

  it('also rejects an unchanged acceptableAnswer even when the primary answer changes the source', () => {
    expect(() => validate(rewrite('Mettez au passé composé : Elle ferme la porte.', 'Elle a fermé la porte.', ['Elle ferme la porte.'])))
      .toThrow(/改写没有实际变化/)
  })

  it('normalizes only typographic apostrophes, Unicode composition and whitespace for exact comparison', () => {
    expect(() => validate(rewrite('Réécrivez à l’imparfait : « J’habitais près de l’école. »', "J'habitais  près de l'école.")))
      .toThrow(/改写没有实际变化/)
  })

  it.each([
    ['Mettez le verbe à l’imparfait : « Je lis un livre. »', 'Je lisais un livre.'],
    ['Remplacez le sujet par nous : Elle ferme la porte.', 'Nous fermons la porte.'],
    ['Transformez en phrase négative : “Il vient.”', 'Il ne vient pas.'],
    ['Réécrivez en plaçant demain au début : Nous partons demain.', 'Demain, nous partons.'],
    ['把主语改为elle：Il parle français.', 'Elle parle français.'],
    ['Réécrivez en remplaçant le par un : "Je lis le livre."', 'Je lis un livre.'],
    ['Réécrivez avec la ponctuation interrogative : Tu viens.', 'Tu viens ?'],
    ['Réécrivez avec une majuscule initiale : elle vient.', 'Elle vient.'],
  ])('allows an actual change, including similar text: %s', (prompt, answer) => {
    expect(() => validate(rewrite(prompt, answer))).not.toThrow()
  })

  it.each([
    'Vérifiez la phrase ; réécrivez-la si nécessaire : « Je lisais un livre. »',
    '检查句子，必要时改写，否则保持原样：Je lisais un livre.',
    'Dites si la phrase convient, puis réécrivez-la sans changement si elle est correcte : Je lisais un livre.',
  ])('does not reject an explicitly conditional checking task: %s', (prompt) => {
    expect(() => validate(rewrite(prompt, 'Je lisais un livre.'))).not.toThrow()
  })

  it.each([
    'Réécrivez Je lisais un livre. à l’imparfait.',
    'Réécrivez la scène : heure : Je lisais un livre.',
    'Choisissez un titre : « Je lisais un livre. »',
  ])('does not guess a source or transformation from ambiguous instructions: %s', (prompt) => {
    expect(() => validate(rewrite(prompt, 'Je lisais un livre.'))).not.toThrow()
  })

  it.each([false, true])('repairs all four observed no-ops after Pro review, including a repeated defective repair=%s', async (repeatNoOp) => {
    process.env.DEEPSEEK_API_KEY = 'isolated-mock-not-a-real-credential'
    const good = { ...rewrite('用未完成过去时改写：Nora chante dans le jardin.', 'Nora chantait dans le jardin.'), id: 'keep', explanation: 'chante改为未完成过去时chantait。' }
    const originals = [...observed, good]
    const changes = [
      'Réécrivez la phrase en mettant le verbe à l’imparfait : « Je lis un livre. »',
      'Réécrivez à l’imparfait pour exprimer une habitude : « Je joue au tennis tous les jours. »',
      'Réécrivez avec lire à l’imparfait et sonner au passé composé : « Je lis quand le téléphone sonne. »',
      'Réécrivez avec un imparfait pour le décor : « Le soleil brille, les oiseaux chantent. »',
    ]
    const replacements = observed.map((question, index) => ({ ...question, prompt: changes[index], explanation: '动词由现在时改为题干指定的过去视角。' }))
    const completion = (value) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }), { status: 200 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }), { status: 200 }))
      .mockResolvedValueOnce(completion({ title: '过去叙述', instructions: '按要求改写。', questions: originals }))
      .mockResolvedValueOnce(completion({ questions: originals }))
    if (repeatNoOp) fetchMock.mockResolvedValueOnce(completion({ questions: observed }))
    fetchMock.mockResolvedValueOnce(completion({ questions: replacements }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await requestDeepSeekJson('exercise', {
      level: 'B1', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'],
      learnerContext: { scope: 'unit', targetQuestionCount: 5, questionTypePlan: { rewrite: 5 }, difficultyPlan: { 3: 3, 4: 2 }, recentPrompts: [], recentFingerprints: [] },
    })
    expect(result.recovery).toEqual({ repairAttempts: repeatNoOp ? 2 : 1, repairedQuestionCount: 4, localReplacementRequired: 0 })
    expect(result.data.questions.slice(0, 4).map((q) => q.prompt)).toEqual(changes)
    expect(result.data.questions[4]).toMatchObject(good)
    expect(result.data.questions.every((q) => q.qualityStatus === 'validated')).toBe(true)
    for (const call of fetchMock.mock.calls.slice(1)) {
      const request = JSON.parse(call[1].body)
      expect(request.messages[0].content).toContain('变换任务必须有实际变化')
    }
    const targeted = JSON.parse(fetchMock.mock.calls[3][1].body)
    const repairPayload = JSON.parse(targeted.messages[1].content.split('\n').at(-1))
    expect(repairPayload.rejectedQuestions.map((q) => q.id)).toEqual(['18', '20', '22', '25'])
    expect(JSON.stringify(repairPayload.rejectedQuestions)).toContain('改写没有实际变化')
  })
})

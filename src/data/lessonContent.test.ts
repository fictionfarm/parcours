import { describe, expect, it } from 'vitest'
import { LESSON_CONTENT, lessonContentFor } from './lessonContent'
import { studyUnitById } from '@/legacy/studyCatalog'
import { curriculumWeeks } from './curriculum'
import { isExactFrenchAnswer } from '@/lib/answerValidation'
import { needsElisionCheck } from '../../server/exerciseAnswerSurface.mjs'

describe('original lesson cores', () => {
  it('covers every formal course exactly once, without presenting setup weeks as lessons', () => {
    expect(LESSON_CONTENT.map((lesson) => lesson.weekId)).toEqual(Array.from({ length: 62 }, (_, index) => index + 3))
    expect(lessonContentFor('grammar-week-1')).toBeUndefined()
    expect(lessonContentFor('grammar-week-2')).toBeUndefined()
    for (const week of curriculumWeeks.filter((item) => item.id >= 3)) {
      expect(lessonContentFor(`grammar-week-${week.id}`)?.transfer.prompt).toContain(`${week.writing.targetMin}–${week.writing.targetMax}`)
    }
  })

  it('keeps authored provenance, stable unique evidence IDs and two answerable activities in every course', () => {
    const allIds = LESSON_CONTENT.flatMap((lesson) => [...lesson.sentences, ...lesson.activities].map((entry) => entry.id))
    expect(new Set(allIds).size).toBe(allIds.length)
    for (const lesson of LESSON_CONTENT) {
      expect(studyUnitById(lesson.unitId)?.weekIds).toContain(lesson.weekId)
      expect(lesson.attribution).toContain('原创')
      expect(lesson.sentences.length).toBeGreaterThanOrEqual(2)
      if (![3, 11, 19, 21, 37].includes(lesson.weekId)) expect(lesson.sentences.length).toBeLessThanOrEqual(4)
      const ids = new Set(lesson.sentences.map((sentence) => sentence.id))
      expect(lesson.explanations.length).toBeGreaterThanOrEqual(1)
      for (const entry of [...lesson.explanations, ...lesson.activities]) {
        expect(entry.sentenceIds.length).toBeGreaterThan(0)
        expect(entry.sentenceIds.every((id) => ids.has(id))).toBe(true)
        expect(entry.explanation.trim()).not.toBe('')
      }
      for (const point of lesson.explanations) {
        expect(point.commonMistake.length).toBeGreaterThan(12)
        expect(point.contrast).toHaveLength(2)
      }
      expect(lesson.activities.map((activity) => activity.kind)).toEqual(['observe', 'transform'])
      for (const activity of lesson.activities) {
        expect(activity.answers.length).toBeGreaterThan(0)
        if (activity.options) {
          expect(activity.options.filter((option) => activity.answers.some((answer) => isExactFrenchAnswer(option, answer)))).toHaveLength(1)
        }
        expect(activity.answers.some((answer) => isExactFrenchAnswer('Je ne sais pas.', answer))).toBe(false)
      }
    }
    const answerPositions = new Set(LESSON_CONTENT.map((lesson) => {
      const observation = lesson.activities[0]
      return observation.options?.indexOf(observation.answers[0])
    }))
    expect(answerPositions.has(0)).toBe(true)
    expect(answerPositions.has(1)).toBe(true)
  })

  it('uses distinct contexts rather than reusing the same paragraph across weeks', () => {
    const contexts = LESSON_CONTENT.map((lesson) => lesson.sentences.map((sentence) => sentence.french).join(' '))
    expect(new Set(contexts).size).toBe(62)
    expect(lessonContentFor('grammar-week-12')?.sentences[2].french).toContain('se sont lavé les mains')
    expect(lessonContentFor('grammar-week-23')?.sentences[1].french).toContain('se sont parlé')
    expect(lessonContentFor('grammar-week-51')?.explanations[0].explanation).toContain('赘词')
    expect(lessonContentFor('grammar-week-53')?.activities[0].answers).toEqual(['Soixante pour cent.'])
    expect(lessonContentFor('grammar-week-64')?.activities[0].answers).toEqual(['Par un nouveau texte sans aide.'])
  })

  it('repairs factual scope and supplies the early-course scaffolding without changing the accepted dont structure', () => {
    expect(lessonContentFor('grammar-week-47')?.explanations[0].contrast[0].meaning).toContain('车站与河流')
    expect(lessonContentFor('grammar-week-50')?.sentences[2].french).not.toContain('le lieu')
    expect(lessonContentFor('grammar-week-18')?.sentences[1].french).toContain('aussi léger que le vélo rouge')
    expect(lessonContentFor('grammar-week-6')?.explanations.some((point) => point.explanation.includes('prenez') && point.explanation.includes('y 指'))).toBe(true)
    const negation = lessonContentFor('grammar-week-19')
    expect(negation?.sentences.map((sentence) => sentence.french).join(' ')).toContain('Je n’ai jamais consulté cet autre compte.')
    expect(negation?.sentences.map((sentence) => sentence.french).join(' ')).toContain('Personne ne m’appelle')
    expect(negation?.explanations.some((point) => point.explanation.includes('rien 是'))).toBe(true)
    expect(lessonContentFor('grammar-week-26')?.sentences[2].french).toBe('Ce dont j’ai besoin, c’est d’un retour précis.')
  })

  it('gives natural complete beginner answers and an explicit ne-pas contract', () => {
    expect(lessonContentFor('grammar-week-7')?.activities[0].answers).toEqual(['Il ne faut pas ajouter de crème.'])
    expect(lessonContentFor('grammar-week-17')?.activities[0].answers).toEqual(['La personne qui parle lit le livre.'])
    for (const week of [19, 27]) expect(lessonContentFor(`grammar-week-${week}`)?.activities[1].prompt).toContain('ne…pas')
    for (const lesson of LESSON_CONTENT) {
      for (const activity of lesson.activities.filter((item) => item.prompt.includes('___'))) expect(activity.prompt).toContain('只填')
    }
  })

  it('forms valid word boundaries when every guided fill answer is inserted into its fixed prompt', () => {
    for (const lesson of LESSON_CONTENT) {
      for (const activity of lesson.activities) {
        const count = [...activity.prompt.matchAll(/___/gu)].length
        if (!count) continue
        for (const answer of activity.answers) {
          const parts = count > 1 ? answer.split(/[/／;,；，、\n]/u).map((part) => part.trim()) : [answer]
          expect(parts, activity.id).toHaveLength(count)
          let index = 0
          const completed = activity.prompt.replace(/___/gu, () => parts[index++])
          expect(needsElisionCheck({ type: 'rewrite', prompt: '', answer: completed }), `${activity.id}: ${completed}`).toBe(false)
        }
      }
    }
  })

  it.each([
    [37, 'Certes, la mesure réduirait la pollution ; elle pourrait toutefois pénaliser certains habitants.', true],
    [39, 'Il va le leur expliquer.', true],
    [39, 'Il le leur va expliquer.', false],
    [40, 'Nous ne pouvons pas la lui rendre avant lundi.', true],
    [40, 'Nous ne la lui pouvons pas rendre avant lundi.', false],
    [45, 'avait quitté / entendait / a serré', true],
    [45, 'avait quitté; entendait; a serré', true],
    [45, 'avait quitté，entendait，a serré', true],
    [45, 'avait quitté\nentendait\na serré', true],
    [45, 'a quitté / avait entendu / serrait', false],
    [48, 'Depuis / jusqu’au / en revanche', true],
    [48, 'Depuis / jusqu’à / en revanche', false],
    [51, 'commencent / ont pris fin', true],
    [51, 'commencent / aient pris fin', false],
    [53, 'trente / 50 / soixante', true],
    [53, '30；50；60', true],
    [53, '30 / 100 / 30', false],
    [54, 'douze / vingt / soixante', true],
    [59, 'puisse', true],
    [59, 'peut', false],
    [60, 'Je constate qu’elle peut participer à l’atelier.', true],
    [60, 'Je constate qu’elle puisse participer à l’atelier.', false],
    [62, 'budget municipal / un dimanche par mois', true],
  ] as const)('checks W%s meaning and structure while respecting allowed formatting: %s', (week, answer, expected) => {
    const activity = lessonContentFor(`grammar-week-${week}`)?.activities[1]
    expect(activity?.answers.some((candidate) => isExactFrenchAnswer(answer, candidate))).toBe(expected)
  })

})

import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { VERB_TENSES } from '@/data/verbTenses'
import {
  acceptedVerbAnswers,
  ensureCoreVerbs,
  expandVerbFormVariants,
  findVerbLemmaByForm,
  isValidVerbTransferSentence,
  normalizeVerbAnswer,
  parseVerbForms,
  recordVerbAttempt,
} from '@/lib/verbs'

const databases: ParcoursDatabase[] = []
const makeDb = () => {
  const database = new ParcoursDatabase(`verbs-${crypto.randomUUID()}`)
  databases.push(database)
  return database
}
afterEach(async () => Promise.all(databases.splice(0).map((database) => database.delete())))

describe('verb laboratory', () => {
  it('ships an expanded traceable core library without creating learner evidence', async () => {
    const database = makeDb()
    await ensureCoreVerbs(database)
    const verbs = await database.verbs.toArray()
    const etre = await database.verbs.get('verb-etre')
    const faire = await database.verbs.get('verb-faire')
    const aller = await database.verbs.get('verb-aller')
    const finir = await database.verbs.get('verb-finir')
    expect(verbs.length).toBeGreaterThanOrEqual(30)
    for (const verb of [etre!, faire!, aller!, finir!]) {
      const forms = parseVerbForms(verb)
      expect(VERB_TENSES.filter((tense) => !forms[tense.key]), verb.lemma).toEqual([])
    }
    expect(findVerbLemmaByForm('sortons', verbs)).toBe('sortir')
    expect(findVerbLemmaByForm('Nous écrivons', verbs)).toBe('écrire')
    expect(findVerbLemmaByForm('voudrais', verbs)).toBe('vouloir')
    expect(parseVerbForms(etre!)['subjonctif présent']['il/elle/on']).toBe('soit')
    expect(parseVerbForms(faire!)['passé antérieur']['il/elle/on']).toBe('eut fait')
    expect(parseVerbForms(aller!)['futur antérieur'].nous).toBe('serons allé(e)s')
    expect(parseVerbForms(finir!)['gérondif passé'].forme).toBe('en ayant fini')
    expect(parseVerbForms(finir!)['participe passé composé'].forme).toBe('eu fini')
    expect(await database.evidenceEvents.count()).toBe(0)
  })

  it('records a wrong conjugation as error debt', async () => {
    const database = makeDb()
    await ensureCoreVerbs(database)
    const etre = await database.verbs.get('verb-etre')
    const attempt = await recordVerbAttempt({ verb: etre!, tense: 'subjonctif présent', person: 'il/elle/on', answer: 'sois' }, database)
    expect(attempt.correct).toBe(false)
    expect(await database.errors.where('sourceId').equals(attempt.id).count()).toBe(1)
    expect((await database.skillStates.get('grammar:verb-être-subjonctif-présent'))?.errorDebt).toBe(1)
  })

  it('records a correct transferred conjugation without creating an error', async () => {
    const database = makeDb()
    await ensureCoreVerbs(database)
    const etre = await database.verbs.get('verb-etre')
    const attempt = await recordVerbAttempt({ verb: etre!, tense: 'subjonctif présent', person: 'il/elle/on', answer: ' SOIT ', transferSentence: 'Il faut qu’il soit prêt.' }, database)
    expect(attempt.correct).toBe(true)
    expect(attempt.transferSentence).toBe('Il faut qu’il soit prêt.')
    expect(attempt.transferValid).toBe(true)
    expect(await database.errors.count()).toBe(0)
    expect((await database.skillStates.get('grammar:verb-être-subjonctif-présent'))?.mastery).toBeGreaterThan(0)
  })

  it('keeps a correct answer after consulting the paradigm without awarding mastery', async () => {
    const database = makeDb()
    await ensureCoreVerbs(database)
    const verb = (await database.verbs.get('verb-etre'))!
    const guided = await recordVerbAttempt({ verb, tense: 'présent', person: 'je', answer: 'suis', assisted: true }, database)
    expect(guided).toMatchObject({ correct: true, assisted: true })
    expect(await database.verbAttempts.count()).toBe(1)
    expect(await database.evidenceEvents.count()).toBe(0)
    expect(await database.skillStates.count()).toBe(0)
    const independent = await recordVerbAttempt({ verb, tense: 'présent', person: 'nous', answer: 'sommes' }, database)
    expect(independent).toMatchObject({ correct: true, assisted: false })
    expect((await database.skillStates.get('grammar:verb-être-présent'))?.mastery).toBeGreaterThan(0)
  })

  it('does not award transfer weight to arbitrary or target-free text', async () => {
    const database = makeDb()
    await ensureCoreVerbs(database)
    const etre = (await database.verbs.get('verb-etre'))!
    const attempt = await recordVerbAttempt({ verb: etre, tense: 'subjonctif présent', person: 'il/elle/on', answer: 'soit', transferSentence: 'texte arbitraire sans cible' }, database)
    const event = await database.evidenceEvents.where('sourceId').equals(attempt.id).first()
    expect(attempt.transferValid).toBe(false)
    expect(event?.contribution).toBe(0.6)
    expect(isValidVerbTransferSentence('Il faut qu’il soit prêt.', 'soit')).toBe(true)
    expect(isValidVerbTransferSentence('soit', 'soit')).toBe(false)
  })

  it('accepts full subject phrases and valid être-participle agreement variants', async () => {
    const database = makeDb()
    await ensureCoreVerbs(database)
    const aller = (await database.verbs.get('verb-aller'))!
    const attempt = await recordVerbAttempt({
      verb: aller,
      tense: 'passé composé',
      person: 'je',
      answer: 'Je suis allée',
      transferSentence: 'Je suis allée à Paris hier.',
    }, database)
    expect(attempt.expected).toBe('suis allé(e)')
    expect(attempt.correct).toBe(true)
    expect(attempt.transferValid).toBe(true)
    expect(expandVerbFormVariants('sommes allé(e)s')).toEqual(['sommes allés', 'sommes allées'])
    expect(acceptedVerbAnswers('ai fini', 'je', 'passé composé')).toContain("j'ai fini")
  })

  it('rejects invalid paradigms and missing reference forms', async () => {
    const database = makeDb()
    await ensureCoreVerbs(database)
    const etre = (await database.verbs.get('verb-etre'))!
    expect(() => parseVerbForms({ ...etre, formsJson: '[]' })).toThrow('变位数据无效')
    expect(() => parseVerbForms({ ...etre, formsJson: 'null' })).toThrow('变位数据无效')
    await expect(recordVerbAttempt({ verb: etre, tense: 'futur proche', person: 'je', answer: 'vais être' }, database)).rejects.toThrow('没有可验证')
    expect(normalizeVerbAnswer('  QU’IL   SOIT ')).toBe("qu'il soit")
  })
})

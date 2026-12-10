import { describe, expect, it } from 'vitest'
import { agreeParticiple, auxiliary, conjugate, isKnownVerb, knownVerbs, listedVerbs, matchesAny, PERSONS, withSubject, type Person, type Tense } from './conjugation.mjs'

/** The preferred (first) form for each person. */
const row = (verb: string, tense: Tense) => PERSONS.map((person) => conjugate(verb, tense, person)[0])

describe('simple tenses', () => {
  it('être, avoir, aller, faire', () => {
    expect(row('être', 'présent')).toEqual(['suis', 'es', 'est', 'sommes', 'êtes', 'sont'])
    expect(row('être', 'imparfait')).toEqual(['étais', 'étais', 'était', 'étions', 'étiez', 'étaient'])
    expect(row('être', 'subjonctif présent')).toEqual(['sois', 'sois', 'soit', 'soyons', 'soyez', 'soient'])
    expect(row('avoir', 'futur simple')).toEqual(['aurai', 'auras', 'aura', 'aurons', 'aurez', 'auront'])
    expect(row('avoir', 'passé simple')).toEqual(['eus', 'eus', 'eut', 'eûmes', 'eûtes', 'eurent'])
    expect(row('aller', 'présent')).toEqual(['vais', 'vas', 'va', 'allons', 'allez', 'vont'])
    expect(row('aller', 'conditionnel présent')).toEqual(['irais', 'irais', 'irait', 'irions', 'iriez', 'iraient'])
    expect(row('aller', 'subjonctif présent')).toEqual(['aille', 'ailles', 'aille', 'allions', 'alliez', 'aillent'])
    expect(row('faire', 'présent')).toEqual(['fais', 'fais', 'fait', 'faisons', 'faites', 'font'])
    expect(row('faire', 'imparfait')).toEqual(['faisais', 'faisais', 'faisait', 'faisions', 'faisiez', 'faisaient'])
    expect(row('faire', 'subjonctif présent')).toEqual(['fasse', 'fasses', 'fasse', 'fassions', 'fassiez', 'fassent'])
  })

  it('modal verbs and their stems', () => {
    expect(row('pouvoir', 'présent')).toEqual(['peux', 'peux', 'peut', 'pouvons', 'pouvez', 'peuvent'])
    expect(row('pouvoir', 'futur simple')).toEqual(['pourrai', 'pourras', 'pourra', 'pourrons', 'pourrez', 'pourront'])
    expect(row('pouvoir', 'subjonctif présent')).toEqual(['puisse', 'puisses', 'puisse', 'puissions', 'puissiez', 'puissent'])
    expect(row('vouloir', 'subjonctif présent')).toEqual(['veuille', 'veuilles', 'veuille', 'voulions', 'vouliez', 'veuillent'])
    expect(row('devoir', 'présent')).toEqual(['dois', 'dois', 'doit', 'devons', 'devez', 'doivent'])
    expect(row('devoir', 'subjonctif présent')).toEqual(['doive', 'doives', 'doive', 'devions', 'deviez', 'doivent'])
    expect(row('savoir', 'subjonctif présent')).toEqual(['sache', 'saches', 'sache', 'sachions', 'sachiez', 'sachent'])
    expect(row('savoir', 'futur simple')).toEqual(['saurai', 'sauras', 'saura', 'saurons', 'saurez', 'sauront'])
  })

  it('regular -er with spelling classes', () => {
    expect(row('parler', 'présent')).toEqual(['parle', 'parles', 'parle', 'parlons', 'parlez', 'parlent'])
    expect(row('commencer', 'présent')).toEqual(['commence', 'commences', 'commence', 'commençons', 'commencez', 'commencent'])
    expect(row('commencer', 'imparfait')).toEqual(['commençais', 'commençais', 'commençait', 'commencions', 'commenciez', 'commençaient'])
    expect(row('commencer', 'passé simple')).toEqual(['commençai', 'commenças', 'commença', 'commençâmes', 'commençâtes', 'commencèrent'])
    expect(row('manger', 'présent')).toEqual(['mange', 'manges', 'mange', 'mangeons', 'mangez', 'mangent'])
    expect(row('manger', 'imparfait')).toEqual(['mangeais', 'mangeais', 'mangeait', 'mangions', 'mangiez', 'mangeaient'])
    expect(row('manger', 'passé simple')).toEqual(['mangeai', 'mangeas', 'mangea', 'mangeâmes', 'mangeâtes', 'mangèrent'])
    expect(row('acheter', 'présent')).toEqual(['achète', 'achètes', 'achète', 'achetons', 'achetez', 'achètent'])
    expect(row('acheter', 'futur simple')).toEqual(['achèterai', 'achèteras', 'achètera', 'achèterons', 'achèterez', 'achèteront'])
    expect(row('appeler', 'présent')).toEqual(['appelle', 'appelles', 'appelle', 'appelons', 'appelez', 'appellent'])
    expect(row('appeler', 'futur simple')).toEqual(['appellerai', 'appelleras', 'appellera', 'appellerons', 'appellerez', 'appelleront'])
    expect(row('jeter', 'subjonctif présent')).toEqual(['jette', 'jettes', 'jette', 'jetions', 'jetiez', 'jettent'])
    expect(row('préférer', 'présent')).toEqual(['préfère', 'préfères', 'préfère', 'préférons', 'préférez', 'préfèrent'])
    expect(row('répéter', 'subjonctif présent')).toEqual(['répète', 'répètes', 'répète', 'répétions', 'répétiez', 'répètent'])
    expect(row('envoyer', 'présent')).toEqual(['envoie', 'envoies', 'envoie', 'envoyons', 'envoyez', 'envoient'])
    expect(row('envoyer', 'futur simple')).toEqual(['enverrai', 'enverras', 'enverra', 'enverrons', 'enverrez', 'enverront'])
    expect(row('étudier', 'imparfait')).toEqual(['étudiais', 'étudiais', 'étudiait', 'étudiions', 'étudiiez', 'étudiaient'])
  })

  it('accepts both spellings where both are correct', () => {
    expect(conjugate('payer', 'présent', 'je')).toEqual(['paie', 'paye'])
    expect(conjugate('payer', 'futur simple', 'nous')).toEqual(['paierons', 'payerons'])
    expect(conjugate('préférer', 'futur simple', 'je')).toEqual(['préférerai', 'préfèrerai'])
    expect(conjugate('connaître', 'présent', 'il')).toEqual(['connaît', 'connait'])
    expect(conjugate('plaire', 'présent', 'il')).toEqual(['plaît', 'plait'])
  })

  it('irregular verbs in -ir, -re, -oir', () => {
    expect(row('finir', 'présent')).toEqual(['finis', 'finis', 'finit', 'finissons', 'finissez', 'finissent'])
    expect(row('finir', 'subjonctif présent')).toEqual(['finisse', 'finisses', 'finisse', 'finissions', 'finissiez', 'finissent'])
    expect(row('venir', 'présent')).toEqual(['viens', 'viens', 'vient', 'venons', 'venez', 'viennent'])
    expect(row('venir', 'passé simple')).toEqual(['vins', 'vins', 'vint', 'vînmes', 'vîntes', 'vinrent'])
    expect(row('venir', 'subjonctif présent')).toEqual(['vienne', 'viennes', 'vienne', 'venions', 'veniez', 'viennent'])
    expect(row('devenir', 'futur simple')).toEqual(['deviendrai', 'deviendras', 'deviendra', 'deviendrons', 'deviendrez', 'deviendront'])
    expect(row('prendre', 'présent')).toEqual(['prends', 'prends', 'prend', 'prenons', 'prenez', 'prennent'])
    expect(row('comprendre', 'subjonctif présent')).toEqual(['comprenne', 'comprennes', 'comprenne', 'comprenions', 'compreniez', 'comprennent'])
    expect(row('mettre', 'passé simple')).toEqual(['mis', 'mis', 'mit', 'mîmes', 'mîtes', 'mirent'])
    expect(row('ouvrir', 'présent')).toEqual(['ouvre', 'ouvres', 'ouvre', 'ouvrons', 'ouvrez', 'ouvrent'])
    expect(row('découvrir', 'présent')).toEqual(['découvre', 'découvres', 'découvre', 'découvrons', 'découvrez', 'découvrent'])
    expect(row('écrire', 'présent')).toEqual(['écris', 'écris', 'écrit', 'écrivons', 'écrivez', 'écrivent'])
    expect(row('boire', 'présent')).toEqual(['bois', 'bois', 'boit', 'buvons', 'buvez', 'boivent'])
    expect(row('boire', 'subjonctif présent')).toEqual(['boive', 'boives', 'boive', 'buvions', 'buviez', 'boivent'])
    expect(row('croire', 'subjonctif présent')).toEqual(['croie', 'croies', 'croie', 'croyions', 'croyiez', 'croient'])
    expect(row('voir', 'futur simple')).toEqual(['verrai', 'verras', 'verra', 'verrons', 'verrez', 'verront'])
    expect(row('recevoir', 'présent')).toEqual(['reçois', 'reçois', 'reçoit', 'recevons', 'recevez', 'reçoivent'])
    expect(row('recevoir', 'subjonctif présent')).toEqual(['reçoive', 'reçoives', 'reçoive', 'recevions', 'receviez', 'reçoivent'])
    expect(row('mourir', 'présent')).toEqual(['meurs', 'meurs', 'meurt', 'mourons', 'mourez', 'meurent'])
    expect(row('vivre', 'passé simple')).toEqual(['vécus', 'vécus', 'vécut', 'vécûmes', 'vécûtes', 'vécurent'])
    expect(row('naître', 'passé simple')).toEqual(['naquis', 'naquis', 'naquit', 'naquîmes', 'naquîtes', 'naquirent'])
    expect(row('rire', 'subjonctif présent')).toEqual(['rie', 'ries', 'rie', 'riions', 'riiez', 'rient'])
    expect(row('craindre', 'présent')).toEqual(['crains', 'crains', 'craint', 'craignons', 'craignez', 'craignent'])
    expect(row('éteindre', 'imparfait')).toEqual(['éteignais', 'éteignais', 'éteignait', 'éteignions', 'éteigniez', 'éteignaient'])
    expect(row('conduire', 'passé simple')).toEqual(['conduisis', 'conduisis', 'conduisit', 'conduisîmes', 'conduisîtes', 'conduisirent'])
    expect(row('attendre', 'présent')).toEqual(['attends', 'attends', 'attend', 'attendons', 'attendez', 'attendent'])
    expect(row('valoir', 'futur simple')).toEqual(['vaudrai', 'vaudras', 'vaudra', 'vaudrons', 'vaudrez', 'vaudront'])
  })

  it('L’atelier A2 verbs: nettoyer, se battre, s’asseoir (both standard conjugations)', () => {
    expect(row('nettoyer', 'présent')).toEqual(['nettoie', 'nettoies', 'nettoie', 'nettoyons', 'nettoyez', 'nettoient'])
    expect(row('nettoyer', 'futur simple')).toEqual(['nettoierai', 'nettoieras', 'nettoiera', 'nettoierons', 'nettoierez', 'nettoieront'])
    expect(row('se battre', 'présent')).toEqual(['me bats', 'te bats', 'se bat', 'nous battons', 'vous battez', 'se battent'])
    expect(conjugate('se battre', 'passé composé', 'il', { gender: 'f' })).toEqual(['s’est battue'])
    expect(conjugate("s'asseoir", 'présent', 'je')).toEqual(['m’assieds', 'm’assois'])
    expect(conjugate("s'asseoir", 'présent', 'ils')).toEqual(['s’asseyent', 's’assoient'])
    expect(conjugate("s'asseoir", 'imparfait', 'nous')).toEqual(['nous asseyions', 'nous assoyions'])
    expect(conjugate("s'asseoir", 'futur simple', 'je')).toEqual(['m’assiérai', 'm’assoirai'])
    expect(conjugate("s'asseoir", 'passé composé', 'nous', { gender: 'f', plural: true })).toEqual(['nous sommes assises'])
    expect(conjugate("s'asseoir", 'impératif présent', 'tu')).toEqual(['assieds-toi', 'assois-toi'])
  })
  it('impersonal verbs only have il', () => {
    expect(conjugate('falloir', 'présent', 'il')).toEqual(['faut'])
    expect(conjugate('falloir', 'subjonctif présent', 'il')).toEqual(['faille'])
    expect(conjugate('falloir', 'présent', 'je')).toEqual([])
    expect(conjugate('pleuvoir', 'imparfait', 'il')).toEqual(['pleuvait'])
    expect(conjugate('pleuvoir', 'passé composé', 'il')).toEqual(['a plu'])
  })
})

describe('compound tenses', () => {
  it('chooses the auxiliary and agrees the participle with être', () => {
    expect(auxiliary('partir')).toBe('être')
    expect(auxiliary('prendre')).toBe('avoir')
    expect(auxiliary('sortir', { transitive: true })).toBe('avoir')
    expect(auxiliary('se lever')).toBe('être')
    expect(conjugate('partir', 'passé composé', 'il', { gender: 'f' })).toEqual(['est partie'])
    expect(conjugate('aller', 'passé composé', 'je')).toEqual(['suis allé', 'suis allée'])
    expect(conjugate('venir', 'passé composé', 'nous', { gender: 'f' })).toEqual(['sommes venues'])
    expect(conjugate('venir', 'passé composé', 'vous', { gender: 'f', plural: false })).toEqual(['êtes venue'])
    expect(conjugate('prendre', 'passé composé', 'ils', { gender: 'f' })).toEqual(['ont pris'])
    expect(conjugate('sortir', 'passé composé', 'il', { gender: 'f', transitive: true })).toEqual(['a sorti'])
    expect(conjugate('naître', 'plus-que-parfait', 'il', { gender: 'f' })).toEqual(['était née'])
    expect(conjugate('faire', 'futur antérieur', 'tu')).toEqual(['auras fait'])
    expect(conjugate('pouvoir', 'conditionnel passé', 'je')).toEqual(['aurais pu'])
    expect(conjugate('partir', 'subjonctif passé', 'ils', { gender: 'm' })).toEqual(['soient partis'])
  })

  it('agrees special participles', () => {
    expect(agreeParticiple('devoir', { gender: 'f' })).toBe('due')
    expect(agreeParticiple('devoir', { plural: true })).toBe('dus')
    expect(agreeParticiple('prendre', { plural: true })).toBe('pris')
    expect(agreeParticiple('mourir', { gender: 'f', plural: true })).toBe('mortes')
  })
})

describe('pronominal verbs and elision', () => {
  it('lists the verbs added for their pronominal use with se, and they conjugate with être', () => {
    const listed = listedVerbs()
    for (const verb of ['s’asseoir', 'se dépêcher', 's’habiller', 'se lever', 'se promener', 'se reposer']) {
      expect(listed).toContain(verb)
      expect(isKnownVerb(verb)).toBe(true)
      expect(auxiliary(verb)).toBe('être')
    }
    for (const bare of ['asseoir', 'dépêcher', 'habiller', 'lever', 'promener', 'reposer']) expect(listed).not.toContain(bare)
    expect(listed).toHaveLength(knownVerbs().length)
    expect(conjugate('se dépêcher', 'passé composé', 'je')).toEqual(expect.arrayContaining([expect.stringMatching(/^me suis dépêché/u)]))
    // Sorted under the verb itself: se lever sits between lever-adjacent entries, not among s-.
    expect(listed.indexOf('se lever')).toBeLessThan(listed.indexOf('manger'))
  })
  it('places and elides the reflexive pronoun', () => {
    expect(row('se lever', 'présent')).toEqual(['me lève', 'te lèves', 'se lève', 'nous levons', 'vous levez', 'se lèvent'])
    expect(conjugate('s’appeler', 'présent', 'je')).toEqual(['m’appelle'])
    expect(conjugate("s'adapter", 'présent', 'il')).toEqual(['s’adapte'])
    expect(conjugate('se lever', 'passé composé', 'il', { gender: 'f' })).toEqual(['s’est levée'])
    expect(conjugate('se lever', 'passé composé', 'tu', { gender: 'm' })).toEqual(['t’es levé'])
    expect(conjugate('se promener', 'passé composé', 'nous', { gender: 'm' })).toEqual(['nous sommes promenés'])
    expect(conjugate('se lever', 'impératif présent', 'tu')).toEqual(['lève-toi'])
  })

  it('elides the subject pronoun', () => {
    expect(withSubject('je', 'ai parlé')).toBe('j’ai parlé')
    expect(withSubject('je', 'habite')).toBe('j’habite')
    expect(withSubject('je', 'suis')).toBe('je suis')
    expect(withSubject('il', 'est partie', { gender: 'f' })).toBe('elle est partie')
  })
})

describe('imperative', () => {
  it('drops the s of -er-like verbs only', () => {
    const imp = (verb: string) => (['tu', 'nous', 'vous'] as Person[]).map((person) => conjugate(verb, 'impératif présent', person)[0])
    expect(imp('parler')).toEqual(['parle', 'parlons', 'parlez'])
    expect(imp('aller')).toEqual(['va', 'allons', 'allez'])
    expect(imp('ouvrir')).toEqual(['ouvre', 'ouvrons', 'ouvrez'])
    expect(imp('finir')).toEqual(['finis', 'finissons', 'finissez'])
    expect(imp('être')).toEqual(['sois', 'soyons', 'soyez'])
    expect(imp('savoir')).toEqual(['sache', 'sachons', 'sachez'])
    expect(conjugate('pouvoir', 'impératif présent', 'tu')).toEqual([])
    expect(imp('valoir')).toEqual(['vaux', 'valons', 'valez'])
    expect(conjugate('vouloir', 'impératif présent', 'vous')).toEqual(['veuillez', 'voulez'])
  })
})

describe('answers', () => {
  it('compares answers without case, extra spaces or apostrophe style', () => {
    expect(matchesAny("  J'ai  parlé. ", ['j’ai parlé'])).toBe(true)
    expect(matchesAny('j’ai parle', ['j’ai parlé'])).toBe(false)
  })

  it('knows the verbs the first batches use', () => {
    expect(knownVerbs().length).toBeGreaterThan(100)
  })
})

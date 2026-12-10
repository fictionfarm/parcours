// French conjugation for the verbs Parcours teaches.
//
// Every form is generated from a small number of conjugation models (regular
// -er with its spelling classes, -ir like finir, and one table per irregular
// verb); derived verbs (comprendre, devenir…) reuse their base. A function
// returns every accepted spelling, the traditional one first: where the 1990
// spelling reform or usage allows two forms (paie / paye, connaît / connait),
// both are correct answers.
//
// Persons: 'il' stands for il / elle / on and 'ils' for ils / elles. Forms are
// returned without the subject pronoun; reflexive pronouns are included.

export const PERSONS = ['je', 'tu', 'il', 'nous', 'vous', 'ils']
export const SIMPLE_TENSES = ['présent', 'imparfait', 'passé simple', 'futur simple', 'conditionnel présent', 'subjonctif présent']
export const COMPOUND_TENSES = {
  'passé composé': 'présent',
  'plus-que-parfait': 'imparfait',
  'futur antérieur': 'futur simple',
  'conditionnel passé': 'conditionnel présent',
  'subjonctif passé': 'subjonctif présent',
}
export const TENSES = [...SIMPLE_TENSES, ...Object.keys(COMPOUND_TENSES), 'impératif présent', 'futur proche', 'passé récent']

const IMPARFAIT = ['ais', 'ais', 'ait', 'ions', 'iez', 'aient']
const FUTUR = ['ai', 'as', 'a', 'ons', 'ez', 'ont']
const SUBJONCTIF = ['e', 'es', 'e', 'ions', 'iez', 'ent']
const PASSE_SIMPLE = {
  a: ['ai', 'as', 'a', 'âmes', 'âtes', 'èrent'],
  i: ['is', 'is', 'it', 'îmes', 'îtes', 'irent'],
  u: ['us', 'us', 'ut', 'ûmes', 'ûtes', 'urent'],
  in: ['ins', 'ins', 'int', 'înmes', 'întes', 'inrent'],
}
const REFLEXIVE = ['me', 'te', 'se', 'nous', 'vous', 'se']
const IMPERATIVE_PERSONS = ['tu', 'nous', 'vous']
const IMPERATIVE_REFLEXIVE = ['toi', 'nous', 'vous']

// Verbs whose h is aspirated: no elision (je hais, je me hâte).
const H_ASPIRE = new Set(['haïr', 'hâter', 'hurler', 'hausser', 'heurter', 'hanter', 'hacher', 'harceler'])
// Intransitive with être, transitive with avoir (elle est sortie / elle a sorti le chien).
const DUAL_AUXILIARY = new Set(['monter', 'descendre', 'sortir', 'rentrer', 'retourner', 'passer'])

const variants = (...forms) => [...new Set(forms.flat().filter(Boolean))]
const cartesian = (left, right, glue = ' ') => left.flatMap((a) => right.map((b) => `${a}${glue}${b}`))

/** Joins an -er stem and an ending: ç and ge stay soft only before a and o. */
function join(stem, ending) {
  if (/^[eiéè]/u.test(ending)) {
    if (stem.endsWith('ç')) return `${stem.slice(0, -1)}c${ending}`
    if (stem.endsWith('ge')) return `${stem.slice(0, -1)}${ending}`
  }
  return `${stem}${ending}`
}

// ─── Regular -er ─────────────────────────────────────────────────────────────
// Spelling classes: 'è' (acheter → achète), 'double' (appeler → appelle),
// 'é' (préférer → préfère), 'oyer' (envoyer → envoie), 'ayer' (payer → paie / paye).
function erVerb(infinitive, spelling, overrides = {}) {
  const base = infinitive.slice(0, -2)
  const soft = base.endsWith('c') ? `${base.slice(0, -1)}ç` : base.endsWith('g') ? `${base}e` : base
  let mute = [base]
  let future = [infinitive]
  if (spelling === 'è') {
    const index = base.lastIndexOf('e')
    mute = [`${base.slice(0, index)}è${base.slice(index + 1)}`]
    future = [`${mute[0]}er`]
  } else if (spelling === 'double') {
    mute = [`${base}${base.at(-1)}`]
    future = [`${mute[0]}er`]
  } else if (spelling === 'é') {
    const index = base.lastIndexOf('é')
    mute = [`${base.slice(0, index)}è${base.slice(index + 1)}`]
    future = [infinitive, `${mute[0]}er`]
  } else if (spelling === 'oyer') {
    mute = [`${base.slice(0, -1)}i`]
    future = [`${mute[0]}er`]
  } else if (spelling === 'ayer') {
    mute = [`${base.slice(0, -1)}i`, base]
    future = [`${mute[0]}er`, infinitive]
  }
  const muteForms = (ending) => mute.map((stem) => `${stem}${ending}`)
  return {
    group: 'er',
    present: [muteForms('e'), muteForms('es'), muteForms('e'), [`${soft}ons`], [`${base}ez`], muteForms('ent')],
    imparfaitStem: soft,
    psStem: soft,
    psType: 'a',
    future: overrides.future ?? future,
    subjonctifStems: mute,
    participlePresent: [`${soft}ant`],
    participlePast: `${base}é`,
    imperative: [muteForms('e'), [`${soft}ons`], [`${base}ez`]],
    ...overrides,
  }
}

// ─── Regular -ir (finir) ─────────────────────────────────────────────────────
function irVerb(infinitive) {
  const base = infinitive.slice(0, -2)
  return irregular({
    present: [`${base}is`, `${base}is`, `${base}it`, `${base}issons`, `${base}issez`, `${base}issent`],
    future: [infinitive],
    ps: [base, 'i'],
    pp: `${base}i`,
  })
}

// ─── Irregular tables ────────────────────────────────────────────────────────
// present: six forms; future: future stem(s); ps: [stem, ending set]; pp: past participle.
function irregular({ present, future, ps, pp, imparfaitStem, imparfaitStems, subjonctif, imperative, participlePresent, ppForms }) {
  const forms = present.map((form) => (Array.isArray(form) ? form : [form]))
  const nousStem = forms[3][0].replace(/ons$/u, '')
  const ilsStems = forms[5].map((form) => form.replace(/ent$/u, ''))
  return {
    group: 'other',
    present: forms,
    imparfaitStem: imparfaitStem ?? nousStem,
    // Only for verbs with two accepted imparfaits (asseyais / assoyais); the first stays the lead form.
    imparfaitStems,
    psStem: ps?.[0],
    psType: ps?.[1],
    future: Array.isArray(future) ? future : [future],
    subjonctifStems: ilsStems,
    subjonctif,
    participlePresent: participlePresent ?? [`${imparfaitStem ?? nousStem}ant`],
    participlePast: pp,
    ppForms,
    imperative: imperative ?? [
      // -er-like present (ouvre, offre, va) loses its s; others keep it (finis, prends, viens).
      forms[1].map((form) => (/es$/u.test(form) ? form.slice(0, -1) : form)),
      forms[3],
      forms[4],
    ],
  }
}

/** A derived verb: the base verb's forms with a prefix (comprendre ← prendre). */
function derived(prefix, baseModel) {
  const add = (value) => (Array.isArray(value) ? value.map(add) : typeof value === 'string' ? `${prefix}${value}` : value)
  return {
    ...baseModel,
    present: add(baseModel.present),
    imparfaitStem: add(baseModel.imparfaitStem),
    imparfaitStems: baseModel.imparfaitStems && add(baseModel.imparfaitStems),
    psStem: add(baseModel.psStem),
    future: add(baseModel.future),
    subjonctifStems: add(baseModel.subjonctifStems),
    subjonctif: baseModel.subjonctif && add(baseModel.subjonctif),
    participlePresent: add(baseModel.participlePresent),
    participlePast: add(baseModel.participlePast),
    ppForms: baseModel.ppForms && add(baseModel.ppForms),
    imperative: add(baseModel.imperative),
  }
}

const ETRE = irregular({
  present: ['suis', 'es', 'est', 'sommes', 'êtes', 'sont'],
  imparfaitStem: 'ét',
  future: 'ser',
  ps: ['f', 'u'],
  pp: 'été',
  subjonctif: ['sois', 'sois', 'soit', 'soyons', 'soyez', 'soient'],
  imperative: [['sois'], ['soyons'], ['soyez']],
  participlePresent: ['étant'],
})
const AVOIR = irregular({
  present: ['ai', 'as', 'a', 'avons', 'avez', 'ont'],
  future: 'aur',
  ps: ['e', 'u'],
  pp: 'eu',
  subjonctif: ['aie', 'aies', 'ait', 'ayons', 'ayez', 'aient'],
  imperative: [['aie'], ['ayons'], ['ayez']],
  participlePresent: ['ayant'],
})
const ALLER = { ...erVerb('aller'), present: [['vais'], ['vas'], ['va'], ['allons'], ['allez'], ['vont']], future: ['ir'],
  subjonctif: ['aille', 'ailles', 'aille', 'allions', 'alliez', 'aillent'], imperative: [['va'], ['allons'], ['allez']], group: 'other' }
const FAIRE = irregular({ present: ['fais', 'fais', 'fait', 'faisons', 'faites', 'font'], future: 'fer', ps: ['f', 'i'], pp: 'fait',
  subjonctif: ['fasse', 'fasses', 'fasse', 'fassions', 'fassiez', 'fassent'] })
const DIRE = irregular({ present: ['dis', 'dis', 'dit', 'disons', 'dites', 'disent'], future: 'dir', ps: ['d', 'i'], pp: 'dit' })
const POUVOIR = irregular({ present: ['peux', 'peux', 'peut', 'pouvons', 'pouvez', 'peuvent'], future: 'pourr', ps: ['p', 'u'], pp: 'pu',
  subjonctif: ['puisse', 'puisses', 'puisse', 'puissions', 'puissiez', 'puissent'], imperative: [[], [], []] })
const VOULOIR = irregular({ present: ['veux', 'veux', 'veut', 'voulons', 'voulez', 'veulent'], future: 'voudr', ps: ['voul', 'u'], pp: 'voulu',
  // Imperative: veuille / veuillons / veuillez (politeness) and veux / voulons / voulez (ne m’en veux pas) are both in use.
  subjonctif: ['veuille', 'veuilles', 'veuille', 'voulions', 'vouliez', 'veuillent'], imperative: [['veuille', 'veux'], ['veuillons', 'voulons'], ['veuillez', 'voulez']] })
const DEVOIR = irregular({ present: ['dois', 'dois', 'doit', 'devons', 'devez', 'doivent'], future: 'devr', ps: ['d', 'u'], pp: 'dû',
  ppForms: { ms: 'dû', fs: 'due', mp: 'dus', fp: 'dues' } })
const SAVOIR = irregular({ present: ['sais', 'sais', 'sait', 'savons', 'savez', 'savent'], future: 'saur', ps: ['s', 'u'], pp: 'su',
  subjonctif: ['sache', 'saches', 'sache', 'sachions', 'sachiez', 'sachent'], imperative: [['sache'], ['sachons'], ['sachez']], participlePresent: ['sachant'] })
const VOIR = irregular({ present: ['vois', 'vois', 'voit', 'voyons', 'voyez', 'voient'], future: 'verr', ps: ['v', 'i'], pp: 'vu' })
const VENIR = irregular({ present: ['viens', 'viens', 'vient', 'venons', 'venez', 'viennent'], future: 'viendr', ps: ['v', 'in'], pp: 'venu' })
const TENIR = irregular({ present: ['tiens', 'tiens', 'tient', 'tenons', 'tenez', 'tiennent'], future: 'tiendr', ps: ['t', 'in'], pp: 'tenu' })
const PRENDRE = irregular({ present: ['prends', 'prends', 'prend', 'prenons', 'prenez', 'prennent'], future: 'prendr', ps: ['pr', 'i'], pp: 'pris' })
const METTRE = irregular({ present: ['mets', 'mets', 'met', 'mettons', 'mettez', 'mettent'], future: 'mettr', ps: ['m', 'i'], pp: 'mis' })
const PARTIR = irregular({ present: ['pars', 'pars', 'part', 'partons', 'partez', 'partent'], future: 'partir', ps: ['part', 'i'], pp: 'parti' })
const SORTIR = irregular({ present: ['sors', 'sors', 'sort', 'sortons', 'sortez', 'sortent'], future: 'sortir', ps: ['sort', 'i'], pp: 'sorti' })
const DORMIR = irregular({ present: ['dors', 'dors', 'dort', 'dormons', 'dormez', 'dorment'], future: 'dormir', ps: ['dorm', 'i'], pp: 'dormi' })
const SENTIR = irregular({ present: ['sens', 'sens', 'sent', 'sentons', 'sentez', 'sentent'], future: 'sentir', ps: ['sent', 'i'], pp: 'senti' })
const SERVIR = irregular({ present: ['sers', 'sers', 'sert', 'servons', 'servez', 'servent'], future: 'servir', ps: ['serv', 'i'], pp: 'servi' })
const OUVRIR = irregular({ present: ['ouvre', 'ouvres', 'ouvre', 'ouvrons', 'ouvrez', 'ouvrent'], future: 'ouvrir', ps: ['ouvr', 'i'], pp: 'ouvert' })
const OFFRIR = irregular({ present: ['offre', 'offres', 'offre', 'offrons', 'offrez', 'offrent'], future: 'offrir', ps: ['offr', 'i'], pp: 'offert' })
const DECOUVRIR = derived('dé', { ...OUVRIR, present: OUVRIR.present.map((forms) => forms.map((form) => form.replace(/^ouv/u, 'couv'))),
  imparfaitStem: 'couvr', psStem: 'couvr', future: ['couvrir'], subjonctifStems: ['couvr'], participlePresent: ['couvrant'], participlePast: 'couvert',
  imperative: OUVRIR.imperative.map((forms) => forms.map((form) => form.replace(/^ouv/u, 'couv'))) })
const LIRE = irregular({ present: ['lis', 'lis', 'lit', 'lisons', 'lisez', 'lisent'], future: 'lir', ps: ['l', 'u'], pp: 'lu' })
const ECRIRE = irregular({ present: ['écris', 'écris', 'écrit', 'écrivons', 'écrivez', 'écrivent'], future: 'écrir', ps: ['écriv', 'i'], pp: 'écrit' })
const DECRIRE = irregular({ present: ['décris', 'décris', 'décrit', 'décrivons', 'décrivez', 'décrivent'], future: 'décrir', ps: ['décriv', 'i'], pp: 'décrit' })
const BOIRE = irregular({ present: ['bois', 'bois', 'boit', 'buvons', 'buvez', 'boivent'], future: 'boir', ps: ['b', 'u'], pp: 'bu' })
const CROIRE = irregular({ present: ['crois', 'crois', 'croit', 'croyons', 'croyez', 'croient'], future: 'croir', ps: ['cr', 'u'], pp: 'cru' })
// Since the 1990 reform the circumflex on i is optional: connaît / connait, connaîtrai / connaitrai.
const CONNAITRE = irregular({ present: ['connais', 'connais', ['connaît', 'connait'], 'connaissons', 'connaissez', 'connaissent'],
  future: ['connaîtr', 'connaitr'], ps: ['conn', 'u'], pp: 'connu' })
const PARAITRE = irregular({ present: ['parais', 'parais', ['paraît', 'parait'], 'paraissons', 'paraissez', 'paraissent'],
  future: ['paraîtr', 'paraitr'], ps: ['par', 'u'], pp: 'paru' })
const NAITRE = irregular({ present: ['nais', 'nais', ['naît', 'nait'], 'naissons', 'naissez', 'naissent'], future: ['naîtr', 'naitr'], ps: ['naqu', 'i'], pp: 'né' })
const MOURIR = irregular({ present: ['meurs', 'meurs', 'meurt', 'mourons', 'mourez', 'meurent'], future: 'mourr', ps: ['mour', 'u'], pp: 'mort' })
const VIVRE = irregular({ present: ['vis', 'vis', 'vit', 'vivons', 'vivez', 'vivent'], future: 'vivr', ps: ['véc', 'u'], pp: 'vécu' })
const SUIVRE = irregular({ present: ['suis', 'suis', 'suit', 'suivons', 'suivez', 'suivent'], future: 'suivr', ps: ['suiv', 'i'], pp: 'suivi' })
const RECEVOIR = irregular({ present: ['reçois', 'reçois', 'reçoit', 'recevons', 'recevez', 'reçoivent'], future: 'recevr', ps: ['reç', 'u'], pp: 'reçu' })
const BATTRE = irregular({ present: ['bats', 'bats', 'bat', 'battons', 'battez', 'battent'], future: 'battr', ps: ['batt', 'i'], pp: 'battu' })
// Both conjugations are standard: je m’assieds / je m’assois, je m’assiérai / je m’assoirai. The « assey- » set leads.
const ASSEOIR = irregular({ present: [['assieds', 'assois'], ['assieds', 'assois'], ['assied', 'assoit'], ['asseyons', 'assoyons'], ['asseyez', 'assoyez'], ['asseyent', 'assoient']],
  imparfaitStems: ['assey', 'assoy'], future: ['assiér', 'assoir'], ps: ['ass', 'i'], pp: 'assis',
  subjonctif: ['asseye', 'asseyes', 'asseye', 'asseyions', 'asseyiez', 'asseyent'], participlePresent: ['asseyant', 'assoyant'] })
const reVerb = (infinitive) => {
  const base = infinitive.slice(0, -2)
  return irregular({ present: [`${base}s`, `${base}s`, base, `${base}ons`, `${base}ez`, `${base}ent`], future: `${base}r`, ps: [base, 'i'], pp: `${base}u` })
}
const uireVerb = (infinitive) => {
  const base = infinitive.slice(0, -2)
  return irregular({ present: [`${base}s`, `${base}s`, `${base}t`, `${base}sons`, `${base}sez`, `${base}sent`], future: `${base}r`, ps: [`${base}s`, 'i'], pp: `${base}t` })
}
const indreVerb = (infinitive) => {
  // craindre, peindre, éteindre: crai-ns, crai-gnons, crai-nt
  const base = infinitive.slice(0, -4)
  return irregular({ present: [`${base}ns`, `${base}ns`, `${base}nt`, `${base}gnons`, `${base}gnez`, `${base}gnent`],
    future: infinitive.slice(0, -1), ps: [`${base}gn`, 'i'], pp: `${base}nt` })
}
const PLAIRE = irregular({ present: ['plais', 'plais', ['plaît', 'plait'], 'plaisons', 'plaisez', 'plaisent'], future: 'plair', ps: ['pl', 'u'], pp: 'plu' })
const RIRE = irregular({ present: ['ris', 'ris', 'rit', 'rions', 'riez', 'rient'], future: 'rir', ps: ['r', 'i'], pp: 'ri' })
const COURIR = irregular({ present: ['cours', 'cours', 'court', 'courons', 'courez', 'courent'], future: 'courr', ps: ['cour', 'u'], pp: 'couru' })
const VALOIR = irregular({ present: ['vaux', 'vaux', 'vaut', 'valons', 'valez', 'valent'], future: 'vaudr', ps: ['val', 'u'], pp: 'valu',
  subjonctif: ['vaille', 'vailles', 'vaille', 'valions', 'valiez', 'vaillent'] })
const impersonal = (model) => ({ ...model, impersonal: true, imperative: [[], [], []] })
const FALLOIR = impersonal(irregular({ present: ['', '', 'faut', '', '', ''], imparfaitStem: 'fall', future: 'faudr', ps: ['fall', 'u'], pp: 'fallu',
  subjonctif: ['', '', 'faille', '', '', ''], participlePresent: [] }))
const PLEUVOIR = impersonal(irregular({ present: ['', '', 'pleut', '', '', ''], imparfaitStem: 'pleuv', future: 'pleuvr', ps: ['pl', 'u'], pp: 'plu',
  subjonctif: ['', '', 'pleuve', '', '', ''], participlePresent: ['pleuvant'] }))

const MODELS = {
  être: ETRE, avoir: AVOIR, aller: ALLER, faire: FAIRE, dire: DIRE, pouvoir: POUVOIR, vouloir: VOULOIR, devoir: DEVOIR, savoir: SAVOIR, voir: VOIR,
  venir: VENIR, devenir: derived('de', VENIR), revenir: derived('re', VENIR), tenir: TENIR, obtenir: derived('ob', TENIR), retenir: derived('re', TENIR),
  prendre: PRENDRE, apprendre: derived('ap', PRENDRE), comprendre: derived('com', PRENDRE), surprendre: derived('sur', PRENDRE),
  mettre: METTRE, permettre: derived('per', METTRE), promettre: derived('pro', METTRE), admettre: derived('ad', METTRE),
  partir: PARTIR, sortir: SORTIR, dormir: DORMIR, sentir: SENTIR, servir: SERVIR, ouvrir: OUVRIR, offrir: OFFRIR, découvrir: DECOUVRIR,
  lire: LIRE, écrire: ECRIRE, décrire: DECRIRE, boire: BOIRE, croire: CROIRE, connaître: CONNAITRE, reconnaître: derived('re', CONNAITRE),
  paraître: PARAITRE, apparaître: derived('ap', PARAITRE), naître: NAITRE, mourir: MOURIR, vivre: VIVRE, suivre: SUIVRE, recevoir: RECEVOIR,
  attendre: reVerb('attendre'), entendre: reVerb('entendre'), répondre: reVerb('répondre'), rendre: reVerb('rendre'), perdre: reVerb('perdre'),
  descendre: reVerb('descendre'), vendre: reVerb('vendre'),
  conduire: uireVerb('conduire'), produire: uireVerb('produire'), traduire: uireVerb('traduire'), construire: uireVerb('construire'), détruire: uireVerb('détruire'),
  craindre: indreVerb('craindre'), peindre: indreVerb('peindre'), éteindre: indreVerb('éteindre'),
  battre: BATTRE, combattre: derived('com', BATTRE), asseoir: ASSEOIR,
  plaire: PLAIRE, rire: RIRE, sourire: derived('sou', RIRE), courir: COURIR, valoir: VALOIR, falloir: FALLOIR, pleuvoir: PLEUVOIR,
  finir: irVerb('finir'), choisir: irVerb('choisir'), réussir: irVerb('réussir'), réfléchir: irVerb('réfléchir'), grandir: irVerb('grandir'),
}
for (const verb of ['parler', 'aimer', 'regarder', 'travailler', 'écouter', 'habiter', 'arriver', 'entrer', 'rester', 'tomber', 'monter', 'passer',
  'penser', 'trouver', 'donner', 'demander', 'rentrer', 'retourner', 'filmer', 'tourner', 'montrer', 'raconter', 'utiliser', 'remplacer', 'adapter',
  'changer', 'commencer', 'manger', 'voyager', 'partager', 'reposer', 'dépêcher', 'promener', 'habiller', 'appeler', 'jeter', 'acheter', 'lever',
  'préférer', 'espérer', 'répéter', 'payer', 'essayer', 'envoyer', 'nettoyer', 'employer', 'oublier', 'étudier', 'jouer', 'chercher', 'placer', 'annoncer', 'décider']) {
  const spelling = { acheter: 'è', lever: 'è', promener: 'è', appeler: 'double', jeter: 'double', payer: 'ayer', essayer: 'ayer', envoyer: 'oyer', nettoyer: 'oyer', employer: 'oyer' }[verb]
    ?? (/é[^aeiouyéèê]+er$/u.test(verb) ? 'é' : undefined)
  MODELS[verb] = erVerb(verb, spelling, verb === 'envoyer' ? { future: ['enverr'] } : {})
}

const ETRE_VERBS = new Set(['aller', 'venir', 'devenir', 'revenir', 'arriver', 'partir', 'sortir', 'entrer', 'rentrer', 'retourner', 'monter',
  'descendre', 'tomber', 'rester', 'naître', 'mourir', 'passer', 'apparaître'])

// ─── Public API ──────────────────────────────────────────────────────────────

function parse(infinitive) {
  const value = normalizeAnswer(infinitive)
  const pronominal = /^(?:se |s['’])/u.test(value)
  const base = value.replace(/^(?:se |s['’])/u, '')
  const model = Object.hasOwn(MODELS, base) ? MODELS[base] : hasRegularErSpelling(base) ? erVerb(base) : null
  if (!model) throw new Error(`Benjour ne connaît pas encore le verbe « ${value} ».`)
  return { infinitive: value, base, model, pronominal }
}

/** Spelling eligibility for the fallback; an explicit model always takes priority. */
export function hasRegularErSpelling(base) {
  if (!/^[a-zàâäéèêëîïôöùûüœæ]+er$/u.test(base) || /(?:cer|ger|yer|eler|eter)$/u.test(base)) return false
  const ending = base.slice(0, -2).match(/([aeiouyàâäéèêëîïôöùûüœæ])([^aeiouyàâäéèêëîïôöùûüœæ]*)$/u)
  if (!ending) return false
  const [, vowel, consonants] = ending
  // e/é alternates before one consonant or consonant + r/l (lever, célébrer),
  // but stays unchanged before other clusters (fermer, penser, traverser).
  return !(['e', 'é'].includes(vowel) && (consonants.length === 1 || consonants.length === 2 && /[rl]$/u.test(consonants)))
}

export function verbSource(infinitive) {
  try {
    const { base } = parse(infinitive)
    return Object.hasOwn(MODELS, base) ? 'model' : 'regular-er'
  } catch { return null }
}

export function knownVerbs() {
  return Object.keys(MODELS).sort((a, b) => a.localeCompare(b, 'fr'))
}

/** Verbs whose model was added for their pronominal use: the verb list shows (and drills) them with se. */
export const PRONOMINAL_LEMMAS = { asseoir: 's’asseoir', dépêcher: 'se dépêcher', habiller: 's’habiller', lever: 'se lever', promener: 'se promener', reposer: 'se reposer' }
/** The verb list as learners look it up: pronominal verbs with se, sorted by the verb itself (se lever under l). */
export function listedVerbs() {
  const sortKey = (verb) => verb.replace(/^(?:se |s['’])/u, '')
  return knownVerbs().map((verb) => PRONOMINAL_LEMMAS[verb] ?? verb).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'fr') || a.localeCompare(b, 'fr'))
}

export function isKnownVerb(infinitive) {
  try { parse(infinitive); return true } catch { return false }
}

export function auxiliary(infinitive, { transitive = false } = {}) {
  const { base, pronominal } = parse(infinitive)
  if (pronominal) return 'être'
  if (transitive && DUAL_AUXILIARY.has(base)) return 'avoir'
  return ETRE_VERBS.has(base) ? 'être' : 'avoir'
}

/** Whether a word begins with a vowel sound for elision (j’, m’, t’, s’). */
export function startsWithVowelSound(word, infinitive = '') {
  const value = String(word ?? '').normalize('NFC')
  if (/^h/iu.test(value)) return !H_ASPIRE.has(String(infinitive).replace(/^(?:se |s['’])/u, ''))
  return /^[aeiouàâäéèêëîïôöùûüœæ]/iu.test(value)
}

function elide(pronoun, next, infinitive) {
  return ['je', 'me', 'te', 'se'].includes(pronoun) && startsWithVowelSound(next, infinitive) ? `${pronoun[0]}’${next}` : `${pronoun} ${next}`
}

/** Past participle agreed in gender and number. */
export function agreeParticiple(infinitive, { gender = 'm', plural = false } = {}) {
  const { model } = parse(infinitive)
  const pp = model.participlePast
  const key = `${gender === 'f' ? 'f' : 'm'}${plural ? 'p' : 's'}`
  if (model.ppForms) return model.ppForms[key]
  if (key === 'ms') return pp
  if (key === 'fs') return `${pp}e`
  if (key === 'mp') return /[sx]$/u.test(pp) ? pp : `${pp}s`
  return `${pp}es`
}

function simpleForms(model, tense, index) {
  switch (tense) {
    case 'présent': return model.present[index]
    case 'imparfait': return (model.imparfaitStems ?? [model.imparfaitStem]).map((stem) => join(stem, IMPARFAIT[index]))
    case 'passé simple': return model.psStem === undefined ? [] : [join(model.psStem, PASSE_SIMPLE[model.psType][index])]
    case 'futur simple': return model.future.map((stem) => `${stem}${FUTUR[index]}`)
    case 'conditionnel présent': return model.future.map((stem) => `${stem}${IMPARFAIT[index]}`)
    case 'subjonctif présent':
      if (model.subjonctif) return [model.subjonctif[index]]
      // je, tu, il, ils from the ils stem of the present; nous and vous as in the imparfait.
      return index === 3 || index === 4 ? [join(model.imparfaitStem, SUBJONCTIF[index])] : model.subjonctifStems.map((stem) => `${stem}${SUBJONCTIF[index]}`)
    default: throw new Error(`Temps inconnu : ${tense}`)
  }
}

const isPlural = (person, plural) => plural ?? ['nous', 'vous', 'ils'].includes(person)

/**
 * Every accepted form of a verb, without the subject pronoun.
 * agreement: { gender: 'm' | 'f', plural } for compound tenses with être;
 * when gender is omitted both are accepted (je suis allé / allée).
 * transitive: for monter, sortir… (a sorti le chien).
 */
export function conjugate(infinitive, tense, person, { gender, plural, transitive = false } = {}) {
  const { model, base, pronominal, infinitive: verb } = parse(infinitive)
  if (tense === 'impératif présent') {
    const index = IMPERATIVE_PERSONS.indexOf(person)
    if (index < 0) return []
    const forms = model.imperative[index] ?? []
    return pronominal ? forms.map((form) => `${form}-${IMPERATIVE_REFLEXIVE[index]}`) : forms
  }
  const index = PERSONS.indexOf(person)
  if (index < 0) throw new Error(`Personne inconnue : ${person}`)
  if (model.impersonal && person !== 'il') return []

  if (tense === 'futur proche' || tense === 'passé récent') {
    const infinitiveForm = pronominal ? elide(REFLEXIVE[index], base, base) : base
    const tail = tense === 'futur proche' ? infinitiveForm : startsWithVowelSound(infinitiveForm, base) ? `d’${infinitiveForm}` : `de ${infinitiveForm}`
    return conjugate(tense === 'futur proche' ? 'aller' : 'venir', 'présent', person).map((form) => `${form} ${tail}`)
  }

  let forms
  if (COMPOUND_TENSES[tense]) {
    const aux = auxiliary(verb, { transitive })
    const auxForms = simpleForms(aux === 'être' ? ETRE : AVOIR, COMPOUND_TENSES[tense], index)
    const genders = aux === 'être' ? (gender ? [gender] : ['m', 'f']) : ['m']
    const many = aux === 'être' ? isPlural(person, plural) : false
    const participles = variants(genders.map((g) => agreeParticiple(verb, { gender: g, plural: many })))
    forms = cartesian(auxForms, participles)
  } else {
    forms = simpleForms(model, tense, index)
  }
  forms = forms.filter(Boolean)
  return variants(pronominal ? forms.map((form) => elide(REFLEXIVE[index], form, verb)) : forms)
}

export function participle(infinitive, kind = 'passé') {
  const { model } = parse(infinitive)
  return kind === 'présent' ? model.participlePresent : [model.participlePast]
}

/** A conjugated form with its subject: « j’ai parlé », « elle est partie ». */
export function withSubject(person, form, { gender = 'm' } = {}) {
  const pronoun = person === 'il' ? (gender === 'f' ? 'elle' : 'il') : person === 'ils' ? (gender === 'f' ? 'elles' : 'ils') : person
  return elide(pronoun, form)
}

/** Normalises an answer for comparison: case, spaces, apostrophes, final punctuation. */
export function normalizeAnswer(value) {
  return String(value ?? '').normalize('NFC').toLocaleLowerCase('fr').replace(/['ʼ`´]/gu, '’').replace(/\s+/gu, ' ').replace(/[\s.!?;:,]+$/u, '').trim()
}

export function matchesAny(answer, accepted) {
  const value = normalizeAnswer(answer)
  return accepted.some((candidate) => normalizeAnswer(candidate) === value)
}

/** Reverse lookup stays derived from the engine, never stored with a word. */
export function analyzeForm(form, lemma) {
  if (!isKnownVerb(lemma) || !normalizeAnswer(form)) return []
  const analyses = []
  const add = (forms, analysis) => { if (matchesAny(form, forms)) analyses.push(analysis) }
  add([normalizeAnswer(lemma)], { tense: 'infinitif', person: null })
  add(participle(lemma, 'présent'), { tense: 'participe présent', person: null })
  for (const gender of ['m', 'f']) for (const plural of [false, true]) {
    add([agreeParticiple(lemma, { gender, plural })], { tense: 'participe passé', person: null, gender, plural })
  }
  for (const tense of TENSES) for (const person of PERSONS) {
    if (COMPOUND_TENSES[tense]) {
      for (const transitive of [false, true]) {
        if (auxiliary(lemma, { transitive }) === 'être') {
          const numbers = ['nous', 'vous', 'il'].includes(person) ? [false, true] : [person === 'ils']
          for (const gender of ['m', 'f']) for (const plural of numbers) {
            add(conjugate(lemma, tense, person, { gender, plural, transitive }), { tense, person, gender, plural })
          }
        } else add(conjugate(lemma, tense, person, { transitive }), { tense, person })
      }
    } else add(conjugate(lemma, tense, person), { tense, person })
  }
  return [...new Map(analyses.map((analysis) => [JSON.stringify(analysis), analysis])).values()]
}

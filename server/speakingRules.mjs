// Spoken-French correction rules shared by the local server and the interface.
// A correction counts as an error only when it maps to one of these rules and
// the difference is audible; everything else is shown as an expression tip.

export const SPEAKING_RULES = {
  'inf-after-verb': {
    label: '动词后用不定式',
    zh: 'pouvoir、devoir、vouloir、aller，以及 pour、sans、de、à 后面要接动词原形（不定式）。',
    // Cues give a conjugated form so the learner has to decide; one item keeps the conjugated form.
    seeds: [
      { prompt: 'Une machine ne peut pas ___ un humain.（提示：elle remplace）', answer: 'remplacer', why: 'pouvoir（peut）后面接不定式：ne peut pas remplacer。' },
      { prompt: 'Ils se forment pour ne pas ___ leur emploi.（提示：ils perdent）', answer: 'perdre', why: 'pour (ne pas) 后面接不定式 perdre，不能用变位或过去分词 perdu。' },
      { prompt: 'Depuis deux ans, elle ___ son collègue le vendredi.（提示：elle remplace）', answer: 'remplace', why: '这里 remplacer 是句子的主要动词，前面没有情态动词或介词，所以照常变位：elle remplace。' },
      { prompt: 'Ces métiers vont continuer d’___.（提示：ils existent）', answer: 'exister', why: 'continuer de 后面接不定式：continuer d’exister。' },
      { prompt: 'Il faut savoir s’___ très vite.（提示：on s’adapte）', answer: 'adapter', why: 'savoir 后面接不定式；代词式动词的不定式保留 se：savoir s’adapter。' },
    ],
  },
  'aux-etre': {
    label: '移动类动词用 être',
    zh: 'aller、venir、arriver、partir、rester、tomber、devenir 等的复合过去时用 être 作助动词。',
    seeds: [
      { prompt: 'Samedi, elle ___ au cinéma avec une amie.（aller，复合过去时）', answer: 'est allée', why: 'aller 的复合过去时用 être；用 être 时分词和主语配合，elle 是阴性单数，所以写 allée。' },
      { prompt: 'Nous ___ chez nous parce qu’il pleuvait.（rester，复合过去时，主语为两位女性）', answer: 'sommes restées', why: 'rester 用 être 作助动词；主语是两位女性，分词加 -es：restées。' },
      { prompt: 'Ils ___ très tôt le matin.（partir，复合过去时）', answer: 'sont partis', why: 'partir 用 être；主语 ils 是阳性复数，分词加 -s：partis。' },
    ],
  },
  'pc-imp': {
    label: '背景与事件',
    zh: '描写当时的情况、背景用未完成过去时（imparfait）；推进故事的事件用复合过去时（passé composé）。',
    seeds: [
      { prompt: 'Il ___ quand je suis sortie.（pleuvoir）', answer: 'pleuvait', why: '「当时正在下雨」是背景，用未完成过去时；打断它的事件（je suis sortie）才用复合过去时。' },
      { prompt: 'J’attendais le bus quand une voiture ___ devant moi.（s’arrêter）', answer: 's’est arrêtée', accept: ['s\'est arrêtée'], why: '「我在等车」是背景，「一辆车停下」是突然发生的事件，用复合过去时；代词式动词用 être，une voiture 阴性，分词加 e。' },
      { prompt: 'La salle ___ pleine, alors nous avons attendu la séance suivante.（être）', answer: 'était', why: '「放映厅是满的」描写当时的状态，用未完成过去时 était。' },
    ],
  },
  'tense-concord': {
    label: '时态一致',
    zh: '主句是过去时（j’ai trouvé、il a dit…），从句里的现在时通常要退到未完成过去时。',
    seeds: [
      { prompt: 'J’ai trouvé que le film ___ trop long.（être）', answer: 'était', why: '主句 j’ai trouvé 是过去时，从句里同一时间的判断退到未完成过去时：était。' },
      { prompt: 'Elle m’a dit qu’elle ___ le scénario.（aimer）', answer: 'aimait', why: '转述过去说的话，主句 elle m’a dit 是过去时，从句的现在时退成未完成过去时：aimait。' },
    ],
  },
  'relative-pronoun': {
    label: '关系代词',
    zh: '关系代词在从句里作直接宾语用 que；lequel / laquelle 前面要有介词（auquel、dans laquelle…）。',
    seeds: [
      { prompt: 'C’est la rue ___ vous voulez transformer.', answer: 'que', why: 'rue 在从句里是 transformer 的直接宾语，用 que；laquelle 只用在介词后面。' },
      { prompt: 'Le projet ___ je pense depuis un an va enfin commencer.', answer: 'auquel', why: 'penser à qqch，介词 à 和 lequel 合成 auquel（projet 是阳性单数）。' },
      { prompt: 'C’est un film ___ tout le monde parle.', answer: 'dont', why: 'parler de qqch，de + 关系代词合成 dont。' },
    ],
  },
  'ceux-celui': {
    label: 'celui / ceux',
    zh: '指复数的人要用 ceux（qui + 复数动词），单数才是 celui。',
    seeds: [
      { prompt: '___ qui vivent près du chantier ne sont pas contents.', answer: 'Ceux', why: '动词 vivent 是复数，指的是一群人，所以用复数的 ceux。' },
      { prompt: 'Parmi tous ces réalisateurs, ___ que je préfère, c’est Rohmer.', answer: 'celui', why: '只指一位导演（阳性单数），用 celui。' },
    ],
  },
  elision: {
    label: '元音前省音',
    zh: 'que、de、je、ne、le、la、si（+ il）在元音或哑音 h 前要省音：qu’il、d’abord、j’habite、s’il。',
    seeds: [
      { prompt: 'En tant ___ habitant du quartier, je suis concerné.', answer: 'qu’', accept: ['qu\''], why: 'habitant 以哑音 h 开头，que 要省音成 qu’：en tant qu’habitant。' },
      { prompt: 'Je ne sais pas ___ il viendra ce soir.（si）', answer: 's’', accept: ['s\''], why: 'si 只在 il / ils 前省音：s’il。' },
    ],
  },
  'verb-preposition': {
    label: '动词搭配的介词',
    zh: '有些动词有固定介词：renoncer à、dépendre de、penser à、s’intéresser à、avoir besoin de。',
    seeds: [
      { prompt: 'Nous avons renoncé ___ ce projet.', answer: 'à', why: 'renoncer 的固定搭配是 renoncer à qqch。' },
      { prompt: 'Tout dépend ___ budget.', answer: 'du', why: 'dépendre de qqch；de + le 合成 du。' },
      { prompt: 'Je m’intéresse beaucoup ___ cinéma japonais.', answer: 'au', why: 's’intéresser à qqch；à + le 合成 au。' },
    ],
  },
}

export const SPEAKING_RULE_IDS = Object.keys(SPEAKING_RULES)

// Frequent regular -er verbs. A conjugated form after a modal or preposition is
// only flagged when its infinitive is in this list, which keeps nouns such as
// « rue » or « porte » out of the detector.
const ER_VERBS = new Set(`
accepter accompagner acheter adapter adorer aider aimer ajouter aller amener amuser annoncer appeler apporter
apprécier approcher arrêter arriver assister attraper augmenter avancer baisser bouger briller cacher calculer
casser chanter changer chercher choisir commencer comparer compter conseiller consommer continuer contribuer
coûter creuser critiquer danser décider décrire demander dépenser déplacer déranger désirer dessiner développer
deviner diminuer discuter donner durer échanger écouter éclairer économiser éduquer embrasser emmener empêcher
employer emprunter encourager enregistrer enseigner entrer envoyer espérer essayer éviter exister expliquer
exprimer fermer filmer former fumer gagner garder gaspiller gérer gouverner habiter hésiter imaginer imposer
inciter informer inspirer installer intéresser inventer inviter jeter jouer juger laisser lancer laver lever
limiter louer manger manquer marcher mélanger mener monter montrer nager noter observer oublier organiser
oser parler participer partager passer payer penser perturber photographier placer pleurer polluer porter
poser pousser pratiquer préférer préparer présenter préserver prêter prier profiter progresser projeter
protéger quitter raconter rappeler rater recommander recycler refuser regarder régler regretter remarquer
remercier remplacer rencontrer rentrer renoncer réparer répéter reposer respecter respirer rester retourner
retrouver réussir rêver risquer sauver sembler signer soigner souhaiter supporter supprimer tâcher téléphoner
terminer tirer tomber toucher tourner transformer travailler traverser tromper trouver tuer utiliser valoriser
vérifier visiter voler voyager
`.trim().split(/\s+/))

// Past participles whose infinitive sounds clearly different.
const PARTICIPLE_TO_INFINITIVE = {
  perdu: 'perdre', pris: 'prendre', mis: 'mettre', fait: 'faire', dit: 'dire', vu: 'voir', venu: 'venir',
  lu: 'lire', écrit: 'écrire', compris: 'comprendre', eu: 'avoir', été: 'être', vécu: 'vivre', su: 'savoir',
}

const ETRE_FOR_AVOIR = { a: 'est', ai: 'suis', as: 'es', avons: 'sommes', avez: 'êtes', ont: 'sont' }
const ETRE_PARTICIPLES = /^(allée?s?|venue?s?|arrivée?s?|partie?s?|restée?s?|tombée?s?|née?s?|morte?s?|devenue?s?|entrée?s?|revenue?s?|parvenue?s?)$/u
const PREPOSITIONS_BEFORE_RELATIVE = new Set(['à', 'de', 'pour', 'avec', 'sans', 'dans', 'sur', 'par', 'chez', 'entre', 'parmi', 'vers', 'selon', 'contre', 'sous', 'après', 'avant', 'devant', 'derrière', 'grâce'])
const VOWEL_START = /^[aeiouyéèêëàâîïôûœæ]/u
const MUTE_H_WORDS = new Set(['habitant', 'habitants', 'habitante', 'habitantes', 'habite', 'habitez', 'habitons', 'homme', 'hommes', 'heure', 'heures', 'histoire', 'histoires', 'hôpital', 'hiver', 'habitude', 'humain', 'humains', 'hôtel', 'herbe', 'image', 'idée'])

const MODALS = String.raw`peu[tx]|peuvent|pouvons|pouvez|pourrais|pourrait|pourraient|pourrions|pourriez|doi[st]|doivent|devons|devez|devrais|devrait|devraient|veu[tx]|veulent|voulons|voulez|voudrais|voudrait|faut|faudrait|vais|vas|va|vont|allons|allez|sais|sait|savent`
// Bare « de » and « à » are left out: « un film de danse » would read as a verb.
const PREPS = String.raw`pour|sans|afin\s+de|avant\s+de|continuer\s+d[e'’]|continue\s+d[e'’]|commencer\s+à|commence\s+à|essayer\s+de|essaie\s+de|décider\s+de`
const NEGATION = String.raw`(?:(?:ne|n['’])\s*)?(?:(?:pas|plus|jamais|rien)\s+)?`
const PRONOMINAL = String.raw`(?:(?:me|te|se|nous|vous|y|en|m['’]|t['’]|s['’])\s*){0,2}`
const OBJECT_CLITICS = String.raw`(?:(?:me|te|se|nous|vous|le|la|les|lui|leur|y|en|m['’]|t['’]|s['’]|l['’])\s*){0,2}`

function stripAccents(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '')
}

/** A coarse spoken-form key: forms that sound the same get the same key. */
export function phoneticKey(word) {
  let value = word.toLocaleLowerCase('fr').replace(/[’']/gu, "'").replace(/[^\p{L}']/gu, '')
  value = value.replace(/(ées|és|ée|é|er|ez|ais|ait|aient|ai)$/u, 'É')
  value = stripAccents(value).replace(/É$/u, '#')
  if (!value.endsWith('#')) value = value.replace(/(ent|es|e|s|x|t|d)$/u, '')
  return value || word.toLocaleLowerCase('fr')
}

function words(value) {
  return value.split(/[\s,.;:!?«»"()]+/u).filter(Boolean)
}

/** True when two spans differ only in spelling that the ear cannot hear. */
export function isHomophoneOnly(original, revised) {
  const left = words(original)
  const right = words(revised)
  if (left.length !== right.length || !left.length) return false
  return left.every((word, index) => phoneticKey(word) === phoneticKey(right[index]))
}

function infinitiveFor(form) {
  const lower = form.toLocaleLowerCase('fr')
  if (PARTICIPLE_TO_INFINITIVE[lower]) return PARTICIPLE_TO_INFINITIVE[lower]
  for (const ending of ['ent', 'es', 'e']) {
    if (!lower.endsWith(ending)) continue
    const candidate = `${lower.slice(0, -ending.length)}er`
    if (ER_VERBS.has(candidate)) return candidate
  }
  return undefined
}

function finding(ruleId, text, index, original, revised) {
  return { ruleId, kind: 'error', start: index, original, revised, source: 'rule' }
}

/**
 * Deterministic detectors for audible errors in a confirmed transcript.
 * Returns spans in the given text; never invents an error it cannot locate.
 */
export function detectSpeakingErrors(text) {
  const results = []
  const seen = new Set()
  const push = (item) => {
    const key = `${item.start}:${item.original}`
    if (seen.has(key) || !text.includes(item.original)) return
    seen.add(key)
    results.push(item)
  }

  const verbAfter = (pattern, clitics) => new RegExp(String.raw`(?<![\p{L}])(${pattern})(?:\s+|(?<=['’]))${NEGATION}(${clitics})(\p{L}+)(?![\p{L}])`, 'giu')
  for (const [pattern, clitics] of [[MODALS, OBJECT_CLITICS], [PREPS, PRONOMINAL]]) {
    for (const match of text.matchAll(verbAfter(pattern, clitics))) {
      const verb = match[3]
      if (/(er|ir|re|oir)$/iu.test(verb)) continue
      const infinitive = infinitiveFor(verb)
      if (!infinitive) continue
      const start = match.index + match[0].length - verb.length
      push(finding('inf-after-verb', text, start, verb, infinitive))
    }
  }

  for (const match of text.matchAll(/(?<![\p{L}])(a|ai|as|avons|avez|ont)\s+(\p{L}+)(?![\p{L}])/giu)) {
    if (!ETRE_PARTICIPLES.test(match[2].toLocaleLowerCase('fr'))) continue
    const auxiliary = match[1].toLocaleLowerCase('fr')
    push(finding('aux-etre', text, match.index, match[0], `${ETRE_FOR_AVOIR[auxiliary]} ${match[2]}`))
  }

  for (const match of text.matchAll(/(\p{L}+)?\s*(?<![\p{L}])(lequel|laquelle|lesquels|lesquelles)\s+(je|j['’]|tu|il|elle|on|nous|vous|ils|elles)(?![\p{L}])/giu)) {
    const previous = match[1]?.toLocaleLowerCase('fr')
    if (previous && PREPOSITIONS_BEFORE_RELATIVE.has(previous)) continue
    const relative = match[2]
    const start = match.index + match[0].indexOf(relative)
    const subject = match[3]
    push(finding('relative-pronoun', text, start, `${relative} ${subject}`, `${VOWEL_START.test(subject) ? 'qu’' : 'que '}${subject}`))
  }

  for (const match of text.matchAll(/(?<![\p{L}])celui\s+qui\s+(\p{L}+ent)(?![\p{L}])/giu)) {
    push(finding('ceux-celui', text, match.index, match[0], match[0].replace(/^celui/iu, 'ceux')))
  }

  for (const match of text.matchAll(/(?<![\p{L}])(que|de|je|me|te|se|ne|le|la)\s+(\p{L}+)/giu)) {
    const next = match[2].toLocaleLowerCase('fr')
    const elidable = VOWEL_START.test(next) || MUTE_H_WORDS.has(next)
    if (!elidable || /^(onze|oui|ouate|y)$/u.test(next)) continue
    if (/^(le|la)$/iu.test(match[1]) && !/^(homme|histoire|heure|hôpital|hiver|habitude|idée|image|école|église|été|eau|avis)/u.test(next)) continue
    const short = `${match[1].slice(0, -1)}’`
    push(finding('elision', text, match.index, match[0], `${short}${match[2]}`))
  }
  for (const match of text.matchAll(/(?<![\p{L}])si\s+(ils?)(?![\p{L}])/giu)) {
    push(finding('elision', text, match.index, match[0], `s’${match[1]}`))
  }

  for (const match of text.matchAll(/(?<![\p{L}])(ai|as|a|avons|avez|ont)\s+(trouvé|pensé|cru|dit|expliqué|compris|su|remarqué)\s+que\s+(c['’]est|il est|elle est|ils sont|elles sont|on est)(?![\p{L}])/giu)) {
    const clause = match[3]
    const past = clause.replace(/c['’]est$/iu, 'c’était').replace(/ est$/iu, ' était').replace(/ sont$/iu, ' étaient')
    push({ ...finding('tense-concord', text, match.index + match[0].lastIndexOf(clause), clause, past), kind: 'suggestion' })
  }

  return results.sort((left, right) => left.start - right.start)
}

/**
 * Validates one model-proposed issue against the confirmed segment it cites.
 * Returns undefined when the issue cannot be anchored or is inaudible.
 */
export function acceptModelIssue(issue, segments) {
  if (!issue || typeof issue !== 'object') return undefined
  const segment = segments[issue.segmentIndex]
  const original = typeof issue.original === 'string' ? issue.original.trim() : ''
  const revised = typeof issue.revised === 'string' ? issue.revised.trim() : ''
  if (typeof segment !== 'string' || !original || !revised || original === revised) return undefined
  if (!segment.includes(original) || original.length > 80 || revised.length > 120) return undefined
  if (isHomophoneOnly(original, revised)) return undefined
  const known = typeof issue.ruleId === 'string' && SPEAKING_RULE_IDS.includes(issue.ruleId)
  const kind = issue.kind === 'error' && known ? 'error' : 'suggestion'
  const note = kind === 'suggestion' && typeof issue.noteZh === 'string' ? issue.noteZh.trim().slice(0, 80) : undefined
  return {
    segmentIndex: issue.segmentIndex, original, revised, kind,
    ruleId: kind === 'error' ? issue.ruleId : undefined,
    noteZh: note || undefined, source: 'codex',
  }
}

const INFINITIVE_TO_PARTICIPLE = Object.fromEntries(Object.entries(PARTICIPLE_TO_INFINITIVE).map(([participle, infinitive]) => [infinitive, participle]))
const AVOIR_FOR_ETRE = Object.fromEntries(Object.entries(ETRE_FOR_AVOIR).map(([avoir, etre]) => [etre, avoir]))

/**
 * Places where Whisper may have silently "corrected" the learner: a correct
 * form that a typical error would replace. The learner listens and chooses.
 */
export function findSuspectSpots(text) {
  const spots = []
  const verbAfter = (pattern, clitics) => new RegExp(String.raw`(?<![\p{L}])(${pattern})(?:\s+|(?<=['’]))${NEGATION}(${clitics})(\p{L}+)(?![\p{L}])`, 'giu')
  for (const [pattern, clitics] of [[MODALS, OBJECT_CLITICS], [PREPS, PRONOMINAL]]) {
    for (const match of text.matchAll(verbAfter(pattern, clitics))) {
      const verb = match[3]
      const lower = verb.toLocaleLowerCase('fr')
      const alternative = ER_VERBS.has(lower) ? `${verb.slice(0, -2)}e` : INFINITIVE_TO_PARTICIPLE[lower]
      if (!alternative) continue
      spots.push({ ruleId: 'inf-after-verb', start: match.index + match[0].length - verb.length, heard: verb, alternative })
    }
  }
  for (const match of text.matchAll(/(?<![\p{L}])(suis|es|est|sommes|êtes|sont)\s+(\p{L}+)(?![\p{L}])/giu)) {
    if (!ETRE_PARTICIPLES.test(match[2].toLocaleLowerCase('fr'))) continue
    const auxiliary = match[1].toLocaleLowerCase('fr')
    spots.push({ ruleId: 'aux-etre', start: match.index, heard: match[0], alternative: `${AVOIR_FOR_ETRE[auxiliary]} ${match[2]}` })
  }
  return spots.sort((left, right) => left.start - right.start)
}

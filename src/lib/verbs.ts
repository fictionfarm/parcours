import { db, type ParcoursDatabase } from '@/db/db'
import type { VerbTenseKey } from '@/data/verbTenses'
import { addLocalDays, toLocalISODate } from '@/lib/dates'
import { createId } from '@/lib/ids'
import { buildEvidenceEvent, deriveSkillState } from '@/lib/learningEvidence'
import { expandVerbFormVariants, isVerbAnswerCorrect, normalizeVerbAnswer } from '@/lib/verbAnswerValidation'
export { acceptedVerbAnswers, expandVerbFormVariants, isVerbAnswerCorrect, normalizeVerbAnswer } from '@/lib/verbAnswerValidation'
import type { ErrorEntry, VerbConjugationAttempt, VerbEntry, VocabularyEntry } from '@/types/domain'

export type VerbForms = Record<string, Record<string, string>>

type CoreVerbSeed = Omit<VerbEntry, 'createdAt' | 'updatedAt' | 'formsJson'> & {
  forms: VerbForms
}

const personal = (
  je: string,
  tu: string,
  thirdSingular: string,
  nous: string,
  vous: string,
  thirdPlural: string,
) => ({
  je,
  tu,
  'il/elle/on': thirdSingular,
  nous,
  vous,
  'ils/elles': thirdPlural,
})

const imperative = (tu: string, nous: string, vous: string) => ({ tu, nous, vous })

const ETRE_BASE_FORMS: VerbForms = {
  présent: personal('suis', 'es', 'est', 'sommes', 'êtes', 'sont'),
  imparfait: personal('étais', 'étais', 'était', 'étions', 'étiez', 'étaient'),
  'passé simple': personal('fus', 'fus', 'fut', 'fûmes', 'fûtes', 'furent'),
  'futur simple': personal('serai', 'seras', 'sera', 'serons', 'serez', 'seront'),
  'conditionnel présent': personal('serais', 'serais', 'serait', 'serions', 'seriez', 'seraient'),
  'subjonctif présent': personal('sois', 'sois', 'soit', 'soyons', 'soyez', 'soient'),
  'subjonctif imparfait': personal('fusse', 'fusses', 'fût', 'fussions', 'fussiez', 'fussent'),
  'impératif présent': imperative('sois', 'soyons', 'soyez'),
}

const AVOIR_BASE_FORMS: VerbForms = {
  présent: personal('ai', 'as', 'a', 'avons', 'avez', 'ont'),
  imparfait: personal('avais', 'avais', 'avait', 'avions', 'aviez', 'avaient'),
  'passé simple': personal('eus', 'eus', 'eut', 'eûmes', 'eûtes', 'eurent'),
  'futur simple': personal('aurai', 'auras', 'aura', 'aurons', 'aurez', 'auront'),
  'conditionnel présent': personal('aurais', 'aurais', 'aurait', 'aurions', 'auriez', 'auraient'),
  'subjonctif présent': personal('aie', 'aies', 'ait', 'ayons', 'ayez', 'aient'),
  'subjonctif imparfait': personal('eusse', 'eusses', 'eût', 'eussions', 'eussiez', 'eussent'),
  'impératif présent': imperative('aie', 'ayons', 'ayez'),
}

const LEGACY_CORE_VERBS: CoreVerbSeed[] = [
  {
    id: 'verb-etre',
    lemma: 'être',
    meaning: '是；处于',
    group: 'auxiliary',
    auxiliary: 'avoir',
    pastParticiple: 'été',
    presentParticiple: 'étant',
    pronominal: false,
    level: 'A1',
    source: 'Parcours 核心法语参考 · OQLF 时态体系',
    forms: ETRE_BASE_FORMS,
  },
  {
    id: 'verb-avoir',
    lemma: 'avoir',
    meaning: '有',
    group: 'auxiliary',
    auxiliary: 'avoir',
    pastParticiple: 'eu',
    presentParticiple: 'ayant',
    pronominal: false,
    level: 'A1',
    source: 'Parcours 核心法语参考 · OQLF 时态体系',
    forms: AVOIR_BASE_FORMS,
  },
  {
    id: 'verb-aller',
    lemma: 'aller',
    meaning: '去',
    group: 'third',
    auxiliary: 'être',
    pastParticiple: 'allé',
    presentParticiple: 'allant',
    pronominal: false,
    level: 'A1',
    source: 'Parcours 核心法语参考 · OQLF 时态体系',
    forms: {
      présent: personal('vais', 'vas', 'va', 'allons', 'allez', 'vont'),
      imparfait: personal('allais', 'allais', 'allait', 'allions', 'alliez', 'allaient'),
      'passé simple': personal('allai', 'allas', 'alla', 'allâmes', 'allâtes', 'allèrent'),
      'futur simple': personal('irai', 'iras', 'ira', 'irons', 'irez', 'iront'),
      'conditionnel présent': personal('irais', 'irais', 'irait', 'irions', 'iriez', 'iraient'),
      'subjonctif présent': personal('aille', 'ailles', 'aille', 'allions', 'alliez', 'aillent'),
      'subjonctif imparfait': personal('allasse', 'allasses', 'allât', 'allassions', 'allassiez', 'allassent'),
      'impératif présent': imperative('va', 'allons', 'allez'),
    },
  },
  {
    id: 'verb-faire',
    lemma: 'faire',
    meaning: '做；使',
    group: 'third',
    auxiliary: 'avoir',
    pastParticiple: 'fait',
    presentParticiple: 'faisant',
    pronominal: false,
    level: 'A1',
    source: 'Parcours 核心法语参考 · OQLF 时态体系',
    forms: {
      présent: personal('fais', 'fais', 'fait', 'faisons', 'faites', 'font'),
      imparfait: personal('faisais', 'faisais', 'faisait', 'faisions', 'faisiez', 'faisaient'),
      'passé simple': personal('fis', 'fis', 'fit', 'fîmes', 'fîtes', 'firent'),
      'futur simple': personal('ferai', 'feras', 'fera', 'ferons', 'ferez', 'feront'),
      'conditionnel présent': personal('ferais', 'ferais', 'ferait', 'ferions', 'feriez', 'feraient'),
      'subjonctif présent': personal('fasse', 'fasses', 'fasse', 'fassions', 'fassiez', 'fassent'),
      'subjonctif imparfait': personal('fisse', 'fisses', 'fît', 'fissions', 'fissiez', 'fissent'),
      'impératif présent': imperative('fais', 'faisons', 'faites'),
    },
  },
  {
    id: 'verb-parler',
    lemma: 'parler',
    meaning: '说；交谈',
    group: 'first',
    auxiliary: 'avoir',
    pastParticiple: 'parlé',
    presentParticiple: 'parlant',
    pronominal: false,
    level: 'A1',
    source: 'Parcours 核心法语参考 · 第一组范式',
    forms: {
      présent: personal('parle', 'parles', 'parle', 'parlons', 'parlez', 'parlent'),
      imparfait: personal('parlais', 'parlais', 'parlait', 'parlions', 'parliez', 'parlaient'),
      'passé simple': personal('parlai', 'parlas', 'parla', 'parlâmes', 'parlâtes', 'parlèrent'),
      'futur simple': personal('parlerai', 'parleras', 'parlera', 'parlerons', 'parlerez', 'parleront'),
      'conditionnel présent': personal('parlerais', 'parlerais', 'parlerait', 'parlerions', 'parleriez', 'parleraient'),
      'subjonctif présent': personal('parle', 'parles', 'parle', 'parlions', 'parliez', 'parlent'),
      'subjonctif imparfait': personal('parlasse', 'parlasses', 'parlât', 'parlassions', 'parlassiez', 'parlassent'),
      'impératif présent': imperative('parle', 'parlons', 'parlez'),
    },
  },
  {
    id: 'verb-finir',
    lemma: 'finir',
    meaning: '完成；结束',
    group: 'second',
    auxiliary: 'avoir',
    pastParticiple: 'fini',
    presentParticiple: 'finissant',
    pronominal: false,
    level: 'A1',
    source: 'Parcours 核心法语参考 · 第二组范式',
    forms: {
      présent: personal('finis', 'finis', 'finit', 'finissons', 'finissez', 'finissent'),
      imparfait: personal('finissais', 'finissais', 'finissait', 'finissions', 'finissiez', 'finissaient'),
      'passé simple': personal('finis', 'finis', 'finit', 'finîmes', 'finîtes', 'finirent'),
      'futur simple': personal('finirai', 'finiras', 'finira', 'finirons', 'finirez', 'finiront'),
      'conditionnel présent': personal('finirais', 'finirais', 'finirait', 'finirions', 'finiriez', 'finiraient'),
      'subjonctif présent': personal('finisse', 'finisses', 'finisse', 'finissions', 'finissiez', 'finissent'),
      'subjonctif imparfait': personal('finisse', 'finisses', 'finît', 'finissions', 'finissiez', 'finissent'),
      'impératif présent': imperative('finis', 'finissons', 'finissez'),
    },
  },
  {
    id: 'verb-prendre',
    lemma: 'prendre',
    meaning: '拿；乘坐；做出',
    group: 'third',
    auxiliary: 'avoir',
    pastParticiple: 'pris',
    presentParticiple: 'prenant',
    pronominal: false,
    level: 'A2',
    source: 'Parcours 核心法语参考 · 高频第三组范式',
    forms: {
      présent: personal('prends', 'prends', 'prend', 'prenons', 'prenez', 'prennent'),
      imparfait: personal('prenais', 'prenais', 'prenait', 'prenions', 'preniez', 'prenaient'),
      'passé simple': personal('pris', 'pris', 'prit', 'prîmes', 'prîtes', 'prirent'),
      'futur simple': personal('prendrai', 'prendras', 'prendra', 'prendrons', 'prendrez', 'prendront'),
      'conditionnel présent': personal('prendrais', 'prendrais', 'prendrait', 'prendrions', 'prendriez', 'prendraient'),
      'subjonctif présent': personal('prenne', 'prennes', 'prenne', 'prenions', 'preniez', 'prennent'),
      'subjonctif imparfait': personal('prisse', 'prisses', 'prît', 'prissions', 'prissiez', 'prissent'),
      'impératif présent': imperative('prends', 'prenons', 'prenez'),
    },
  },
  {
    id: 'verb-venir',
    lemma: 'venir',
    meaning: '来',
    group: 'third',
    auxiliary: 'être',
    pastParticiple: 'venu',
    presentParticiple: 'venant',
    pronominal: false,
    level: 'A2',
    source: 'Parcours 核心法语参考 · 高频第三组范式',
    forms: {
      présent: personal('viens', 'viens', 'vient', 'venons', 'venez', 'viennent'),
      imparfait: personal('venais', 'venais', 'venait', 'venions', 'veniez', 'venaient'),
      'passé simple': personal('vins', 'vins', 'vint', 'vînmes', 'vîntes', 'vinrent'),
      'futur simple': personal('viendrai', 'viendras', 'viendra', 'viendrons', 'viendrez', 'viendront'),
      'conditionnel présent': personal('viendrais', 'viendrais', 'viendrait', 'viendrions', 'viendriez', 'viendraient'),
      'subjonctif présent': personal('vienne', 'viennes', 'vienne', 'venions', 'veniez', 'viennent'),
      'subjonctif imparfait': personal('vinsse', 'vinsses', 'vînt', 'vinssions', 'vinssiez', 'vinssent'),
      'impératif présent': imperative('viens', 'venons', 'venez'),
    },
  },
]

function regularErForms(lemma: string): VerbForms {
  const stem = lemma.slice(0, -2)
  return {
    présent: personal(`${stem}e`, `${stem}es`, `${stem}e`, `${stem}ons`, `${stem}ez`, `${stem}ent`),
    imparfait: personal(`${stem}ais`, `${stem}ais`, `${stem}ait`, `${stem}ions`, `${stem}iez`, `${stem}aient`),
    'passé simple': personal(`${stem}ai`, `${stem}as`, `${stem}a`, `${stem}âmes`, `${stem}âtes`, `${stem}èrent`),
    'futur simple': personal(`${lemma}ai`, `${lemma}as`, `${lemma}a`, `${lemma}ons`, `${lemma}ez`, `${lemma}ont`),
    'conditionnel présent': personal(`${lemma}ais`, `${lemma}ais`, `${lemma}ait`, `${lemma}ions`, `${lemma}iez`, `${lemma}aient`),
    'subjonctif présent': personal(`${stem}e`, `${stem}es`, `${stem}e`, `${stem}ions`, `${stem}iez`, `${stem}ent`),
    'subjonctif imparfait': personal(`${stem}asse`, `${stem}asses`, `${stem}ât`, `${stem}assions`, `${stem}assiez`, `${stem}assent`),
    'impératif présent': imperative(`${stem}e`, `${stem}ons`, `${stem}ez`),
  }
}

function regularIrForms(lemma: string): VerbForms {
  const stem = lemma.slice(0, -2)
  return {
    présent: personal(`${stem}is`, `${stem}is`, `${stem}it`, `${stem}issons`, `${stem}issez`, `${stem}issent`),
    imparfait: personal(`${stem}issais`, `${stem}issais`, `${stem}issait`, `${stem}issions`, `${stem}issiez`, `${stem}issaient`),
    'passé simple': personal(`${stem}is`, `${stem}is`, `${stem}it`, `${stem}îmes`, `${stem}îtes`, `${stem}irent`),
    'futur simple': personal(`${lemma}ai`, `${lemma}as`, `${lemma}a`, `${lemma}ons`, `${lemma}ez`, `${lemma}ont`),
    'conditionnel présent': personal(`${lemma}ais`, `${lemma}ais`, `${lemma}ait`, `${lemma}ions`, `${lemma}iez`, `${lemma}aient`),
    'subjonctif présent': personal(`${stem}isse`, `${stem}isses`, `${stem}isse`, `${stem}issions`, `${stem}issiez`, `${stem}issent`),
    'subjonctif imparfait': personal(`${stem}isse`, `${stem}isses`, `${stem}ît`, `${stem}issions`, `${stem}issiez`, `${stem}issent`),
    'impératif présent': imperative(`${stem}is`, `${stem}issons`, `${stem}issez`),
  }
}

function regularSeed(input: {
  lemma: string; meaning: string; group: 'first' | 'second'; pastParticiple: string; presentParticiple: string;
  auxiliary?: 'avoir' | 'être'; level?: 'A1' | 'A2' | 'B1' | 'B2'
}): CoreVerbSeed {
  return {
    id: `verb-${input.lemma.normalize('NFD').replace(/\p{M}/gu, '')}`,
    lemma: input.lemma,
    meaning: input.meaning,
    group: input.group,
    auxiliary: input.auxiliary ?? 'avoir',
    pastParticiple: input.pastParticiple,
    presentParticiple: input.presentParticiple,
    pronominal: false,
    level: input.level ?? 'A1',
    source: `Parcours 核心法语参考 · ${input.group === 'first' ? '第一组' : '第二组'}完整范式`,
    forms: input.group === 'first' ? regularErForms(input.lemma) : regularIrForms(input.lemma),
  }
}

const EXPANDED_CORE_VERBS: CoreVerbSeed[] = [
  regularSeed({ lemma: 'aimer', meaning: '喜欢；爱', group: 'first', pastParticiple: 'aimé', presentParticiple: 'aimant' }),
  regularSeed({ lemma: 'travailler', meaning: '工作；学习', group: 'first', pastParticiple: 'travaillé', presentParticiple: 'travaillant' }),
  regularSeed({ lemma: 'regarder', meaning: '看；观看', group: 'first', pastParticiple: 'regardé', presentParticiple: 'regardant' }),
  regularSeed({ lemma: 'écouter', meaning: '听', group: 'first', pastParticiple: 'écouté', presentParticiple: 'écoutant' }),
  regularSeed({ lemma: 'habiter', meaning: '居住', group: 'first', pastParticiple: 'habité', presentParticiple: 'habitant' }),
  regularSeed({ lemma: 'demander', meaning: '询问；请求', group: 'first', pastParticiple: 'demandé', presentParticiple: 'demandant' }),
  regularSeed({ lemma: 'trouver', meaning: '找到；认为', group: 'first', pastParticiple: 'trouvé', presentParticiple: 'trouvant' }),
  regularSeed({ lemma: 'penser', meaning: '思考；认为', group: 'first', pastParticiple: 'pensé', presentParticiple: 'pensant' }),
  regularSeed({ lemma: 'jouer', meaning: '玩；演奏', group: 'first', pastParticiple: 'joué', presentParticiple: 'jouant' }),
  regularSeed({ lemma: 'rester', meaning: '留下；保持', group: 'first', pastParticiple: 'resté', presentParticiple: 'restant', auxiliary: 'être' }),
  regularSeed({ lemma: 'choisir', meaning: '选择', group: 'second', pastParticiple: 'choisi', presentParticiple: 'choisissant', level: 'A2' }),
  regularSeed({ lemma: 'réussir', meaning: '成功；通过', group: 'second', pastParticiple: 'réussi', presentParticiple: 'réussissant', level: 'A2' }),
  regularSeed({ lemma: 'réfléchir', meaning: '思考；反思', group: 'second', pastParticiple: 'réfléchi', presentParticiple: 'réfléchissant', level: 'A2' }),
  {
    id: 'verb-sortir', lemma: 'sortir', meaning: '出去；拿出', group: 'third', auxiliary: 'être', pastParticiple: 'sorti', presentParticiple: 'sortant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('sors', 'sors', 'sort', 'sortons', 'sortez', 'sortent'), imparfait: personal('sortais', 'sortais', 'sortait', 'sortions', 'sortiez', 'sortaient'), 'passé simple': personal('sortis', 'sortis', 'sortit', 'sortîmes', 'sortîtes', 'sortirent'), 'futur simple': personal('sortirai', 'sortiras', 'sortira', 'sortirons', 'sortirez', 'sortiront'), 'conditionnel présent': personal('sortirais', 'sortirais', 'sortirait', 'sortirions', 'sortiriez', 'sortiraient'), 'subjonctif présent': personal('sorte', 'sortes', 'sorte', 'sortions', 'sortiez', 'sortent'), 'subjonctif imparfait': personal('sortisse', 'sortisses', 'sortît', 'sortissions', 'sortissiez', 'sortissent'), 'impératif présent': imperative('sors', 'sortons', 'sortez') },
  },
  {
    id: 'verb-partir', lemma: 'partir', meaning: '离开；出发', group: 'third', auxiliary: 'être', pastParticiple: 'parti', presentParticiple: 'partant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('pars', 'pars', 'part', 'partons', 'partez', 'partent'), imparfait: personal('partais', 'partais', 'partait', 'partions', 'partiez', 'partaient'), 'passé simple': personal('partis', 'partis', 'partit', 'partîmes', 'partîtes', 'partirent'), 'futur simple': personal('partirai', 'partiras', 'partira', 'partirons', 'partirez', 'partiront'), 'conditionnel présent': personal('partirais', 'partirais', 'partirait', 'partirions', 'partiriez', 'partiraient'), 'subjonctif présent': personal('parte', 'partes', 'parte', 'partions', 'partiez', 'partent'), 'subjonctif imparfait': personal('partisse', 'partisses', 'partît', 'partissions', 'partissiez', 'partissent'), 'impératif présent': imperative('pars', 'partons', 'partez') },
  },
  {
    id: 'verb-pouvoir', lemma: 'pouvoir', meaning: '能；可以', group: 'third', auxiliary: 'avoir', pastParticiple: 'pu', presentParticiple: 'pouvant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('peux', 'peux', 'peut', 'pouvons', 'pouvez', 'peuvent'), imparfait: personal('pouvais', 'pouvais', 'pouvait', 'pouvions', 'pouviez', 'pouvaient'), 'passé simple': personal('pus', 'pus', 'put', 'pûmes', 'pûtes', 'purent'), 'futur simple': personal('pourrai', 'pourras', 'pourra', 'pourrons', 'pourrez', 'pourront'), 'conditionnel présent': personal('pourrais', 'pourrais', 'pourrait', 'pourrions', 'pourriez', 'pourraient'), 'subjonctif présent': personal('puisse', 'puisses', 'puisse', 'puissions', 'puissiez', 'puissent'), 'subjonctif imparfait': personal('pusse', 'pusses', 'pût', 'pussions', 'pussiez', 'pussent') },
  },
  {
    id: 'verb-vouloir', lemma: 'vouloir', meaning: '想要；愿意', group: 'third', auxiliary: 'avoir', pastParticiple: 'voulu', presentParticiple: 'voulant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('veux', 'veux', 'veut', 'voulons', 'voulez', 'veulent'), imparfait: personal('voulais', 'voulais', 'voulait', 'voulions', 'vouliez', 'voulaient'), 'passé simple': personal('voulus', 'voulus', 'voulut', 'voulûmes', 'voulûtes', 'voulurent'), 'futur simple': personal('voudrai', 'voudras', 'voudra', 'voudrons', 'voudrez', 'voudront'), 'conditionnel présent': personal('voudrais', 'voudrais', 'voudrait', 'voudrions', 'voudriez', 'voudraient'), 'subjonctif présent': personal('veuille', 'veuilles', 'veuille', 'voulions', 'vouliez', 'veuillent'), 'subjonctif imparfait': personal('voulusse', 'voulusses', 'voulût', 'voulussions', 'voulussiez', 'voulussent'), 'impératif présent': imperative('veuille', 'voulons', 'veuillez') },
  },
  {
    id: 'verb-devoir', lemma: 'devoir', meaning: '必须；欠', group: 'third', auxiliary: 'avoir', pastParticiple: 'dû', presentParticiple: 'devant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('dois', 'dois', 'doit', 'devons', 'devez', 'doivent'), imparfait: personal('devais', 'devais', 'devait', 'devions', 'deviez', 'devaient'), 'passé simple': personal('dus', 'dus', 'dut', 'dûmes', 'dûtes', 'durent'), 'futur simple': personal('devrai', 'devras', 'devra', 'devrons', 'devrez', 'devront'), 'conditionnel présent': personal('devrais', 'devrais', 'devrait', 'devrions', 'devriez', 'devraient'), 'subjonctif présent': personal('doive', 'doives', 'doive', 'devions', 'deviez', 'doivent'), 'subjonctif imparfait': personal('dusse', 'dusses', 'dût', 'dussions', 'dussiez', 'dussent') },
  },
  {
    id: 'verb-savoir', lemma: 'savoir', meaning: '知道；会', group: 'third', auxiliary: 'avoir', pastParticiple: 'su', presentParticiple: 'sachant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('sais', 'sais', 'sait', 'savons', 'savez', 'savent'), imparfait: personal('savais', 'savais', 'savait', 'savions', 'saviez', 'savaient'), 'passé simple': personal('sus', 'sus', 'sut', 'sûmes', 'sûtes', 'surent'), 'futur simple': personal('saurai', 'sauras', 'saura', 'saurons', 'saurez', 'sauront'), 'conditionnel présent': personal('saurais', 'saurais', 'saurait', 'saurions', 'sauriez', 'sauraient'), 'subjonctif présent': personal('sache', 'saches', 'sache', 'sachions', 'sachiez', 'sachent'), 'subjonctif imparfait': personal('susse', 'susses', 'sût', 'sussions', 'sussiez', 'sussent'), 'impératif présent': imperative('sache', 'sachons', 'sachez') },
  },
  {
    id: 'verb-dire', lemma: 'dire', meaning: '说；告诉', group: 'third', auxiliary: 'avoir', pastParticiple: 'dit', presentParticiple: 'disant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('dis', 'dis', 'dit', 'disons', 'dites', 'disent'), imparfait: personal('disais', 'disais', 'disait', 'disions', 'disiez', 'disaient'), 'passé simple': personal('dis', 'dis', 'dit', 'dîmes', 'dîtes', 'dirent'), 'futur simple': personal('dirai', 'diras', 'dira', 'dirons', 'direz', 'diront'), 'conditionnel présent': personal('dirais', 'dirais', 'dirait', 'dirions', 'diriez', 'diraient'), 'subjonctif présent': personal('dise', 'dises', 'dise', 'disions', 'disiez', 'disent'), 'subjonctif imparfait': personal('disse', 'disses', 'dît', 'dissions', 'dissiez', 'dissent'), 'impératif présent': imperative('dis', 'disons', 'dites') },
  },
  {
    id: 'verb-voir', lemma: 'voir', meaning: '看见；理解', group: 'third', auxiliary: 'avoir', pastParticiple: 'vu', presentParticiple: 'voyant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('vois', 'vois', 'voit', 'voyons', 'voyez', 'voient'), imparfait: personal('voyais', 'voyais', 'voyait', 'voyions', 'voyiez', 'voyaient'), 'passé simple': personal('vis', 'vis', 'vit', 'vîmes', 'vîtes', 'virent'), 'futur simple': personal('verrai', 'verras', 'verra', 'verrons', 'verrez', 'verront'), 'conditionnel présent': personal('verrais', 'verrais', 'verrait', 'verrions', 'verriez', 'verraient'), 'subjonctif présent': personal('voie', 'voies', 'voie', 'voyions', 'voyiez', 'voient'), 'subjonctif imparfait': personal('visse', 'visses', 'vît', 'vissions', 'vissiez', 'vissent'), 'impératif présent': imperative('vois', 'voyons', 'voyez') },
  },
  {
    id: 'verb-mettre', lemma: 'mettre', meaning: '放；穿；使处于', group: 'third', auxiliary: 'avoir', pastParticiple: 'mis', presentParticiple: 'mettant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('mets', 'mets', 'met', 'mettons', 'mettez', 'mettent'), imparfait: personal('mettais', 'mettais', 'mettait', 'mettions', 'mettiez', 'mettaient'), 'passé simple': personal('mis', 'mis', 'mit', 'mîmes', 'mîtes', 'mirent'), 'futur simple': personal('mettrai', 'mettras', 'mettra', 'mettrons', 'mettrez', 'mettront'), 'conditionnel présent': personal('mettrais', 'mettrais', 'mettrait', 'mettrions', 'mettriez', 'mettraient'), 'subjonctif présent': personal('mette', 'mettes', 'mette', 'mettions', 'mettiez', 'mettent'), 'subjonctif imparfait': personal('misse', 'misses', 'mît', 'missions', 'missiez', 'missent'), 'impératif présent': imperative('mets', 'mettons', 'mettez') },
  },
  {
    id: 'verb-lire', lemma: 'lire', meaning: '阅读', group: 'third', auxiliary: 'avoir', pastParticiple: 'lu', presentParticiple: 'lisant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('lis', 'lis', 'lit', 'lisons', 'lisez', 'lisent'), imparfait: personal('lisais', 'lisais', 'lisait', 'lisions', 'lisiez', 'lisaient'), 'passé simple': personal('lus', 'lus', 'lut', 'lûmes', 'lûtes', 'lurent'), 'futur simple': personal('lirai', 'liras', 'lira', 'lirons', 'lirez', 'liront'), 'conditionnel présent': personal('lirais', 'lirais', 'lirait', 'lirions', 'liriez', 'liraient'), 'subjonctif présent': personal('lise', 'lises', 'lise', 'lisions', 'lisiez', 'lisent'), 'subjonctif imparfait': personal('lusse', 'lusses', 'lût', 'lussions', 'lussiez', 'lussent'), 'impératif présent': imperative('lis', 'lisons', 'lisez') },
  },
  {
    id: 'verb-ecrire', lemma: 'écrire', meaning: '写', group: 'third', auxiliary: 'avoir', pastParticiple: 'écrit', presentParticiple: 'écrivant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('écris', 'écris', 'écrit', 'écrivons', 'écrivez', 'écrivent'), imparfait: personal('écrivais', 'écrivais', 'écrivait', 'écrivions', 'écriviez', 'écrivaient'), 'passé simple': personal('écrivis', 'écrivis', 'écrivit', 'écrivîmes', 'écrivîtes', 'écrivirent'), 'futur simple': personal('écrirai', 'écriras', 'écrira', 'écrirons', 'écrirez', 'écriront'), 'conditionnel présent': personal('écrirais', 'écrirais', 'écrirait', 'écririons', 'écririez', 'écriraient'), 'subjonctif présent': personal('écrive', 'écrives', 'écrive', 'écrivions', 'écriviez', 'écrivent'), 'subjonctif imparfait': personal('écrivisse', 'écrivisses', 'écrivît', 'écrivissions', 'écrivissiez', 'écrivissent'), 'impératif présent': imperative('écris', 'écrivons', 'écrivez') },
  },
  {
    id: 'verb-boire', lemma: 'boire', meaning: '喝', group: 'third', auxiliary: 'avoir', pastParticiple: 'bu', presentParticiple: 'buvant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('bois', 'bois', 'boit', 'buvons', 'buvez', 'boivent'), imparfait: personal('buvais', 'buvais', 'buvait', 'buvions', 'buviez', 'buvaient'), 'passé simple': personal('bus', 'bus', 'but', 'bûmes', 'bûtes', 'burent'), 'futur simple': personal('boirai', 'boiras', 'boira', 'boirons', 'boirez', 'boiront'), 'conditionnel présent': personal('boirais', 'boirais', 'boirait', 'boirions', 'boiriez', 'boiraient'), 'subjonctif présent': personal('boive', 'boives', 'boive', 'buvions', 'buviez', 'boivent'), 'subjonctif imparfait': personal('busse', 'busses', 'bût', 'bussions', 'bussiez', 'bussent'), 'impératif présent': imperative('bois', 'buvons', 'buvez') },
  },
  {
    id: 'verb-connaitre', lemma: 'connaître', meaning: '认识；了解', group: 'third', auxiliary: 'avoir', pastParticiple: 'connu', presentParticiple: 'connaissant', pronominal: false, level: 'A2', source: 'Parcours 核心法语参考 · 高频第三组完整范式',
    forms: { présent: personal('connais', 'connais', 'connaît', 'connaissons', 'connaissez', 'connaissent'), imparfait: personal('connaissais', 'connaissais', 'connaissait', 'connaissions', 'connaissiez', 'connaissaient'), 'passé simple': personal('connus', 'connus', 'connut', 'connûmes', 'connûtes', 'connurent'), 'futur simple': personal('connaîtrai', 'connaîtras', 'connaîtra', 'connaîtrons', 'connaîtrez', 'connaîtront'), 'conditionnel présent': personal('connaîtrais', 'connaîtrais', 'connaîtrait', 'connaîtrions', 'connaîtriez', 'connaîtraient'), 'subjonctif présent': personal('connaisse', 'connaisses', 'connaisse', 'connaissions', 'connaissiez', 'connaissent'), 'subjonctif imparfait': personal('connusse', 'connusses', 'connût', 'connussions', 'connussiez', 'connussent'), 'impératif présent': imperative('connais', 'connaissons', 'connaissez') },
  },
]

const CORE_VERBS: CoreVerbSeed[] = [...LEGACY_CORE_VERBS, ...EXPANDED_CORE_VERBS]

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.values(value).every((item) => typeof item === 'string')
}

function agreementParticiple(verb: VerbEntry, person = 'forme') {
  if (verb.auxiliary !== 'être' && !verb.pronominal) return verb.pastParticiple
  if (person === 'nous' || person === 'ils/elles') return `${verb.pastParticiple}(e)s`
  if (person === 'vous' || person === 'forme') return `${verb.pastParticiple}(e)(s)`
  return `${verb.pastParticiple}(e)`
}

function compoundForms(
  verb: VerbEntry,
  auxiliaryForms: Record<string, string> | undefined,
) {
  if (!auxiliaryForms) return undefined
  return Object.fromEntries(
    Object.entries(auxiliaryForms).map(([person, auxiliary]) => [
      person,
      `${auxiliary} ${agreementParticiple(verb, person)}`,
    ]),
  )
}

function completeVerbForms(verb: VerbEntry, source: VerbForms): VerbForms {
  const forms: VerbForms = { ...source }
  if (!forms['futur simple'] && forms.futur) forms['futur simple'] = forms.futur
  if (!forms['subjonctif présent'] && forms.subjonctif) forms['subjonctif présent'] = forms.subjonctif
  delete forms.futur
  delete forms.subjonctif

  const auxiliary = verb.auxiliary === 'être' ? ETRE_BASE_FORMS : AVOIR_BASE_FORMS
  const compoundPairs: Array<[VerbTenseKey, string]> = [
    ['passé composé', 'présent'],
    ['plus-que-parfait', 'imparfait'],
    ['passé antérieur', 'passé simple'],
    ['futur antérieur', 'futur simple'],
    ['conditionnel passé', 'conditionnel présent'],
    ['subjonctif passé', 'subjonctif présent'],
    ['subjonctif plus-que-parfait', 'subjonctif imparfait'],
    ['impératif passé', 'impératif présent'],
  ]
  for (const [compound, simple] of compoundPairs) {
    const derived = compoundForms(verb, auxiliary[simple])
    if (derived) forms[compound] = derived
  }

  const nonfiniteParticiple = agreementParticiple(verb)
  forms['infinitif présent'] = { forme: verb.lemma }
  forms['infinitif passé'] = { forme: `${verb.auxiliary} ${nonfiniteParticiple}` }
  forms['participe présent'] = { forme: verb.presentParticiple }
  forms['participe passé'] = { forme: nonfiniteParticiple }
  forms['participe présent composé'] = {
    forme: `${verb.auxiliary === 'être' ? 'étant' : 'ayant'} ${nonfiniteParticiple}`,
  }
  forms['participe passé composé'] = {
    forme: `${verb.auxiliary === 'être' ? 'été' : 'eu'} ${nonfiniteParticiple}`,
  }
  forms['gérondif présent'] = { forme: `en ${verb.presentParticiple}` }
  forms['gérondif passé'] = {
    forme: `en ${verb.auxiliary === 'être' ? 'étant' : 'ayant'} ${nonfiniteParticiple}`,
  }
  return forms
}

export function parseVerbForms(verb: VerbEntry): VerbForms {
  const value: unknown = JSON.parse(verb.formsJson)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`动词 ${verb.lemma} 的变位数据无效`)
  }
  const entries = Object.entries(value)
  if (!entries.length || entries.some(([, forms]) => !isStringRecord(forms))) {
    throw new Error(`动词 ${verb.lemma} 的变位数据无效`)
  }
  return completeVerbForms(verb, Object.fromEntries(entries))
}

export async function ensureCoreVerbs(database: ParcoursDatabase = db): Promise<void> {
  const now = new Date().toISOString()
  const existingVerbs = (await database.verbs.bulkGet(CORE_VERBS.map((verb) => verb.id)))
    .filter((verb): verb is VerbEntry => Boolean(verb))
  const existing = new Map(existingVerbs.map((verb) => [verb.id, verb]))
  await database.verbs.bulkPut(CORE_VERBS.map(({ forms, ...verb }) => ({
    ...verb,
    formsJson: JSON.stringify(forms),
    createdAt: existing.get(verb.id)?.createdAt ?? now,
    updatedAt: now,
  })))
}

function normalizeVerbLookup(value: string): string {
  return normalizeVerbAnswer(value)
    .replace(/^[«“"'’\s]+|[»”"'’.,!?;:\s]+$/g, '')
    .replace(/^(?:que\s+|qu['’])?(?:je\s+|j['’]|tu\s+|il\s+|elle\s+|on\s+|nous\s+|vous\s+|ils\s+|elles\s+)/, '')
    .trim()
}

export function findVerbLemmaByForm(value: string, verbs: VerbEntry[]): string | undefined {
  const target = normalizeVerbLookup(value)
  if (!target) return undefined
  for (const verb of verbs) {
    if (normalizeVerbLookup(verb.lemma) === target) return verb.lemma
    const forms = parseVerbForms(verb)
    if (Object.values(forms).some((people) => Object.values(people).some((form) => (
      expandVerbFormVariants(form).some((variant) => normalizeVerbLookup(variant) === target)
    )))) return verb.lemma
  }
  return undefined
}

export function isVerbPartOfSpeech(value: string): boolean {
  return /\bverb(?:e|al|ale|aux)?\b|动词/iu.test(value)
}

export function resolveVocabularyVerbLemma(
  entry: Pick<VocabularyEntry, 'term' | 'lemma'>,
  verbs: VerbEntry[],
): string | undefined {
  for (const candidate of [entry.lemma, entry.term]) {
    if (!candidate?.trim()) continue
    const lemma = findVerbLemmaByForm(candidate, verbs)
    if (lemma) return lemma
  }
  return undefined
}

export function isValidVerbTransferSentence(sentence: string, expected: string): boolean {
  const normalizedSentence = normalizeVerbAnswer(sentence)
  const sentenceWords = normalizedSentence.split(/[^\p{L}]+/u).filter(Boolean)
  if (sentenceWords.length < 4) return false
  return expandVerbFormVariants(expected).some((variant) => {
    const expectedWords = normalizeVerbAnswer(variant).split(/[^\p{L}]+/u).filter(Boolean)
    return expectedWords.length > 0 && expectedWords.every((word) => sentenceWords.includes(word))
  })
}

export function verbComponentKey(lemma: string, tense: string) {
  return `verb-${lemma}-${tense}`
    .normalize('NFC')
    .toLocaleLowerCase('fr')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
}

export async function recordVerbAttempt(
  input: { verb: VerbEntry; tense: string; person: string; answer: string; transferSentence?: string; assisted?: boolean },
  database: ParcoursDatabase = db,
): Promise<VerbConjugationAttempt> {
  const expected = parseVerbForms(input.verb)[input.tense]?.[input.person]
  if (!expected) throw new Error('这个时态与人称没有可验证的参考形式。')
  const attemptedAt = new Date().toISOString()
  const correct = isVerbAnswerCorrect(input.answer, expected, input.person, input.tense)
  const transferSentence = input.transferSentence?.trim() || undefined
  const transferValid = transferSentence ? isValidVerbTransferSentence(transferSentence, expected) : false
  const attempt: VerbConjugationAttempt = {
    id: createId('verb-attempt'),
    verbId: input.verb.id,
    tense: input.tense,
    person: input.person,
    prompt: `${input.person} · ${input.verb.lemma} · ${input.tense}`,
    answer: input.answer.trim(),
    expected,
    correct,
    assisted: input.assisted === true,
    transferSentence,
    transferValid: transferSentence ? transferValid : undefined,
    attemptedAt,
  }
  const componentKey = verbComponentKey(input.verb.lemma, input.tense)
  const event = buildEvidenceEvent({
    kind: correct ? 'exercise-correct' : 'exercise-error',
    domain: 'grammar',
    componentKey,
    contribution: correct ? (attempt.transferValid ? 0.9 : 0.6) : 0.08,
    errorDebtDelta: correct ? 0 : 1,
    occurredAt: attemptedAt,
    sourceTable: correct ? 'verbAttempts' : 'errors',
    sourceId: correct ? attempt.id : `error-${attempt.id}`,
    summary: correct ? `动词变位正确：${attempt.prompt}` : `动词变位错答：${attempt.prompt}`,
    metadata: {
      verbId: input.verb.id,
      tense: input.tense,
      person: input.person,
      transfer: Boolean(attempt.transferSentence),
      transferValid: attempt.transferValid === true,
    },
  })
  const error: ErrorEntry | undefined = correct ? undefined : {
    id: `error-${attempt.id}`,
    original: input.answer.trim(),
    correction: expected,
    rule: `${input.verb.lemma} 在 ${input.tense} 的 ${input.person} 形式`,
    componentKey,
    newExample: `${input.person} ${expandVerbFormVariants(expected)[0]}`,
    sourceType: 'verb',
    sourceId: attempt.id,
    sourceDetached: false,
    category: 'tense',
    nextRetestDate: addLocalDays(toLocalISODate(new Date(attemptedAt)), 1),
    status: 'pending',
    createdAt: attemptedAt,
    updatedAt: attemptedAt,
  }
  await database.transaction('rw', database.verbAttempts, database.errors, database.evidenceEvents, database.skillStates, async () => {
    await database.verbAttempts.add(attempt)
    if (error) await database.errors.add(error)
    // Save guided work, but do not turn a visible answer into mastery evidence.
    if (correct && attempt.assisted) return
    await database.evidenceEvents.add(event)
    const events = (await database.evidenceEvents.where('componentKey').equals(componentKey).toArray())
      .filter((item) => item.domain === 'grammar')
    await database.skillStates.put(deriveSkillState('grammar', componentKey, events, `${input.verb.lemma} · ${input.tense}`))
  })
  return attempt
}

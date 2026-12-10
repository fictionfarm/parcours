import type { Level, StudyUnitKind } from '@/types/domain'

export const STUDY_UNIT_KIND_LABELS: Record<StudyUnitKind, string> = {
  grammar: '语法',
  article: '文章 / 文学',
  film: '电影文章',
  course: '课程 / 教材',
}

/** A stable curriculum identifier, not elapsed study weeks or a renumbered level. */
export function courseLabel(courseId: number): string {
  return `课程 ${String(courseId).padStart(2, '0')}`
}

export function levelLabel(level: Level): string {
  return level === 'diagnostic' ? '诊断' : level
}

const grammarSkillLabels: Record<string, string> = {
  'general-practice': '综合语法运用',
  grammar: '综合语法',
  etre: '动词 être',
  present: '现在时',
  'article-gender': '冠词与阴阳性',
  tense: '动词时态',
  mood: '语式选择',
  'etre-present': '现在时：être',
  articles: '冠词与阴阳性',
  'avoir-present': '现在时：avoir',
  negation: '否定句',
  'aller-present': '现在时：aller',
  'adjective-agreement': '形容词性数配合',
  question: '疑问句',
  plural: '复数与性数配合',
  'passe-compose': '复合过去时',
  partitive: '部分冠词',
  'pronoun-y': '副代词 y',
  comparison: '比较级',
  imparfait: '未完成过去时',
  'future-simple': '简单将来时',
  'object-pronoun': '宾语代词',
  'recent-past': '最近过去时',
  subjonctif: '虚拟式',
  'relative-pronoun': '关系代词',
  conditional: '条件式',
  gerund: '副动词',
  'plus-que-parfait': '愈过去时',
  'reported-speech': '间接引语',
  passive: '被动态',
  concession: '让步表达',
  'mood-choice': '语式选择',
  'logical-connectors': '逻辑连接词',
  register: '语域',
  'future-perfect': '先将来时',
  nominalisation: '名词化',
  emphasis: '强调结构',
  'past-conditional': '条件式过去时',
  'word-order': '语序',
  'faire-prendre-venir': '高频不规则动词',
  'pronoun-position': '代词位置',
  agreement: '性数配合',
  preposition: '介词',
  orthography: '拼写与省音',
  cohesion: '连接与段落',
  collocation: '词汇搭配',
}

export function readableGrammarSkillLabel(value: string) {
  const normalized = value.trim().toLocaleLowerCase('fr')
  if (grammarSkillLabels[normalized]) return grammarSkillLabels[normalized]
  if (/\p{Script=Han}/u.test(value) || /[\s/àâçéèêëîïôûùüÿœæ]/i.test(value))
    return value
  return '其他语法能力'
}

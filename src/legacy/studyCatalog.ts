import { curriculumWeeks } from '@/data/curriculum'
import { lessonContentFor } from '@/data/lessonContent'
import type { StudyUnit } from '@/types/domain'

const grammarUnits: StudyUnit[] = curriculumWeeks.map((week) => ({
  id: `grammar-week-${week.id}`,
  kind: 'grammar',
  title: lessonContentFor(`grammar-week-${week.id}`)?.title ?? (week.id <= 2 ? week.title : week.grammar.slice(0, 2).join(' · ')),
  level: week.level,
  description: week.focus,
  objectives: [
    `辨认并解释：${week.grammar.join('、')}`,
    '在控制练习中作答，由应用自动批改并记录结果。',
    `把目标结构用于“${week.writing.title}”写作。`,
  ],
  concepts: week.grammar,
  sourceResourceIds: week.resourceIds,
  weekIds: [week.id],
}))

const libraryUnits: StudyUnit[] = [
  {
    id: 'course-francais-interactif', kind: 'course', title: 'Français interactif · 基础情境课', level: 'A1',
    description: '从第22–25页的初次会面活动出发，读懂人物与来源，练习être，再写自己的六句对话。',
    objectives: ['根据第25页原段区分已知信息与文中未说明', '对照第24页être表完成原练习', '运用问候、姓名与来源问句写六句对话'],
    concepts: ['情境词汇', '基础语法', '短对话理解'], sourceResourceIds: ['web-francais-interactif'], weekIds: [3, 4, 5, 6, 7, 8, 9, 10],
  },
  {
    id: 'course-atelier-reel', kind: 'course', title: 'L’Atelier RÉEL · 中级真实材料', level: 'B1',
    description: '使用资料库中的 CC BY 开放课程，围绕真实材料完成理解、语言观察与表达。',
    objectives: ['选择一个公开单元并精读', '标记论点与衔接语', '生成 B1 理解和改写练习'],
    concepts: ['真实材料', '篇章结构', '任务型学习'], sourceResourceIds: ['web-atelier-reel'], weekIds: [21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36],
  },
  {
    id: 'course-edito-b2-lab', kind: 'course', title: 'Édito B2 · 教材、练习与听写', level: 'B2',
    description: '把本机学生用书、练习册、配套练习题和两套音频作为一个可自主进入的 B2 单元；私人文件只在本机读取。',
    objectives: ['按教材页码选择学生用书音轨并完成盲听听写', '由应用用教材官方转录逐词批改可用音轨', '练习册无转录音轨只记录真实播放，并从短段另行生成可批改练习'],
    concepts: ['B2 听辨', '教材主题', '听写纠错', '配套复习'],
    sourceResourceIds: ['drive-edito-b2', 'drive-edito-b2-workbook', 'drive-edito-b2-student-audio', 'drive-edito-b2-workbook-audio', 'drive-edito-b2-practice'],
    weekIds: Array.from({ length: 24 }, (_, index) => index + 37),
  },
  {
    id: 'film-cahiers', kind: 'film', title: 'Cahiers du Cinéma · 电影文章', level: 'B2',
    description: '从你自己的杂志目录选择短段，在应用内做论点拆解、词汇观察和评论练习。正文由你选择，应用不复制整篇杂志。',
    objectives: ['粘贴自己有权使用的短段', '找出评价词与论证转折', '生成摘要、改写和评论题'],
    concepts: ['电影评论', '评价词汇', '摘要与立场'], sourceResourceIds: ['drive-cahiers'], weekIds: [49, 50, 55, 56, 59, 60, 62],
  },
  {
    id: 'literature-lamant', kind: 'article', title: 'L’Amant · 叙事与时间', level: 'B2',
    description: '从私人电子书选择 1–3 个短段，分析叙事视角、时间切换和感官描写。',
    objectives: ['辨认叙事视角', '标记时间切换', '仿写一个短段'],
    concepts: ['叙事视角', '时间切换', '感官描写'], sourceResourceIds: ['drive-lamant'], weekIds: [45, 46, 51, 52, 59, 60],
  },
  {
    id: 'literature-poetique', kind: 'article', title: 'La poétique de l’espace · 概念阅读', level: 'B2',
    description: '使用你自己的文本短段，练习定义句、抽象名词、比较与隐喻分析。',
    objectives: ['提取核心概念', '重建定义与比较关系', '写出自己的概念说明'],
    concepts: ['抽象名词', '定义句', '比较', '隐喻'], sourceResourceIds: ['drive-poetique'], weekIds: [51, 52, 57, 58, 59, 60],
  },
]

export const STUDY_UNITS: StudyUnit[] = [...libraryUnits, ...grammarUnits]

export function studyUnitById(id?: string) {
  return id ? STUDY_UNITS.find((unit) => unit.id === id) : undefined
}

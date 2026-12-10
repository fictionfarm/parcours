import { curriculumWeeks } from '@/data/curriculum'
import { lessonContentFor } from '@/data/lessonContent'
import type { LearningTask, TaskCategory } from '@/types/domain'

export interface LearningTaskLaunch {
  to: string
  actionLabel: string
  categoryLabel: string
  instruction: string
}

function taskQuery(weekId: number, taskId: string, extra?: Record<string, string>) {
  return new URLSearchParams({
    week: String(weekId),
    task: taskId,
    ...extra,
  }).toString()
}

/** Show the authored learning goal without rewriting stored history or a custom name. */
export function learningTaskDisplayTitle(task: Pick<LearningTask, 'id' | 'category' | 'weekId' | 'title'>) {
  const week = curriculumWeeks[task.weekId - 1]
  const lesson = task.category === 'grammar' ? lessonContentFor(`grammar-week-${task.weekId}`) : undefined
  const automaticTitle = week && `语法 · ${week.grammar.slice(0, 2).join('、')}`
  if (lesson && task.id === `task-w${task.weekId}-grammar` && task.title === automaticTitle) return lesson.title
  return task.title.replace(/^[^·]+·\s*/, '')
}

export function vocabularyTaskInstruction(weekId: number) {
  if (weekId <= 2) return curriculumWeeks[weekId - 1]?.vocabularyTarget ?? ''
  const week = curriculumWeeks[weekId - 1]
  return `从本课听读与练习中选择 ${vocabularyTaskEvidenceTarget(weekId)} 个真正想会用的词汇或句块，完成首次主动回忆${week?.vocabulary.length ? `；优先围绕${week.vocabulary.join('、')}` : ''}。`
}

export function vocabularyTaskEvidenceTarget(weekId: number) {
  return weekId <= 2 ? 15 : 8
}

export function taskRoute(
  category: TaskCategory,
  weekId: number,
  taskId = `task-w${weekId}-${category}`,
  shouldStart = true,
): string {
  const start = shouldStart ? { start: '1' } : undefined
  if (category === 'vocabulary')
    return `/vocabulary?${taskQuery(weekId, taskId)}`
  if (category === 'grammar')
    return shouldStart
      ? weekId === 1
        ? `/practice/grammar-week-${weekId}?${taskQuery(weekId, taskId, start)}`
        : `/units/grammar-week-${weekId}?${taskQuery(weekId, taskId)}`
      : `/grammar?${taskQuery(weekId, taskId)}`
  if (category === 'input')
    if (weekId <= 2) return '/resources'
    else
    return `/listening/lesson/${weekId}?${taskQuery(weekId, taskId)}`
  if (category === 'writing')
    return `/writing?${taskQuery(weekId, taskId, start)}`
  if (weekId === 1)
    return `/writing?${taskQuery(weekId, taskId, { review: '1' })}`
  return `/errors?${taskQuery(weekId, taskId)}`
}

export function learningTaskRoute(task: Pick<LearningTask, 'id' | 'category' | 'weekId'>): string {
  return taskRoute(task.category, task.weekId, task.id)
}

export function learningTaskLaunch(
  task: Pick<LearningTask, 'id' | 'category' | 'weekId' | 'status'>,
): LearningTaskLaunch {
  const week = curriculumWeeks[task.weekId - 1]
  const specialWeekOne = task.weekId === 1
  const categoryLabel: Record<TaskCategory, string> = {
    vocabulary: specialWeekOne ? '词汇提取' : '词汇',
    grammar: specialWeekOne ? '语法诊断' : '语法',
    input: specialWeekOne ? '学习资料' : '听读',
    writing: specialWeekOne ? '诊断写作' : '写作',
    review: specialWeekOne ? '诊断基线' : '错题复测',
  }
  const instruction: Record<TaskCategory, string> = {
    vocabulary: vocabularyTaskInstruction(task.weekId),
    grammar: lessonContentFor(`grammar-week-${task.weekId}`)?.observation ?? week.grammar.join('、'),
    input: task.weekId <= 2 ? '需要查阅时，直接打开资料库中的笔记与课程。' : '听本课原创法语短段，实际播放至少 85%，再正确确认一个要点。',
    writing: `${week.writing.title} · ${week.writing.prompt}`,
    review: week.assessment,
  }
  const actionNoun: Record<TaskCategory, string> = {
    vocabulary: specialWeekOne ? '提取诊断词汇' : '词汇回忆',
    grammar: specialWeekOne ? '语法诊断' : '本课学习',
    input: specialWeekOne ? '查阅资料' : '本课听读',
    writing: specialWeekOne ? '诊断写作' : '本课写作',
    review: specialWeekOne ? '诊断基线' : '错题复测',
  }
  const verb =
    task.status === 'completed'
      ? '查看'
      : task.status === 'in-progress'
        ? '继续'
        : '开始'

  return {
    to: taskRoute(
      task.category,
      task.weekId,
      task.id,
      task.status !== 'completed',
    ),
    actionLabel: `${verb}${task.status === 'completed' && task.category === 'grammar' ? '语法记录' : actionNoun[task.category]}`,
    categoryLabel: categoryLabel[task.category],
    instruction: instruction[task.category],
  }
}

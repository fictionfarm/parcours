import { clearStudyNavigationState } from '@/lib/studyNavigationStorage'
import { db, type ParcoursDatabase } from '@/db/db'
import { curriculumWeeks } from '@/data/curriculum'
import { addLocalDays, weekStartDate } from '@/lib/dates'
import { createPortfolioSlots } from '@/lib/portfolio'
import { FIRST_COURSE_WEEK, isCoreLearningTask, LESSON_INPUT_TASK_TITLE } from '@/lib/learningPath'
import type { LearningTask, Level, PlanSettings, TaskCategory } from '@/types/domain'

const CATEGORY_OFFSET: Record<TaskCategory, number> = {
  input: 0,
  vocabulary: 1,
  grammar: 2,
  writing: 4,
  review: 6,
}

const SETUP_CATEGORY_OFFSET: Record<TaskCategory, number> = {
  vocabulary: 0,
  grammar: 1,
  input: 2,
  writing: 4,
  review: 6,
}

const DIAGNOSTIC_CATEGORY_OFFSET: Record<TaskCategory, number> = {
  input: 0,
  grammar: 1,
  writing: 2,
  review: 4,
  vocabulary: 6,
}

function categoryOffset(weekId: number, category: TaskCategory) {
  return (weekId === 1
    ? DIAGNOSTIC_CATEGORY_OFFSET
    : weekId === 2
      ? SETUP_CATEGORY_OFFSET
      : CATEGORY_OFFSET)[category]
}

function taskTitle(weekId: number, category: TaskCategory): string {
  const week = curriculumWeeks[weekId - 1]
  const titles: Record<TaskCategory, string> = {
    vocabulary: `词汇 · ${week.vocabulary.slice(0, 2).join('、')}`,
    grammar: `语法 · ${week.grammar.slice(0, 2).join('、')}`,
    input: week.id >= 3 ? LESSON_INPUT_TASK_TITLE : `阅读与听力 · ${week.input}`,
    writing: `写作 · ${week.writing.title}`,
    review: `周测与错题 · ${week.assessment}`,
  }
  return titles[category]
}

export function buildPlanTasks(startDate: string): LearningTask[] {
  const timestamp = new Date().toISOString()
  return curriculumWeeks.flatMap((week) =>
    (Object.keys(week.plannedMinutes) as TaskCategory[]).map((category) => ({
      id: `task-w${week.id}-${category}`,
      weekId: week.id,
      category,
      title: taskTitle(week.id, category),
      required: isCoreLearningTask({ weekId: week.id, category }),
      plannedMinutes: week.plannedMinutes[category],
      actualMinutes: 0,
      scheduledDate: addLocalDays(
        weekStartDate(startDate, week.id),
        categoryOffset(week.id, category),
      ),
      status: 'planned',
      updatedAt: timestamp,
    })),
  )
}

export interface InitialLearnerProfile {
  currentLevel?: Level
  targetLevel?: Exclude<Level, 'diagnostic'>
}

export async function createPlan(
  startDate: string,
  database: ParcoursDatabase = db,
  profile: InitialLearnerProfile = {},
): Promise<void> {
  const existing = await database.settings.get('primary')
  if (existing) return

  const timestamp = new Date().toISOString()
  const firstWeek = FIRST_COURSE_WEEK[profile.currentLevel ?? 'diagnostic']
  const settings: PlanSettings = {
    id: 'primary',
    startDate,
    weeklyMinutes: 600,
    currentLevel: profile.currentLevel ?? 'diagnostic',
    targetLevel: profile.targetLevel ?? 'B2',
    placementMode: profile.currentLevel && profile.currentLevel !== 'diagnostic' ? 'self-assessed' : 'diagnostic',
    placementUpdatedAt: timestamp,
    ...(firstWeek > 1 ? { placementStartWeek: firstWeek } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  }

  await database.transaction('rw', database.settings, database.tasks, database.portfolioSlots, async () => {
    await database.settings.add(settings)
    await database.tasks.bulkAdd(buildPlanTasks(startDate).map((task) => {
      if (task.weekId < firstWeek && task.required) {
        return { ...task, required: false, status: 'skipped' as const }
      }
      return task
    }))
    await database.portfolioSlots.bulkPut(createPortfolioSlots())
  })
}

export async function reschedulePlan(newStartDate: string, database: ParcoursDatabase = db): Promise<void> {
  const settings = await database.settings.get('primary')
  if (!settings) throw new Error('计划尚未初始化')
  const tasks = await database.tasks.toArray()
  const timestamp = new Date().toISOString()

  const updated = tasks.map((task) => {
    if (task.status === 'completed') return task
    return {
      ...task,
      scheduledDate: addLocalDays(
        weekStartDate(newStartDate, task.weekId),
        categoryOffset(task.weekId, task.category),
      ),
      updatedAt: timestamp,
    }
  })

  await database.transaction('rw', database.settings, database.tasks, async () => {
    await database.tasks.bulkPut(updated)
    await database.settings.put({ ...settings, startDate: newStartDate, updatedAt: timestamp })
  })
}

export async function ensureDiagnosticTaskSchedule(
  database: ParcoursDatabase = db,
): Promise<boolean> {
  const settings = await database.settings.get('primary')
  if (!settings) return false
  const tasks = await database.tasks.where('weekId').equals(1).toArray()
  const timestamp = new Date().toISOString()
  const updates = tasks
    .filter((task) => task.status !== 'completed')
    .map((task) => ({
      ...task,
      scheduledDate: addLocalDays(
        weekStartDate(settings.startDate, 1),
        categoryOffset(1, task.category),
      ),
      updatedAt: timestamp,
    }))
    .filter((task) => {
      const current = tasks.find((candidate) => candidate.id === task.id)
      return current?.scheduledDate !== task.scheduledDate
    })
  if (!updates.length) return false
  await database.tasks.bulkPut(updates)
  return true
}

/** Keep all recorded work; retire setup chores and unblock optional activities. */
export async function ensureLearnerPath(database: ParcoursDatabase = db): Promise<boolean> {
  const tasks = await database.tasks.toArray()
  const updatedAt = new Date().toISOString()
  const updates = tasks.flatMap((task) => {
    const required = task.required && !isCoreLearningTask(task) ? false : task.required
    const week = curriculumWeeks[task.weekId - 1]
    const replaceAutomaticInputTitle = week && week.id >= 3 && task.category === 'input'
      && task.id === `task-w${week.id}-input` && task.status !== 'completed'
      && task.title === `阅读与听力 · ${week.input}`
    const title = replaceAutomaticInputTitle ? LESSON_INPUT_TASK_TITLE : task.title
    return required !== task.required || title !== task.title ? [{ ...task, required, title, updatedAt }] : []
  })
  if (!updates.length) return false
  await database.tasks.bulkPut(updates)
  return true
}

export async function resetLearnerData(database: ParcoursDatabase = db): Promise<void> {
  const tables = database.tables
  await database.transaction('rw', tables, async () => {
    await Promise.all(tables.map((table) => table.clear()))
  })
  clearStudyNavigationState()
}

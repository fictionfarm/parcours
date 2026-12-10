import { describe, expect, it } from 'vitest'
import {
  learningTaskLaunch,
  learningTaskDisplayTitle,
  learningTaskRoute,
  taskRoute,
} from '@/legacy/taskNavigation'

describe('learning task routes', () => {
  it('sends each task category to its real workspace', () => {
    expect(taskRoute('vocabulary', 7)).toBe('/vocabulary?week=7&task=task-w7-vocabulary')
    expect(taskRoute('grammar', 7)).toBe('/units/grammar-week-7?week=7&task=task-w7-grammar')
    expect(taskRoute('input', 7)).toBe('/listening/lesson/7?week=7&task=task-w7-input')
    expect(taskRoute('writing', 7)).toBe('/writing?week=7&task=task-w7-writing&start=1')
    expect(taskRoute('review', 7)).toBe('/errors?week=7&task=task-w7-review')
    expect(taskRoute('review', 1)).toBe('/writing?week=1&task=task-w1-review&review=1')
  })

  it('derives the same route from a stored learning task', () => {
    expect(learningTaskRoute({ id: 'custom-grammar-task', category: 'grammar', weekId: 21 })).toBe('/units/grammar-week-21?week=21&task=custom-grammar-task')
  })

  it('describes regular vocabulary work as eight recalls instead of bulk data entry', () => {
    const launch = learningTaskLaunch({
      id: 'task-w3-vocabulary', category: 'vocabulary', weekId: 3, status: 'planned',
    })
    expect(launch).toMatchObject({
      actionLabel: '开始词汇回忆',
      to: '/vocabulary?week=3&task=task-w3-vocabulary',
    })
    expect(launch.instruction).toContain('选择 8 个')
  })

  it('names the first diagnostic action by the work it opens', () => {
    expect(
      learningTaskLaunch({
        id: 'task-w1-input',
        category: 'input',
        weekId: 1,
        status: 'planned',
      }),
    ).toMatchObject({
      actionLabel: '开始查阅资料',
      categoryLabel: '学习资料',
      to: '/resources',
    })
  })

  it('opens completed tasks for review without starting new work', () => {
    expect(
      learningTaskLaunch({
        id: 'task-w7-grammar',
        category: 'grammar',
        weekId: 7,
        status: 'completed',
      }),
    ).toMatchObject({
      actionLabel: '查看语法记录',
      to: '/grammar?week=7&task=task-w7-grammar',
    })
    expect(
      learningTaskLaunch({
        id: 'task-w7-vocabulary',
        category: 'vocabulary',
        weekId: 7,
        status: 'completed',
      }).to,
    ).toBe('/vocabulary?week=7&task=task-w7-vocabulary')
  })
})

it('displays the authored goal for an automatic task without changing history or hiding a custom name', () => {
  const task = { id: 'task-w3-grammar', category: 'grammar' as const, weekId: 3, title: '语法 · 字母、音符与联诵、名词阴阳性' }
  const original = { ...task }
  expect(learningTaskDisplayTitle(task)).toBe('把身份信息说成完整句子')
  expect(task).toEqual(original)
  expect(learningTaskDisplayTitle({ ...task, title: '我的自我介绍练习' })).toBe('我的自我介绍练习')
  expect(learningTaskDisplayTitle({ ...task, id: 'custom-task' })).toBe('字母、音符与联诵、名词阴阳性')
})

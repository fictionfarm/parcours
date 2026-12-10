import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Dexie from 'dexie'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as LearningSessions from '@/lib/learningSessions'

const automaticSession = vi.hoisted((): { sessionId: string | undefined; elapsedSeconds: number } => ({ sessionId: 'session-current', elapsedSeconds: 4 }))

vi.mock('@/lib/learningSessions', async (importOriginal) => ({
  ...(await importOriginal<typeof LearningSessions>()),
  useAutomaticSession: () => ({
    ...automaticSession,
    complete: vi.fn().mockResolvedValue('session-writing-test'),
  }),
}))

import { db } from '@/db/db'
import { api } from '@/lib/api'
import { WritingPage } from '@/features/writing/WritingPage'
import type { LearningTask, WritingProject } from '@/types/domain'

describe('writing feedback rounds', () => {
  it('shows complete French context words and omission labels without changing the correction or draft', async () => {
    const before = `Certains ${'habitants '.repeat(8)}ici `
    const after = `${' la ville'.repeat(9)} avec avant`
    const body = `${'Avant. '.repeat(20)}${before}pourraient${after} de partir.${' Suite.'.repeat(20)}`
    const createdAt = '2026-08-24T11:00:00.000Z'
    const startOffset = body.indexOf('pourraient')
    const correction = { id: 'context-correction', projectId: project.id, startOffset, endOffset: startOffset + 10,
      original: 'pourraient', replacement: 'pourrait', explanationZh: '使用第三人称单数。', category: 'agreement' as const,
      status: 'pending' as const, createdAt, updatedAt: createdAt }
    await db.writingProjects.add({ ...project, draftBody: body })
    await db.writingCorrections.add(correction)
    await db.aiAnalyses.add({ id: 'context-analysis', kind: 'writing', sourceId: project.id, model: 'gpt-6-astra', summary: '单数建议',
      detailsJson: JSON.stringify({ correctionIds: [correction.id] }), createdAt })
    const view = render(<MemoryRouter><WritingPage /></MemoryRouter>)
    await userEvent.setup().click(await screen.findByRole('button', { name: '反馈' }))
    await screen.findByRole('button', { name: '采用建议' })
    const excerpt = view.container.querySelector('.writing-correction-page p[lang="fr"]')!
    expect(excerpt.textContent).toBe(`… 前文已省略。${before}pourraientpourrait${after} …后文已省略。`)
    expect(excerpt.querySelector('del')?.textContent).toBe('pourraient')
    expect(excerpt.querySelector('ins')?.textContent).toBe('pourrait')
    expect(screen.getByTitle('前文已省略')).toBeVisible()
    expect(screen.getByTitle('后文已省略')).toBeVisible()
    expect((await db.writingProjects.get(project.id))?.draftBody).toBe(body)
    expect(await db.writingCorrections.get(correction.id)).toEqual(correction)
  })

  it('does not show previous corrections as current feedback when a new review has no corrections', async () => {
    const body = 'Je suis aller au marché ce matin.'
    const createdAt = '2026-08-24T11:00:00.000Z'
    await db.writingProjects.add({ ...project, draftBody: body })
    const old = { id: 'previous-correction', projectId: project.id, startOffset: 8, endOffset: 13,
      original: 'aller', replacement: 'allé', explanationZh: '旧轮次修正', category: 'tense' as const, status: 'pending' as const, createdAt, updatedAt: createdAt }
    await db.writingCorrections.add(old)
    await db.aiAnalyses.add({ id: 'previous-analysis', kind: 'writing', sourceId: project.id, model: 'deepseek-chat', summary: '旧批改', detailsJson: JSON.stringify({ summary: '旧批改' }), createdAt })
    vi.spyOn(api, 'writingFeedback').mockResolvedValue({ model: 'gpt-6-astra', data: { summary: '本轮仅提供整体建议。', priorities: [], corrections: [], nextStep: '请核对论据。' } })
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    await userEvent.setup().click(await screen.findByRole('button', { name: '请求 Codex 写作建议' }))
    expect(await screen.findByText(/本轮仅提供整体建议/)).toBeVisible()
    expect(screen.queryByRole('button', { name: '采用建议' })).not.toBeInTheDocument()
    expect(await db.writingCorrections.get(old.id)).toEqual(old)
    const current = (await db.aiAnalyses.toArray()).find(item => item.id !== 'previous-analysis')!
    const details = JSON.parse(current.detailsJson) as { correctionIds?: unknown }
    expect(details.correctionIds).toEqual([])
  })

  it('keeps previous feedback offsets intact when accepting a correction from the current round', async () => {
    const body = 'Je suis aller au marché. Il parle français.'
    const oldTime = '2026-08-24T10:00:00.000Z', currentTime = '2026-08-24T11:00:00.000Z'
    await db.writingProjects.add({ ...project, draftBody: body })
    const old = { id: 'old-round', projectId: project.id, versionId: 'source-version', startOffset: body.indexOf('Il parle'), endOffset: body.indexOf('Il parle') + 8,
      original: 'Il parle', replacement: 'Il parlera', explanationZh: '旧轮次的表达建议', category: 'tense' as const, status: 'pending' as const, createdAt: oldTime, updatedAt: oldTime }
    await db.writingCorrections.bulkAdd([old, { ...old, id: 'current-round', startOffset: 8, endOffset: 13,
      original: 'aller', replacement: 'allé', explanationZh: '本轮修正：使用过去分词。', createdAt: currentTime, updatedAt: currentTime }])
    await db.aiAnalyses.add({ id: 'current-analysis', kind: 'writing', sourceId: project.id, model: 'gpt-6-astra', summary: '本轮修正', detailsJson: JSON.stringify({ summary: '本轮修正', correctionIds: ['current-round'] }), createdAt: currentTime })
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: '反馈' }))
    await user.click(await screen.findByRole('button', { name: '采用建议' }))
    await waitFor(async () => expect((await db.writingCorrections.get('current-round'))?.status).toBe('accepted'))
    expect(await db.writingCorrections.get(old.id)).toEqual(old)
    expect(screen.queryByRole('button', { name: '采用建议' })).not.toBeInTheDocument()
  })
})

const project: WritingProject = {
  id: 'writing-draft-test',
  title: 'Mon texte',
  level: 'B1',
  genre: 'récit',
  workType: 'practice',
  targetMin: 80,
  targetMax: 120,
  timed: false,
  status: 'draft',
  createdAt: '2026-08-24T10:00:00.000Z',
  updatedAt: '2026-08-24T10:00:00.000Z',
}

const diagnosticProject = (id: string): WritingProject => ({
  ...project,
  id,
  weekId: 1,
  level: 'diagnostic',
  title: 'Pourquoi est-ce que j’apprends le français ?',
  genre: '诊断性自述',
  targetMin: 50,
  targetMax: 150,
})

const diagnosticTask = (status: LearningTask['status'] = 'in-progress'): LearningTask => ({
  id: 'task-w1-writing',
  weekId: 1,
  category: 'writing',
  title: '写作 · Pourquoi est-ce que j’apprends le français ?',
  required: true,
  plannedMinutes: 180,
  actualMinutes: 3,
  scheduledDate: '2026-08-19',
  status,
  updatedAt: '2026-09-01T15:47:24.204Z',
})

beforeEach(async () => {
  automaticSession.sessionId = 'session-current'
  automaticSession.elapsedSeconds = 4
  sessionStorage.clear()
  await Promise.all([
    db.settings.clear(),
    db.writingProjects.clear(),
    db.writingVersions.clear(),
    db.writingCorrections.clear(),
    db.aiAnalyses.clear(),
    db.errors.clear(),
    db.portfolioSlots.clear(),
    db.tasks.clear(),
    db.sessions.clear(),
    db.evidenceEvents.clear(),
  ])
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('counts the last writing session once when completion clears its id but retains the hook elapsed time', async () => {
  await db.writingProjects.add(project)
  const base = { kind: 'writing' as const, sourceId: project.id, startedAt: project.createdAt, lastActiveAt: project.updatedAt }
  await db.sessions.bulkAdd([
    { ...base, id: 'earlier-writing', activeSeconds: 477, status: 'abandoned' },
    { ...base, id: 'session-current', activeSeconds: 130, status: 'active' },
    { ...base, id: 'other-kind', kind: 'reading', activeSeconds: 90, status: 'completed' },
  ])
  automaticSession.elapsedSeconds = 143
  const view = render(<MemoryRouter><WritingPage /></MemoryRouter>)
  expect(await screen.findByText('10:20')).toBeVisible()
  await db.sessions.update('session-current', { activeSeconds: 143, status: 'completed' })
  const completedSessions = await db.sessions.toArray()
  automaticSession.sessionId = undefined
  view.rerender(<MemoryRouter><WritingPage /></MemoryRouter>)
  await waitFor(() => expect(screen.getByText('10:20')).toBeVisible())
  expect(screen.queryByText('12:43')).not.toBeInTheDocument()
  view.unmount()

  automaticSession.elapsedSeconds = 0
  render(<MemoryRouter><WritingPage /></MemoryRouter>)
  expect(await screen.findByText('10:20')).toBeVisible()
  expect(await db.sessions.toArray()).toEqual(completedSessions)
})

describe('writing first-run flow', () => {
  it('offers one starting action, focuses the title, and labels required fields honestly', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><WritingPage /></MemoryRouter>)

    const actions = await screen.findAllByRole('button', { name: '新建写作' })
    expect(actions).toHaveLength(1)
    await user.click(actions[0])

    await waitFor(() => expect(screen.getByLabelText('标题（必填）')).toHaveFocus())
    expect(screen.getByLabelText('标题（必填）')).toBeRequired()
    expect(screen.getByLabelText('文体（必填）')).toBeRequired()
    expect(screen.getByLabelText('最少词数（必填）')).toBeRequired()
    expect(screen.getByLabelText('最多词数（必填）')).toBeRequired()
  })

  it('creates only one project after a rapid second submit', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><WritingPage /></MemoryRouter>)

    await user.click((await screen.findAllByRole('button', { name: '新建写作' }))[0])
    await user.type(screen.getByLabelText('标题（必填）'), 'Mon premier texte')
    await user.type(screen.getByLabelText('文体（必填）'), 'récit')
    const form = screen
      .getByRole('button', { name: '建立并开始写作' })
      .closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)

    await waitFor(async () => expect(await db.writingProjects.count()).toBe(1))
    await waitFor(() => expect(screen.getByLabelText('法语正文')).toHaveFocus())
  })

  it('anchors an inverted word range error to the field that needs correction', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><WritingPage /></MemoryRouter>)

    await user.click((await screen.findAllByRole('button', { name: '新建写作' }))[0])
    await user.type(screen.getByLabelText('标题（必填）'), 'Mon premier texte')
    await user.type(screen.getByLabelText('文体（必填）'), 'récit')
    await user.clear(screen.getByLabelText('最少词数（必填）'))
    await user.type(screen.getByLabelText('最少词数（必填）'), '200')
    const targetMax = screen.getByLabelText('最多词数（必填）')
    await user.clear(targetMax)
    await user.type(targetMax, '100')
    await user.click(
      screen.getByRole('button', { name: '建立并开始写作' }),
    )

    expect(targetMax).toHaveFocus()
    expect(targetMax).toBeInvalid()
    expect(targetMax).toHaveProperty('validationMessage', '最多词数不能低于最少词数')
  })

  it('keeps the form intact when local project storage fails', async () => {
    const user = userEvent.setup()
    vi.spyOn(db.writingProjects, 'add').mockRejectedValueOnce(
      new Error('Quota exceeded'),
    )
    render(<MemoryRouter><WritingPage /></MemoryRouter>)

    await user.click((await screen.findAllByRole('button', { name: '新建写作' }))[0])
    const title = screen.getByLabelText('标题（必填）')
    await user.type(title, 'Mon texte hors ligne')
    await user.type(screen.getByLabelText('文体（必填）'), 'récit')
    await user.click(
      screen.getByRole('button', { name: '建立并开始写作' }),
    )

    expect(
      await screen.findByText('项目建立失败，表单内容仍保留；请重试。'),
    ).toBeVisible()
    expect(title).toHaveValue('Mon texte hors ligne')
    expect(await db.writingProjects.count()).toBe(0)
  })
})

describe('writing draft persistence', () => {
  it('starts an independent writing project at the learner’s current B1 level', async () => {
    const { createPlan } = await import('@/db/seed')
    await createPlan('2026-10-02', db, { currentLevel: 'B1', targetLevel: 'B2' })
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    await userEvent.setup().click((await screen.findAllByRole('button', { name: '新建写作' }))[0])
    expect(screen.getByRole('combobox', { name: '等级' })).toHaveValue('B1')
  })

  it('keeps the project timer cumulative without double-counting the active session', async () => {
    await db.writingProjects.add(project)
    await db.sessions.bulkAdd([
      {
        id: 'session-abandoned', kind: 'writing', sourceId: project.id,
        startedAt: '2026-08-24T10:00:00.000Z', lastActiveAt: '2026-08-24T10:01:01.000Z',
        endedAt: '2026-08-24T10:01:01.000Z', activeSeconds: 61, status: 'abandoned',
      },
      {
        id: 'session-completed', kind: 'writing', sourceId: project.id,
        startedAt: '2026-08-24T11:00:00.000Z', lastActiveAt: '2026-08-24T11:00:30.000Z',
        endedAt: '2026-08-24T11:00:30.000Z', activeSeconds: 30, status: 'completed',
      },
      {
        id: 'session-current', kind: 'writing', sourceId: project.id,
        startedAt: '2026-08-24T12:00:00.000Z', lastActiveAt: '2026-08-24T12:00:03.000Z',
        activeSeconds: 3, status: 'active',
      },
      {
        id: 'session-other-project', kind: 'writing', sourceId: 'writing-other',
        startedAt: '2026-08-24T13:00:00.000Z', lastActiveAt: '2026-08-24T13:01:39.000Z',
        endedAt: '2026-08-24T13:01:39.000Z', activeSeconds: 99, status: 'abandoned',
      },
    ])

    render(<MemoryRouter><WritingPage /></MemoryRouter>)

    expect(await screen.findByText('01:35')).toBeVisible()
  })

  it('shows the remaining diagnostic word count and disables completion below target', async () => {
    await db.writingProjects.add(diagnosticProject('writing-diagnostic-gate'))
    render(
      <MemoryRouter initialEntries={['/writing?week=1&task=task-w1-writing&start=1']}>
        <WritingPage />
      </MemoryRouter>,
    )

    fireEvent.change(await screen.findByLabelText('法语正文'), {
      target: { value: Array.from({ length: 22 }, () => 'mot').join(' ') },
    })

    expect(screen.getByText(/还差 28 词/)).toBeVisible()
    expect(
      screen.getByRole('button', { name: '冻结原稿并完成诊断写作' }),
    ).toBeDisabled()
  })

  it('freezes a valid diagnostic draft, completes its task, and offers the baseline next step', async () => {
    const diagnostic = diagnosticProject('writing-diagnostic-freeze-page')
    await Promise.all([
      db.writingProjects.add(diagnostic),
      db.tasks.add(diagnosticTask()),
    ])
    render(
      <MemoryRouter initialEntries={['/writing?week=1&task=task-w1-writing&start=1']}>
        <WritingPage />
      </MemoryRouter>,
    )

    fireEvent.change(await screen.findByLabelText('法语正文'), {
      target: { value: Array.from({ length: 53 }, () => 'mot').join(' ') },
    })
    await userEvent.click(
      screen.getByRole('button', { name: '冻结原稿并完成诊断写作' }),
    )

    await waitFor(async () => {
      const versions = await db.writingVersions.where('projectId').equals(diagnostic.id).sortBy('createdAt')
      expect(versions.map(({ kind }) => kind)).toEqual(['initial', 'final'])
      expect((await db.tasks.get('task-w1-writing'))?.status).toBe('completed')
    })
    expect(await screen.findByText(/诊断写作已完成/)).toBeVisible()
    expect(
      screen.getByRole('link', { name: '继续：记录诊断基线' }),
    ).toHaveAttribute('href', '/writing?week=1&task=task-w1-review&review=1')
  })

  it('reconciles an already frozen diagnostic draft whose task is still in progress', async () => {
    const diagnostic = {
      ...diagnosticProject('writing-diagnostic-reconcile'),
      status: 'final' as const,
      draftBody: Array.from({ length: 53 }, () => 'mot').join(' '),
    }
    const final = {
      id: 'writing-diagnostic-final',
      projectId: diagnostic.id,
      kind: 'final' as const,
      body: diagnostic.draftBody,
      note: '',
      wordCount: 53,
      createdAt: '2026-09-01T15:47:24.204Z',
    }
    await Promise.all([
      db.writingProjects.add(diagnostic),
      db.writingVersions.bulkAdd([
        {
          ...final,
          id: 'writing-diagnostic-initial',
          kind: 'initial',
          note: '冻结前自动保留的诊断原稿',
          createdAt: '2026-09-01T15:47:24.203Z',
        },
        final,
      ]),
      db.tasks.add(diagnosticTask()),
    ])

    render(
      <MemoryRouter initialEntries={['/writing?week=1&task=task-w1-writing&start=1']}>
        <WritingPage />
      </MemoryRouter>,
    )

    await waitFor(async () =>
      expect((await db.tasks.get('task-w1-writing'))?.status).toBe('completed'),
    )
    expect(await screen.findByText(/诊断写作已完成/)).toBeVisible()
    expect(
      screen.getByRole('link', { name: '继续：记录诊断基线' }),
    ).toBeVisible()
  })

  it('marks the revision rationale as required after the first version', async () => {
    await db.writingProjects.add(project)
    await db.writingVersions.add({
      id: 'writing-version-initial',
      projectId: project.id,
      kind: 'initial',
      body: 'Bonjour.',
      note: '',
      wordCount: 1,
      createdAt: project.createdAt,
    })
    render(<MemoryRouter><WritingPage /></MemoryRouter>)

    expect(
      await screen.findByLabelText('修改说明（保存修改版时必填）'),
    ).toBeRequired()
  })

  it('debounces rapid edits into one local write with the latest text', async () => {
    await db.writingProjects.add(project)
    const update = vi.spyOn(db.writingProjects, 'update')
    render(<MemoryRouter><WritingPage /></MemoryRouter>)

    const editor = await screen.findByLabelText('法语正文')
    fireEvent.change(editor, { target: { value: 'Bon' } })
    fireEvent.change(editor, { target: { value: 'Bonjour' } })
    await new Promise((resolve) => window.setTimeout(resolve, 250))

    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenLastCalledWith(
      project.id,
      expect.objectContaining({
        draftBody: 'Bonjour',
      }),
    )
    expect((await db.writingProjects.get(project.id))?.updatedAt).not.toBe(
      project.updatedAt,
    )
  })

  it('tells the writer when automatic local saving fails', async () => {
    const user = userEvent.setup()
    await db.writingProjects.add(project)
    vi.spyOn(db.writingProjects, 'update').mockRejectedValueOnce(
      new Error('Quota exceeded'),
    )
    render(<MemoryRouter><WritingPage /></MemoryRouter>)

    fireEvent.change(await screen.findByLabelText('法语正文'), {
      target: { value: 'Bonjour' },
    })

    expect(
      await screen.findByText(
        '草稿自动保存失败，内容仍在当前页面；请重试后再离开。',
      ),
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: '草稿未保存 · 重试' }))
    await waitFor(async () =>
      expect((await db.writingProjects.get(project.id))?.draftBody).toBe(
        'Bonjour',
      ),
    )
    expect(screen.getByText('草稿已保存在本机')).toBeVisible()
  })

  it('flushes the latest draft when the writer leaves immediately', async () => {
    await db.writingProjects.add(project)
    const update = vi.spyOn(db.writingProjects, 'update')
    const view = render(<MemoryRouter><WritingPage /></MemoryRouter>)

    fireEvent.change(await screen.findByLabelText('法语正文'), {
      target: { value: 'Je pars tout de suite.' },
    })
    view.unmount()

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        project.id,
        expect.objectContaining({ draftBody: 'Je pars tout de suite.' }),
      ),
    )
  })
  it('does not attach an old response after the submitted body changes', async () => {
    const original = 'Je va au cinéma avec mes amis chaque samedi.'
    await db.writingProjects.add({ ...project, draftBody: original })
    let respond!: (value: { model: string; data: unknown }) => void
    vi.spyOn(api, 'writingFeedback').mockImplementation(() => new Promise((resolve) => { respond = resolve }))
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    const editor = await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
    await waitFor(() => expect(api.writingFeedback).toHaveBeenCalledOnce())
    fireEvent.change(editor, { target: { value: `Hier, ${original}` } })
    respond({ model: 'test', data: { summary: '请修正动词', nextStep: '检查主谓一致', priorities: ['动词变化'], corrections: [{ original: 'Je va', suggestion: 'Je vais', reason: '主语是第一人称' }] } })
    expect(await screen.findByText(/正文在批改期间已变化/)).toBeVisible()
    expect(await db.writingCorrections.count()).toBe(0)
    expect(await db.aiAnalyses.count()).toBe(0)
    expect(await db.writingVersions.count()).toBe(0)
    expect(screen.getByRole('button', { name: '请求 Codex 写作建议' })).toBeEnabled()
    expect(editor).toHaveValue(`Hier, ${original}`)
  })

  it('buffers immediately before the debounced database write and removes the buffer after saving', async () => {
    await db.writingProjects.add(project)
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    fireEvent.change(await screen.findByLabelText('法语正文'), { target: { value: 'La dernière phrase.' } })
    expect(JSON.parse(sessionStorage.getItem(`parcours.writing.draft.${project.id}`)!)).toMatchObject({ body: 'La dernière phrase.' })
    expect((await db.writingProjects.get(project.id))?.draftBody).toBeUndefined()
    await waitFor(async () => expect((await db.writingProjects.get(project.id))?.draftBody).toBe('La dernière phrase.'))
    expect(sessionStorage.getItem(`parcours.writing.draft.${project.id}`)).toBeNull()
  })

  it('flushes the final keystroke for a native quit before the debounce expires', async () => {
    const { flushWritingDraftWrites } = await import('@/lib/writingDraftFlush')
    await db.writingProjects.add(project)
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    fireEvent.change(await screen.findByLabelText('法语正文'), { target: { value: 'La phrase finale.' } })
    expect((await db.writingProjects.get(project.id))?.draftBody).toBeUndefined()
    await flushWritingDraftWrites()
    expect((await db.writingProjects.get(project.id))?.draftBody).toBe('La phrase finale.')
  })

  it('recovers the last unsaved browser draft with its rationale then persists it', async () => {
    await db.writingProjects.add({ ...project, draftBody: 'Earlier draft.' })
    sessionStorage.setItem(`parcours.writing.draft.${project.id}`, JSON.stringify({ body: 'La phrase récupérée.', note: '修改依据', projectCreatedAt: project.createdAt, baseDraftUpdatedAt: '' }))
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    expect(await screen.findByLabelText('法语正文')).toHaveValue('La phrase récupérée.')
    await waitFor(async () => expect(await db.writingProjects.get(project.id)).toMatchObject({ draftBody: 'La phrase récupérée.', draftNote: '修改依据' }))
  })

  it('does not replace a newer saved database draft with a stale recovery buffer', async () => {
    await db.writingProjects.add({ ...project, draftBody: 'Le texte récent.', draftUpdatedAt: '2026-09-05T12:00:00.000Z' })
    sessionStorage.setItem(`parcours.writing.draft.${project.id}`, JSON.stringify({ body: 'Old buffer.', note: '', projectCreatedAt: project.createdAt, baseDraftUpdatedAt: '', bufferedAt: '2026-09-04T12:00:00.000Z' }))
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    expect(await screen.findByLabelText('法语正文')).toHaveValue('Le texte récent.')
  })

  it('paginates projects and versions without changing the active draft', async () => {
    await db.writingProjects.bulkPut(Array.from({ length: 6 }, (_, index) => ({ ...project, id: `paged-${index}`, title: `Texte ${index}`, draftBody: 'Le brouillon reste intact.' })))
    await db.writingVersions.bulkPut(Array.from({ length: 7 }, (_, index) => ({ id: `version-${index}`, projectId: 'paged-5', kind: 'initial' as const, body: `Version ${index}`, note: '', wordCount: 2, createdAt: project.createdAt })))
    const user = userEvent.setup()
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    await screen.findByLabelText('法语正文')
    expect(screen.queryByRole('button', { name: /Texte 0/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('navigation', { name: '写作项目分页' }).querySelector('button:last-child')!)
    expect(screen.getByRole('button', { name: /Texte 0/ })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '版本 7' }))
    expect(screen.getAllByRole('button', { name: '恢复为新版本' })).toHaveLength(2)
    await user.click(screen.getByRole('navigation', { name: '写作版本分页' }).querySelector('button:last-child')!)
    expect(screen.getByRole('navigation', { name: '写作版本分页' })).toHaveTextContent('2 / 4')
    await user.click(screen.getByRole('button', { name: '正文' }))
    expect(screen.getByLabelText('法语正文')).toHaveValue('Le brouillon reste intact.')
    expect(await db.writingVersions.count()).toBe(7)
  })

})

const sourceBody = '  Je va au cinéma. Je écoute la radio chaque soir.  '
const sourceFeedback = {
  model: 'test',
  data: {
    summary: '请检查动词与省音。', nextStep: '逐项决定是否接受。', priorities: ['动词变化'],
    corrections: [
      { original: 'Je va', suggestion: 'Je vais', reason: '第一人称单数使用 vais。' },
      { original: 'Je écoute', suggestion: "J'écoute", reason: '元音前需要省音。' },
    ],
  },
}

describe('immutable writing feedback sources', () => {
  it.each(['read', 'review-write'] as const)('preserves typing during suggestion adoption at %s and rolls back the unused suggestion and review record', async (stage) => {
    await db.writingProjects.add({ ...project, draftBody: sourceBody })
    vi.spyOn(api, 'writingFeedback').mockResolvedValue(sourceFeedback)
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    const editor = await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
    await screen.findByText(/2 条建议等待/)
    // The success message can render before the live query exposes the rows.
    const adopt = await screen.findByRole('button', { name: '采用并复习' })
    const before = await db.writingCorrections.toArray()
    let resume!: () => void
    const blocked = new Promise<void>((resolve) => { resume = resolve })
    const originalGet = db.writingCorrections.get.bind(db.writingCorrections)
    const originalPut = db.errors.put.bind(db.errors)
    const pendingOperation = stage === 'read'
      ? vi.spyOn(db.writingCorrections, 'get').mockImplementationOnce((key) =>
        originalGet(key).then((result) => Dexie.waitFor(blocked).then(() => result)))
      : vi.spyOn(db.errors, 'put').mockImplementationOnce((value) =>
        originalPut(value).then((result) => Dexie.waitFor(blocked).then(() => result)))
    fireEvent.click(adopt)
    await waitFor(() => expect(pendingOperation).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('button', { name: '正文' }))
    const newer = `${sourceBody} Je garde cette nouvelle phrase.`
    fireEvent.change(editor, { target: { value: newer } })
    resume()
    expect(await screen.findByText(/正文在采用建议期间已变化/)).toBeVisible()
    expect(editor).toHaveValue(newer)
    await waitFor(async () => expect((await db.writingProjects.get(project.id))?.draftBody).toBe(newer))
    expect(await db.writingCorrections.toArray()).toEqual(before)
    expect(await db.errors.count()).toBe(0)
    expect(await db.evidenceEvents.count()).toBe(0)
  })

  it('keeps the original body and pending suggestions if adopting and scheduling review fails', async () => {
    await db.writingProjects.add({ ...project, draftBody: sourceBody })
    vi.spyOn(api, 'writingFeedback').mockResolvedValue(sourceFeedback)
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    const editor = await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
    await screen.findByText(/2 条建议等待/)
    const before = await db.writingCorrections.toArray()
    vi.spyOn(db.errors, 'put').mockRejectedValueOnce(new Error('复习记录保存失败'))
    fireEvent.click(screen.getByRole('button', { name: '采用并复习' }))
    expect(await screen.findByText('复习记录保存失败')).toBeVisible()
    expect(editor).toHaveValue(sourceBody)
    expect(await db.writingCorrections.toArray()).toEqual(before)
    expect(await db.errors.count()).toBe(0)
    expect(await db.evidenceEvents.count()).toBe(0)
  })

  it.each([
    ['deepseek-v4-pro', 'DeepSeek 辅助反馈 · 中文解释'],
    ['gpt-6-astra', 'Codex 辅助反馈 · 中文解释'],
    ['legacy-provider', 'AI 辅助反馈 · 中文解释'],
  ])('identifies saved %s feedback without changing its stored source', async (model, label) => {
    await db.writingProjects.add(project)
    const analysis = { id: 'historical-feedback', kind: 'writing' as const, sourceId: project.id, model,
      summary: '历史写作建议', detailsJson: JSON.stringify({ summary: '历史写作建议', priorities: [], nextStep: '继续练习。' }), createdAt: project.createdAt }
    await db.aiAnalyses.add(analysis)
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '反馈' }))
    expect(await screen.findByText(label)).toBeVisible()
    expect(await db.aiAnalyses.toArray()).toEqual([analysis])
  })

  it('stores the exact submitted body without claiming a revision and preserves source ranges while accepting', async () => {
    await db.writingProjects.add({ ...project, draftBody: sourceBody })
    vi.spyOn(api, 'writingFeedback').mockResolvedValue(sourceFeedback)
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    const editor = await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
    await screen.findByText(/2 条建议等待/)
    const [snapshot] = await db.writingVersions.toArray()
    const corrections = (await db.writingCorrections.toArray()).sort((a, b) => a.startOffset - b.startOffset)
    expect(snapshot).toMatchObject({ body: sourceBody, sourceSnapshot: true })
    expect(corrections.every((correction) => correction.versionId === snapshot.id)).toBe(true)
    for (const correction of corrections) {
      expect(snapshot.body.slice(correction.sourceStartOffset, correction.sourceEndOffset)).toBe(correction.original)
    }
    expect(editor).toHaveValue(sourceBody)
    expect(await db.evidenceEvents.count()).toBe(0)
    expect((await db.writingProjects.get(project.id))?.status).toBe('draft')
    expect(screen.getByRole('button', { name: '保存初稿' })).toBeInTheDocument()
    const adoptAndReview = screen.getByRole('button', { name: '采用并复习' })
    fireEvent.click(adoptAndReview)
    fireEvent.click(adoptAndReview)
    await waitFor(async () => expect((await db.writingCorrections.get(corrections[0].id))?.status).toBe('accepted'))
    const shifted = await db.writingCorrections.get(corrections[1].id)
    expect(shifted).toMatchObject({
      startOffset: corrections[1].startOffset + 2,
      endOffset: corrections[1].endOffset + 2,
      sourceStartOffset: corrections[1].sourceStartOffset,
      sourceEndOffset: corrections[1].sourceEndOffset,
    })
    expect((await db.writingVersions.get(snapshot.id))?.body).toBe(sourceBody)
    // Acceptance also records evidence, updates the editor, then saves its draft.
    // Await that complete user action before unmount can flush into the next fixture.
    const acceptedBody = sourceBody.replace('Je va', 'Je vais')
    await waitFor(() => expect(editor).toHaveValue(acceptedBody))
    await waitFor(async () => expect((await db.writingProjects.get(project.id))?.draftBody).toBe(acceptedBody))
    await waitFor(async () => expect(await db.errors.count()).toBe(1))
    expect(await db.evidenceEvents.count()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: '版本 1' }))
    expect(screen.getByText('批改原稿快照')).toBeVisible()
    expect(screen.queryByRole('button', { name: '恢复为新版本' })).not.toBeInTheDocument()
  })

  it('adopts a chosen wording suggestion without automatically declaring an error or scheduling review', async () => {
    const body = 'Je trouvais mes journées très répétitives.'
    await db.writingProjects.add({ ...project, draftBody: body })
    vi.spyOn(api, 'writingFeedback').mockResolvedValue({ model: 'test', data: {
      summary: '可以按想表达的强度选择措辞。', nextStep: '保留自己的表达意图。', priorities: ['这是一条可选措辞建议。'],
      corrections: [{ kind: 'expression-suggestion', original: 'très répétitives', suggestion: 'répétitives', reason: '如果不需要强调程度，可以省略 très。' }],
    } })
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    const editor = await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
    await screen.findByText(/1 条建议等待/)
    expect(screen.getByText('可选表达建议')).toBeVisible()
    expect(screen.queryByRole('button', { name: '采用并复习' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '逐句建议 1 / 1' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '查看整体建议' }))
    expect(screen.getByRole('heading', { name: '整体写作建议' })).toBeVisible()
    expect(screen.getByRole('button', { name: '已到整体建议' })).toBeDisabled()
    expect(editor).toHaveValue(body)
    fireEvent.click(screen.getByRole('button', { name: '返回逐句建议' }))
    expect(screen.getByRole('heading', { name: '逐句建议 1 / 1' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '采用表达建议' }))
    await screen.findByText('已采用建议，草稿已更新。')
    expect(editor).toHaveValue('Je trouvais mes journées répétitives.')
    await waitFor(async () => expect((await db.writingProjects.get(project.id))?.draftBody).toBe('Je trouvais mes journées répétitives.'))
    expect(await db.errors.count()).toBe(0)
    expect(await db.evidenceEvents.count()).toBe(0)
    const [snapshot] = await db.writingVersions.toArray()
    expect(snapshot.body).toBe(body)
    expect((await db.writingCorrections.toArray())[0].status).toBe('accepted')
    expect((await db.writingCorrections.toArray())[0].category).toBeUndefined()
  })

  it.each([
    ['offrir davantage de place aux enfants', 'permettre aux enfants de se déplacer sans être exposés à la circulation automobile', '可选的论证优化：原表达正确，但强调空间大小；修改后直接回应前句的步行安全，使理由与例子联系更紧密。', 'article-gender'],
    ['Certes, cet objectif me paraît utile ; toutefois,', 'Si cet objectif me paraît utile,', '可选的表达优化：原句语法正确，但两段连续使用同一转折词略显重复。改为让步用法的 si，可简洁引出对实施方式的保留意见。', 'word-order'],
  ] as const)('adopts the actual legacy optional wording %s without rewriting its history or creating review debt', async (original, replacement, explanationZh, category) => {
    const body = `Le texte : ${original} dans cette ville.`
    const correction = { id: 'legacy-optional', projectId: project.id, original, replacement, explanationZh, category,
      startOffset: body.indexOf(original), endOffset: body.indexOf(original) + original.length,
      status: 'pending' as const, createdAt: project.createdAt, updatedAt: project.createdAt }
    await db.writingProjects.add({ ...project, draftBody: body })
    await db.writingCorrections.add(correction)
    await db.aiAnalyses.add({ id: 'legacy-optional-analysis', kind: 'writing', sourceId: project.id, model: 'gpt-6-astra', summary: '可选优化',
      detailsJson: JSON.stringify({ correctionIds: [correction.id] }), createdAt: project.createdAt })
    const beforeRetests = await db.errorRetests.toArray(), beforeSkills = await db.skillStates.toArray()
    const view = render(<MemoryRouter><WritingPage /></MemoryRouter>)
    const editor = await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '反馈' }))
    expect(await screen.findByText('可选表达建议')).toBeVisible()
    expect(screen.queryByRole('button', { name: '采用并复习' })).not.toBeInTheDocument()
    expect(view.container.querySelector('.writing-correction-page del')).toBeNull()
    expect(await db.writingCorrections.get(correction.id)).toEqual(correction)
    fireEvent.click(screen.getByRole('button', { name: '采用表达建议' }))
    await screen.findByText('已采用建议，草稿已更新。')
    const updatedBody = body.replace(original, replacement)
    expect(editor).toHaveValue(updatedBody)
    await waitFor(async () => expect((await db.writingProjects.get(project.id))?.draftBody).toBe(updatedBody))
    const accepted = await db.writingCorrections.get(correction.id)
    expect({ ...accepted, updatedAt: correction.updatedAt }).toEqual({ ...correction, status: 'accepted' })
    expect(await db.errors.count()).toBe(0)
    expect(await db.evidenceEvents.count()).toBe(0)
    expect(await db.errorRetests.toArray()).toEqual(beforeRetests)
    expect(await db.skillStates.toArray()).toEqual(beforeSkills)
  })

  it('rechecks the stored suggestion type before a stale adopt-and-review action writes an error', async () => {
    await db.writingProjects.add({ ...project, draftBody: sourceBody })
    vi.spyOn(api, 'writingFeedback').mockResolvedValue(sourceFeedback)
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
    await screen.findByText(/2 条建议等待/)
    // The summary and the live-query correction controls render separately.
    const adoptAndReview = await screen.findByRole('button', { name: '采用并复习' })
    const originalGet = db.writingCorrections.get.bind(db.writingCorrections)
    vi.spyOn(db.writingCorrections, 'get').mockImplementationOnce((key) => originalGet(key).then((stored) =>
      db.writingCorrections.update(stored!.id, { kind: 'expression-suggestion' }).then(() => originalGet(key))))
    fireEvent.click(adoptAndReview)
    await screen.findByText('已采用建议，草稿已更新。')
    expect(await db.errors.count()).toBe(0)
    expect(await db.evidenceEvents.count()).toBe(0)
  })

  it.each([false, true])('reuses an exact older saved version (snapshot=%s) instead of the latest different body', async (sourceSnapshot) => {
    await db.writingProjects.add({ ...project, draftBody: sourceBody })
    const version = { projectId: project.id, kind: 'initial' as const, body: sourceBody, note: '', wordCount: 12, createdAt: project.createdAt }
    await db.writingVersions.bulkAdd([
      { ...version, id: 'matching-original', sourceSnapshot },
      { ...version, id: 'latest-different', body: 'Une autre version entièrement différente.', createdAt: '2026-09-05T00:00:00.000Z' },
    ])
    vi.spyOn(api, 'writingFeedback').mockResolvedValue(sourceFeedback)
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
    await screen.findByText(/2 条建议等待/)
    expect(vi.mocked(api.writingFeedback).mock.calls[0][0].body).toBe(sourceBody)
    expect(await db.writingVersions.count()).toBe(2)
    expect((await db.writingCorrections.toArray()).every((item) => item.versionId === 'matching-original')).toBe(true)
    expect((await db.writingVersions.get('matching-original'))?.sourceSnapshot).toBe(sourceSnapshot)
  })

  it('rolls back the snapshot and analysis when correction persistence fails', async () => {
    await db.writingProjects.add({ ...project, draftBody: sourceBody })
    vi.spyOn(api, 'writingFeedback').mockResolvedValue(sourceFeedback)
    vi.spyOn(db.writingCorrections, 'bulkAdd').mockRejectedValueOnce(new Error('合成保存失败'))
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    const editor = await screen.findByLabelText('法语正文')
    fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
    expect(await screen.findByText('合成保存失败')).toBeVisible()
    expect(await db.writingVersions.count()).toBe(0)
    expect(await db.aiAnalyses.count()).toBe(0)
    expect(await db.writingCorrections.count()).toBe(0)
    expect(editor).toHaveValue(sourceBody)
  })
})

describe('completed course writing continuation', () => {
  async function completedCourse() {
    // A valid stored version chain; this fixture checks navigation, not prose quality.
    const body = Array.from({ length: 28 }, () => 'Je raconte une rencontre importante avec précision.').join(' ')
    const now = '2026-09-10T10:10:00.000Z'
    await db.tasks.bulkAdd((['grammar', 'input', 'vocabulary', 'writing'] as const).map((category) => ({
      id: `task-w21-${category}`, weekId: 21, category, title: category, required: true, plannedMinutes: 120,
      actualMinutes: 1, scheduledDate: '2026-09-10', status: 'completed' as const, completedAt: now, updatedAt: now,
    })))
    await db.writingProjects.add({ ...project, weekId: 21, targetMin: 180, targetMax: 210, status: 'final', draftBody: body })
    await db.writingVersions.bulkAdd((['initial', 'revision-content', 'revision-language', 'final'] as const).map((kind, index) => ({
      id: `finished-${index}`, projectId: project.id, kind, body: index === 0 ? body.replace('raconte', 'décris') : index === 1 ? body.replace('importante', 'inattendue') : body,
      note: index ? 'Modification documentée.' : '', wordCount: 196, createdAt: `2026-09-10T10:0${index}:00.000Z`,
    })))
    return body
  }

  it('recovers a persisted non-diagnostic final with missing writing evidence and task completion on re-entry', async () => {
    await completedCourse()
    await db.tasks.update('task-w21-writing', { status: 'in-progress', completedAt: undefined })
    const savedVersions = await db.writingVersions.toArray()
    render(<MemoryRouter initialEntries={['/writing?week=21&task=task-w21-writing']}><WritingPage /></MemoryRouter>)
    await screen.findByLabelText('法语正文')
    await waitFor(async () => expect((await db.tasks.get('task-w21-writing'))?.status).toBe('completed'))
    expect(await db.evidenceEvents.where('sourceId').equals('finished-3').count()).toBe(1)
    expect(await db.evidenceEvents.where('sourceId').equals('task-w21-writing').count()).toBe(1)
    expect(await db.writingVersions.toArray()).toEqual(savedVersions)
    expect(await screen.findByRole('link', { name: '查看本课完成记录' })).toBeVisible()
  })

  it('reports the saved-final stage after evidence failure and retries completion without creating another final', async () => {
    await completedCourse()
    await db.writingVersions.delete('finished-3')
    await db.writingProjects.update(project.id, { status: 'draft' })
    await db.tasks.update('task-w21-writing', { status: 'in-progress', completedAt: undefined })
    const add = vi.spyOn(db.evidenceEvents, 'add').mockRejectedValue(new Error('合成证据保存失败'))
    render(<MemoryRouter initialEntries={['/writing?week=21&task=task-w21-writing']}><WritingPage /></MemoryRouter>)
    await screen.findByLabelText('法语正文')
    fireEvent.change(await screen.findByLabelText('修改说明（保存修改版时必填）'), { target: { value: '完成最终核对。' } })
    fireEvent.click(screen.getByRole('button', { name: '保存定稿' }))
    expect(await screen.findByText(/定稿已保存；写作证据保存失败/)).toBeVisible()
    const savedVersions = await db.writingVersions.toArray()
    expect(savedVersions.filter((version) => version.kind === 'final')).toHaveLength(1)
    expect((await db.tasks.get('task-w21-writing'))?.status).toBe('in-progress')
    expect(screen.queryByRole('link', { name: '查看本课完成记录' })).not.toBeInTheDocument()
    add.mockRestore()
    fireEvent.click(screen.getByRole('button', { name: '重试完成记录' }))
    expect(await screen.findByRole('link', { name: '查看本课完成记录' })).toBeVisible()
    expect(await db.writingVersions.toArray()).toEqual(savedVersions)
    expect(await db.evidenceEvents.where('sourceId').equals(savedVersions.find((version) => version.kind === 'final')!.id).count()).toBe(1)
    expect(await db.evidenceEvents.where('sourceId').equals('task-w21-writing').count()).toBe(1)
  })

  it('does not show completion from an old completed flag while its missing evidence cannot be recovered', async () => {
    await completedCourse()
    const add = vi.spyOn(db.evidenceEvents, 'add').mockRejectedValue(new Error('合成证据保存失败'))
    render(<MemoryRouter initialEntries={['/writing?week=21&task=task-w21-writing']}><WritingPage /></MemoryRouter>)
    expect(await screen.findByText(/定稿已保存；写作证据保存失败/)).toBeVisible()
    expect((await db.tasks.get('task-w21-writing'))?.status).toBe('completed')
    expect(screen.queryByText('本课写作已完成，定稿与修改过程已保留。')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '查看本课完成记录' })).not.toBeInTheDocument()
    add.mockRestore()
    fireEvent.click(screen.getByRole('button', { name: '重试完成记录' }))
    expect(await screen.findByRole('link', { name: '查看本课完成记录' })).toBeVisible()
    expect(await db.evidenceEvents.where('sourceId').equals('task-w21-writing').count()).toBe(1)
  })

  it('offers the saved course record and removes the ready-to-leave action while the final body is being changed', async () => {
    const body = await completedCourse()
    render(<MemoryRouter initialEntries={['/writing?week=21&task=task-w21-writing']}><WritingPage /></MemoryRouter>)
    expect(await screen.findByRole('link', { name: '查看本课完成记录' })).toHaveAttribute('href', '/curriculum/21')
    expect(screen.getByText('本课写作已完成，定稿与修改过程已保留。')).toBeVisible()
    fireEvent.change(screen.getByLabelText('法语正文'), { target: { value: `${body} Je précise encore ce point.` } })
    await waitFor(() => expect(screen.queryByRole('link', { name: '查看本课完成记录' })).not.toBeInTheDocument())
    expect((await db.writingVersions.get('finished-3'))?.body).toBe(body)
    await waitFor(async () => expect((await db.writingProjects.get(project.id))?.draftBody).toContain('Je précise encore'))
  })

  it('does not borrow another completed course for a project with no course association', async () => {
    await completedCourse()
    await db.writingProjects.update(project.id, { weekId: undefined })
    render(<MemoryRouter><WritingPage /></MemoryRouter>)
    await screen.findByLabelText('法语正文')
    expect(screen.queryByRole('link', { name: '查看本课完成记录' })).not.toBeInTheDocument()
  })

  it('reads historical bodies without restoring them or changing the final project', async () => {
    const body = await completedCourse()
    const savedProject = await db.writingProjects.get(project.id)
    const savedVersions = await db.writingVersions.toArray()
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/writing?week=21&task=task-w21-writing']}><WritingPage /></MemoryRouter>)
    await user.click(await screen.findByRole('button', { name: '版本 4' }))
    await user.click(screen.getByRole('button', { name: '查看定稿正文' }))
    expect(screen.getByLabelText('历史版本正文')).toHaveValue(body)
    expect(screen.getByLabelText('历史版本正文')).toHaveAttribute('readonly')
    await user.click(screen.getByRole('button', { name: '返回版本列表' }))
    await user.click(screen.getByRole('navigation', { name: '写作版本分页' }).querySelector('button:last-child')!)
    await user.click(screen.getByRole('button', { name: '查看初稿正文' }))
    expect(screen.getByLabelText('历史版本正文')).toHaveValue(body.replace('raconte', 'décris'))
    await user.click(screen.getByRole('button', { name: '正文' }))
    expect(screen.getByLabelText('法语正文')).toHaveValue(body)
    expect(await db.writingProjects.get(project.id)).toEqual(savedProject)
    expect(await db.writingVersions.toArray()).toEqual(savedVersions)
  })
})

it('does not offer a final version when only a feedback snapshot has the language-revision kind', async () => {
  await db.writingProjects.add({ ...project, draftBody: sourceBody })
  await db.writingVersions.bulkAdd(['initial', 'revision-content'].map((kind, index) => ({
    id: `real-stage-${index}`, projectId: project.id, kind: kind as 'initial' | 'revision-content',
    body: `Un ancien texte ${index}.`, note: '已手动保存', wordCount: 4, createdAt: project.createdAt,
  })))
  vi.spyOn(api, 'writingFeedback').mockResolvedValue(sourceFeedback)
  render(<MemoryRouter><WritingPage /></MemoryRouter>)
  await screen.findByLabelText('法语正文')
  fireEvent.click(screen.getByRole('button', { name: '请求 Codex 写作建议' }))
  await screen.findByText(/2 条建议等待/)
  expect(screen.getByRole('button', { name: '保存语言修改' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '保存定稿' })).not.toBeInTheDocument()
})

it('directly finalizes a target-length draft while retaining an immutable initial and no invented revisions', async () => {
  const body = 'Bonjour je présente mon quartier et mes amis. '.repeat(10).trim()
  await db.writingProjects.add({ ...project, draftBody: body })
  render(<MemoryRouter><WritingPage /></MemoryRouter>)
  await userEvent.click(await screen.findByRole('button', { name: '直接定稿' }))
  await waitFor(async () => expect((await db.writingProjects.get(project.id))?.status).toBe('final'))
  const versions = await db.writingVersions.where('projectId').equals(project.id).sortBy('createdAt')
  expect(versions.map(version => version.kind)).toEqual(['initial', 'final'])
  expect(versions.map(version => version.body)).toEqual([body, body])
  expect(versions[0].id).not.toBe(versions[1].id)
})

it('opens a specified portfolio project instead of the most recently updated project', async () => {
  await db.writingProjects.bulkAdd([project, { ...project, id: 'newest', title: 'Different newest project', updatedAt: '2026-09-21T12:00:00.000Z' }])
  render(<MemoryRouter initialEntries={[`/writing?project=${project.id}&view=versions`]}><WritingPage /></MemoryRouter>)
  expect(await screen.findByRole('heading', { name: project.title })).toBeVisible()
  expect(screen.getByRole('button', { name: '版本 0' })).toHaveAttribute('aria-pressed', 'true')
})

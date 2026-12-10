import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { StrictMode } from 'react'
import Dexie from 'dexie'
import userEvent from '@testing-library/user-event'
import type { ExerciseGenerationProgress } from '@/lib/api'
import type { ExerciseSet } from '@/types/domain'
import { afterEach, describe, expect, it, vi } from 'vitest'

const generateExerciseMock = vi.hoisted(() => vi.fn<(_unit: unknown, _source: unknown, _context: unknown, _model: unknown, options: { signal: AbortSignal; onProgress: (progress: ExerciseGenerationProgress) => void }) => Promise<Omit<ExerciseSet, 'id' | 'unitId' | 'taskId' | 'level' | 'generator' | 'createdAt'>>>())
const aiStatusMock = vi.hoisted(() => vi.fn(() => new Promise(() => undefined)))

vi.mock('@/lib/api', () => ({ api: { aiStatus: aiStatusMock, generateExercise: generateExerciseMock } }))

import { db } from '@/db/db'
import { flushPracticeDraftWrites } from '@/lib/practicePersistence'
import { interruptPracticeGenerations, type PracticeGenerationRecord } from '@/lib/practiceGeneration'
import { PracticePage } from '@/features/practice/PracticePage'

afterEach(async () => {
  cleanup()
  await interruptPracticeGenerations()
  await flushPracticeDraftWrites()
  aiStatusMock.mockReset()
  aiStatusMock.mockImplementation(() => new Promise(() => undefined))
  generateExerciseMock.mockReset()
  window.sessionStorage.clear()
  await Promise.all([
    db.exerciseSets.clear(),
    db.exerciseAttempts.clear(),
    db.sessions.clear(),
    db.tasks.clear(),
    db.settings.clear(),
    db.preferences.clear(),
    db.errors.clear(),
    db.skillStates.clear(),
    db.evidenceEvents.clear(),
  ])
})

describe('practice launch', () => {
  it('continues generation across navigation, shows its progress on return, and saves while away without a duplicate request', async () => {
    const { studyUnitById } = await import('@/legacy/studyCatalog')
    const { buildPracticeLearnerContext } = await import('@/lib/adaptivePractice')
    const { generateLocalExercise } = await import('@/lib/localPractice')
    const unit = studyUnitById('grammar-week-3')!
    const prepared = generateLocalExercise(unit, await buildPracticeLearnerContext(unit, 15, db, { questionCount: 6 }))
    let finish!: (value: typeof prepared) => void
    let progress!: (value: ExerciseGenerationProgress) => void
    generateExerciseMock.mockImplementation((_unit, _source, _context, _model, options) => {
      progress = options.onProgress
      return new Promise((resolve) => { finish = resolve })
    })
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: [] })
    function Navigation() { const navigate = useNavigate(); return <><button onClick={() => navigate('/other')}>去其他页面</button><button onClick={() => navigate('/practice/grammar-week-3')}>返回练习</button></> }
    render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Navigation /><Routes><Route path="/practice/:unitId" element={<PracticePage />} /><Route path="/other" element={<p>其他学习页面</p>} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /^6 道题/ }))
    fireEvent.click(await screen.findByRole('button', { name: '使用 Codex 生成 6 题' }))
    await waitFor(() => expect(generateExerciseMock).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('button', { name: '去其他页面' }))
    expect(generateExerciseMock.mock.calls[0][4].signal.aborted).toBe(false)
    act(() => progress({ completedQuestions: 0, totalQuestions: 6, batchIndex: 1, batchCount: 1, stage: 'reviewing' }))
    fireEvent.click(screen.getByRole('button', { name: '返回练习' }))
    expect(await screen.findByText('正在核对答案与解析')).toBeVisible()
    expect(generateExerciseMock).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '去其他页面' }))
    act(() => finish(prepared))
    await waitFor(async () => expect(await db.exerciseSets.count()).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: '返回练习' }))
    expect(await screen.findByText('题目 1 / 6')).toBeVisible()
    expect(generateExerciseMock).toHaveBeenCalledOnce()
  })

  it.each(['running', 'interrupted', 'cancelled', 'failed'] as const)('does not restart a persisted %s request from an old automatic AI launch', async (status) => {
    const record: PracticeGenerationRecord = { version: 1, id: 'cold-job', request: {
      contextKey: JSON.stringify(['grammar-week-3', 'task-w3-grammar', []]), unitId: 'grammar-week-3', taskId: 'task-w3-grammar',
      count: 6, mode: 'ai', scope: 'unit', sourceText: '', focusErrorIds: [], includeNotDue: false, reasoningEffort: 'high',
    }, status, message: '上次出题记录', createdAt: '2026-09-13T00:00:00.000Z', updatedAt: '2026-09-13T00:00:00.000Z' }
    await db.preferences.put({ id: 'primary', updatedAt: record.updatedAt, practiceGenerations: [record] })
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: [] })
    render(<MemoryRouter initialEntries={[{ pathname: '/practice/grammar-week-3', state: { autoGenerate: true, preferredMode: 'ai' } }]}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    expect(await screen.findByRole('button', { name: status === 'cancelled' ? '使用 Codex 生成 6 题' : '重新用 Codex 生成 6 题' })).toBeEnabled()
    expect(generateExerciseMock).not.toHaveBeenCalled()
    expect(await db.exerciseSets.count()).toBe(0)
    if (status === 'running') expect(screen.getByText(/上次出题已中断/)).toBeVisible()
  })

  it('preserves an explicit AI launch when Codex is unavailable instead of starting a local group', async () => {
    aiStatusMock.mockResolvedValue({ configured: true, reachable: false, models: [] })
    render(<MemoryRouter initialEntries={[{ pathname: '/practice/grammar-week-1', state: { autoGenerate: true, preferredMode: 'ai' } }]}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    expect(await screen.findByRole('button', { name: '重新检查 Codex 连接' })).toBeVisible()
    expect(await db.exerciseSets.count()).toBe(0)
    expect(generateExerciseMock).not.toHaveBeenCalled()
  })

  it('restores a complete pending candidate after closing the page and database, then retries saving without Codex', async () => {
    const { studyUnitById } = await import('@/legacy/studyCatalog')
    const { buildPracticeLearnerContext } = await import('@/lib/adaptivePractice')
    const { generateLocalExercise } = await import('@/lib/localPractice')
    const unit = studyUnitById('grammar-week-3')!
    generateExerciseMock.mockResolvedValue(generateLocalExercise(unit, await buildPracticeLearnerContext(unit, 15, db, { questionCount: 6 })))
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: [] })
    const add = vi.spyOn(db.exerciseSets, 'add').mockRejectedValueOnce(new Error('local write failed'))
    const first = render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /^6 道题/ }))
    fireEvent.click(await screen.findByRole('button', { name: '使用 Codex 生成 6 题' }))
    await screen.findByRole('button', { name: '重试保存' })
    const pending = (await db.preferences.get('primary'))!.practiceGenerations![0].candidate!
    first.unmount(); sessionStorage.clear(); db.close(); await db.open()
    add.mockRestore()
    render(<MemoryRouter initialEntries={[{ pathname: '/practice/grammar-week-3', state: { autoGenerate: true, preferredMode: 'ai' } }]}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: '重试保存' }))
    await screen.findByText('题目 1 / 6')
    expect((await db.exerciseSets.toArray())[0].id).toBe(pending.id)
    expect(await db.exerciseSets.count()).toBe(1)
    expect(generateExerciseMock).toHaveBeenCalledOnce()
  })

  it('shows a grammar source, keeps its editor after clearing, and sends only the explicitly generated current text', async () => {
    const user = userEvent.setup()
    const { studyUnitById } = await import('@/legacy/studyCatalog')
    const { buildPracticeLearnerContext } = await import('@/lib/adaptivePractice')
    const { generateLocalExercise } = await import('@/lib/localPractice')
    const unit = studyUnitById('grammar-week-3')!
    const context = await buildPracticeLearnerContext(unit, 15, db, { questionCount: 6 })
    generateExerciseMock.mockResolvedValue(generateLocalExercise(unit, context))
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: ['deepseek-v4-flash'] })
    const original = 'Je suis étudiante et mon amie habite dans un quartier près de la gare.'
    render(<MemoryRouter initialEntries={[{ pathname: '/practice/grammar-week-3', state: { sourceText: original, preferredMode: 'ai', autoGenerate: true, questionCount: 6 } }]}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    await screen.findByRole('button', { name: '使用 Codex 生成 6 题' })
    const summary = screen.getByText(`本次短段 · ${original.length} 字符 · 仅用于 AI`)
    expect(summary.closest('aside')).not.toBeNull()
    expect(generateExerciseMock).not.toHaveBeenCalled()
    await user.click(summary)
    const editor = screen.getByRole('textbox', { name: '查看或编辑本次短段' })
    expect(editor).toHaveValue(original)
    await user.clear(editor)
    expect(screen.getByText('本次短段 · 0 字符 · 仅用于 AI')).toBeVisible()
    expect(editor).toBeVisible()
    await user.click(screen.getByText('本次短段 · 0 字符 · 仅用于 AI'))
    await user.click(screen.getByText('本次短段 · 0 字符 · 仅用于 AI'))
    const edited = 'Mon amie est française et elle travaille avec moi dans notre quartier.'
    await user.type(editor, edited)
    expect(generateExerciseMock).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '使用 Codex 生成 6 题' }))
    await screen.findByText('题目 1 / 6')
    expect(generateExerciseMock).toHaveBeenCalledTimes(1)
    expect(generateExerciseMock.mock.calls[0][1]).toBe(edited)
  })

  it('starts one complete diagnostic after StrictMode cleanup without reporting a user cancellation', async () => {
    render(<StrictMode><MemoryRouter initialEntries={['/practice/grammar-week-1?start=1']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter></StrictMode>)
    await screen.findByText('题目 1 / 8')
    const sets = await db.exerciseSets.toArray()
    expect(sets).toHaveLength(1)
    expect(sets[0].questions).toHaveLength(8)
    expect(screen.queryByText('已取消生成，未保存不完整题组。')).not.toBeInTheDocument()
  })

  it('defaults to 25 with an available same-level alternative instead of silently starting six', async () => {
    render(<MemoryRouter initialEntries={['/practice/grammar-week-3?start=1']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    expect(await screen.findByRole('button', { name: /25 道题.*正式练习/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: '开始 25 道本地练习' })).not.toBeInTheDocument()
    expect(screen.getByText(/当前范围本地最多 6 题，不能组成所选的 25 题/)).toBeVisible()
    expect(screen.getByText(/可包含此前课程和较低级别内容，不纳入后续课程题目/)).toBeVisible()
    expect(await db.exerciseSets.count()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'A1 同级综合复习' }))
    fireEvent.click(screen.getByRole('button', { name: '开始 25 道本地练习' }))
    await waitFor(async () => expect(await db.exerciseSets.count()).toBe(1))
    const set = (await db.exerciseSets.toArray())[0]
    expect(set).toMatchObject({ scope: 'level', level: 'A1', generator: 'local' })
    expect(set.taskId).toBeUndefined()
    expect(set.questions).toHaveLength(25)
  })

  it('offers only available starts for the chosen scope and keeps AI explicitly triggered', async () => {
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: ['deepseek-v4-flash'] })
    render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    const aiStart = await screen.findByRole('button', { name: '使用 Codex 生成 25 题' })
    expect(aiStart).toBeEnabled()
    expect(screen.queryByRole('button', { name: '开始 25 道本地练习' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^选择 .*同级综合复习/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '本课精练' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: /^6 道题/ }))
    expect(screen.getByRole('button', { name: '开始 6 道本地练习（含前置基础）' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '使用 Codex 生成 6 题' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '本课精练' })).toHaveAttribute('aria-pressed', 'true')
    expect(generateExerciseMock).not.toHaveBeenCalled()
    expect(await db.exerciseSets.count()).toBe(0)
  })

  it('keeps the chosen scope and 25 questions when AI is unavailable', async () => {
    aiStatusMock.mockResolvedValue({ configured: true, reachable: false, models: [] })
    render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    expect(await screen.findByText(/Codex 暂时无法连接/)).toBeVisible()
    expect(screen.getByRole('link', { name: '设置' })).toHaveAttribute('href', '/settings')
    expect(screen.queryByRole('button', { name: /^使用 Codex 生成/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^开始 .*本地练习/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '本课精练' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^25 道题/ })).toHaveAttribute('aria-pressed', 'true')
    expect(await db.exerciseSets.count()).toBe(0)
  })

  it('keeps the selected count after an AI failure and forwards cancellation to the request', async () => {
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: ['deepseek-v4-flash'] })
    generateExerciseMock.mockRejectedValueOnce(new Error('isolated upstream failure'))
    render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: '使用 Codex 生成 25 题' }))
    expect(await screen.findByText(/Codex 未能完成选定的 25 题/)).toBeVisible()
    expect(screen.getByRole('heading', { name: '这次出题未完成' })).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent('范围、题数和短段已保留')
    expect(screen.queryByText('可选 AI 辅助已就绪')).not.toBeInTheDocument()
    expect(await db.exerciseSets.count()).toBe(0)
    expect(await screen.findByRole('button', { name: /25 道题.*正式练习/ })).toHaveAttribute('aria-pressed', 'true')
    generateExerciseMock.mockImplementation((_unit, _source, _context, _model, options) => new Promise((_resolve, reject) => {
      options.onProgress({ completedQuestions: 0, totalQuestions: 25, batchIndex: 1, batchCount: 1, stage: 'reviewing' })
      options.signal.addEventListener('abort', () => reject(new DOMException('取消', 'AbortError')))
    }))
    fireEvent.click(screen.getByRole('button', { name: '重新用 Codex 生成 25 题' }))
    expect(await screen.findByText('正在核对答案与解析')).toBeVisible()
    fireEvent.click(await screen.findByRole('button', { name: '取消生成' }))
    expect(await screen.findByText('已取消生成，未保存不完整题组。')).toBeVisible()
    expect(generateExerciseMock.mock.calls[1][4].signal.aborted).toBe(true)
    expect(await db.exerciseSets.count()).toBe(0)
  })

  it('separates draft, review batches, repair and recheck without treating legacy counts as passed', async () => {
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: ['deepseek-v4-flash'] })
    let emit: (progress: ExerciseGenerationProgress) => void = () => undefined
    generateExerciseMock.mockImplementation((_unit, _source, _context, _model, options) => new Promise((_resolve, reject) => {
      emit = options.onProgress
      options.signal.addEventListener('abort', () => reject(new DOMException('取消', 'AbortError')))
    }))
    render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: '使用 Codex 生成 25 题' }))
    await waitFor(() => expect(generateExerciseMock).toHaveBeenCalledTimes(1))
    const counts = { completedQuestions: 25, totalQuestions: 25, batchIndex: 1, batchCount: 1 }
    for (const [event, message] of [
      [{ ...counts, stage: 'generating' }, '正在出题 · 初稿第 1/1 批 · 随后核对答案与解释'],
      [{ ...counts, stage: 'reviewing' }, '正在核对答案与解析'],
      [{ ...counts, stage: 'reviewing', reviewBatchIndex: 2, reviewBatchCount: 4, reviewedQuestions: 7, reviewTotal: 25 }, '正在核对答案与解析 · 第 2/4 批 · 核对通过 7/25 题'],
      [{ ...counts, stage: 'reviewing', reviewCompletedBatches: 0, reviewBatchCount: 5, reviewedQuestions: 0, reviewTotal: 25 }, '正在核对答案与解析 · 已核对 0/5 批 · 核对通过 0/25 题'],
      [{ ...counts, stage: 'reviewing', reviewCompletedBatches: 2, reviewBatchCount: 5, reviewedQuestions: 9, reviewTotal: 25 }, '正在核对答案与解析 · 已核对 2/5 批 · 核对通过 9/25 题'],
      [{ ...counts, stage: 'repairing', repairQuestions: 3 }, '正在修改 3 道需要澄清的题目 · 修改后会再次核对'],
      [{ ...counts, stage: 'rechecking', reviewBatchIndex: 1, reviewBatchCount: 2, reviewedQuestions: 22, reviewTotal: 25 }, '正在复查修改后的题目 · 第 1/2 批 · 核对通过 22/25 题'],
    ] as const) {
      act(() => emit(event))
      expect(screen.getByRole('status')).toHaveTextContent(message)
      expect(screen.getByRole('status')).not.toHaveTextContent('已完成')
      expect(screen.getByRole('button', { name: '取消生成' })).toBeEnabled()
    }
    fireEvent.click(screen.getByRole('button', { name: '取消生成' }))
    await screen.findByText('已取消生成，未保存不完整题组。')
    expect(await db.exerciseSets.count()).toBe(0)
    expect(screen.getByRole('button', { name: '本课精练' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('retains one immutable audited set after a failed add and retries without regenerating', async () => {
    const { studyUnitById } = await import('@/legacy/studyCatalog')
    const { buildPracticeLearnerContext } = await import('@/lib/adaptivePractice')
    const { generateLocalExercise } = await import('@/lib/localPractice')
    const unit = studyUnitById('grammar-week-3')!
    const context = await buildPracticeLearnerContext(unit, 15, db, { questionCount: 6 })
    const generated: Awaited<ReturnType<typeof generateExerciseMock>> = { ...generateLocalExercise(unit, context), localReplacementCount: 1,
      pedagogyReview: { schemaVersion: 1, rubric: 'b1-pc-imp-v1', model: 'test-reviewer', reviewedAt: '2026-09-05T00:00:00.000Z', items: [] } satisfies NonNullable<ExerciseSet['pedagogyReview']> }
    generated.pedagogyReview!.items = generated.questions.map((question) => ({
      slot: { id: question.id, requiredType: question.type, requiredDifficulty: question.difficulty ?? 1 }, origin: 'generated', repairCount: 0,
      audit: { questionId: question.id, candidateHash: `fixture-${question.id}`, verdict: 'pass',
        perspective: { status: 'explicit', cueSpans: [{ start: 0, end: 1, quote: question.prompt.slice(0, 1) }], counterReading: null },
        alternatives: [{ candidateIndex: 0, status: 'supported', cueIndexes: [0], reason: 'Synthetic preservation fixture' }],
        demand: { assessedBand: question.difficulty ?? 1, scopeFit: 'supported', operations: [{ kind: 'verb-form-production', promptSpan: { start: 0, end: 1, quote: question.prompt.slice(0, 1) }, answerSpan: { start: 0, end: 1, quote: question.answer.slice(0, 1) } }] },
        explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: [] },
    }))
    generateExerciseMock.mockResolvedValue(generated)
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: ['deepseek-v4-flash'] })
    let failSave: (error: Error) => void = () => undefined
    const realAdd = db.exerciseSets.add.bind(db.exerciseSets)
    const add = vi.spyOn(db.exerciseSets, 'add').mockImplementationOnce(() => new Dexie.Promise((_resolve, reject) => { failSave = reject }))
    try {
      render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
      fireEvent.click(await screen.findByRole('button', { name: /^6 道题/ }))
      fireEvent.click(await screen.findByRole('button', { name: '使用 Codex 生成 6 题' }))
      expect(await screen.findByText('题组已准备好，正在保存到本机…')).toBeVisible()
      expect(screen.getByRole('button', { name: '取消生成' })).toBeDisabled()
      expect(screen.queryByText(/已保存 6 道题/)).not.toBeInTheDocument()
      await waitFor(() => expect(add).toHaveBeenCalledOnce())
      act(() => failSave(new Error('isolated disk failure')))
      expect(await screen.findByText('题组未能加入练习，完整题目已保留在本机。可以重试保存，不会重新出题。')).toBeVisible()
      expect(screen.getByRole('button', { name: '本课精练' })).toBeDisabled()
      expect(screen.getByRole('button', { name: /^25 道题/ })).toBeDisabled()
      expect(screen.queryByText('题目 1 / 6')).not.toBeInTheDocument()
      expect(await db.exerciseSets.count()).toBe(0)
      const first = structuredClone(add.mock.calls[0][0]) as ExerciseSet
      // Mutating the transport object must not alter the retained snapshot.
      generated.questions[0].prompt = 'mutated transport object'
      add.mockImplementation(realAdd)
      fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
      await screen.findByText('题目 1 / 6')
      // The set is added with its v1 draft; the session that just mounted rewrites it as v2 in an effect of its own,
      // which can still be in flight when the heading appears.
      const stored = await waitFor(async () => {
        const [row] = await db.exerciseSets.toArray()
        expect(row.draft).toMatchObject({ version: 2, contextKey: first.draft!.contextKey, index: 0 })
        return row
      })
      expect({ ...stored, draft: first.draft, updatedAt: first.updatedAt }).toEqual(first)
      expect(stored.pedagogyReview).toEqual(generated.pedagogyReview)
      expect(await db.exerciseSets.count()).toBe(1)
      expect(add.mock.calls[1][0].id).toBe(first.id)
      expect(generateExerciseMock).toHaveBeenCalledTimes(1)
    } finally { add.mockRestore() }
  })

  it.each([false, true])('protects an existing same-ID record on retry (identical: %s)', async (identical) => {
    const { studyUnitById } = await import('@/legacy/studyCatalog')
    const { buildPracticeLearnerContext } = await import('@/lib/adaptivePractice')
    const { generateLocalExercise } = await import('@/lib/localPractice')
    const unit = studyUnitById('grammar-week-3')!
    generateExerciseMock.mockResolvedValue(generateLocalExercise(unit, await buildPracticeLearnerContext(unit, 15, db, { questionCount: 6 })))
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: [] })
    const realAdd = db.exerciseSets.add.bind(db.exerciseSets)
    const add = vi.spyOn(db.exerciseSets, 'add').mockRejectedValueOnce(new Error('isolated save error'))
    try {
      render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
      fireEvent.click(await screen.findByRole('button', { name: /^6 道题/ }))
      fireEvent.click(await screen.findByRole('button', { name: '使用 Codex 生成 6 题' }))
      await screen.findByRole('button', { name: '重试保存' })
      const first = structuredClone(add.mock.calls[0][0]) as ExerciseSet
      const existing = identical ? first : { ...first, title: 'different saved content' }
      await realAdd(existing)
      fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
      if (identical) await screen.findByText('题目 1 / 6')
      else {
        await screen.findByText(/同一题组编号已有不同内容/)
        expect(screen.queryByText('题目 1 / 6')).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: '放弃未保存题组' }))
        expect(screen.getByRole('button', { name: /^25 道题/ })).toBeEnabled()
      }
      const stored = (await db.exerciseSets.get(existing.id))!
      if (identical) expect({ ...stored, draft: existing.draft, updatedAt: existing.updatedAt }).toEqual(existing)
      else expect(stored).toEqual(existing)
      expect(add).toHaveBeenCalledTimes(1)
      expect(generateExerciseMock).toHaveBeenCalledTimes(1)
      expect(await db.exerciseSets.count()).toBe(1)
    } finally { add.mockRestore() }
  })

  it('does not install an old pending save response into a different course', async () => {
    const { studyUnitById } = await import('@/legacy/studyCatalog')
    const { buildPracticeLearnerContext } = await import('@/lib/adaptivePractice')
    const { generateLocalExercise } = await import('@/lib/localPractice')
    const unit = studyUnitById('grammar-week-3')!
    generateExerciseMock.mockResolvedValue(generateLocalExercise(unit, await buildPracticeLearnerContext(unit, 15, db, { questionCount: 6 })))
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: [] })
    const realAdd = db.exerciseSets.add.bind(db.exerciseSets)
    let finish: () => Promise<unknown> = () => Promise.resolve(undefined)
    const add = vi.spyOn(db.exerciseSets, 'add').mockRejectedValueOnce(new Error('temporary')).mockImplementationOnce((record) => new Dexie.Promise((resolve, reject) => {
      finish = () => realAdd(record).then(resolve, reject)
    }))
    function SwitchCourse() { const navigate = useNavigate(); return <button onClick={() => navigate('/practice/grammar-week-21')}>测试切换课程</button> }
    try {
      render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><SwitchCourse /><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
      fireEvent.click(await screen.findByRole('button', { name: /^6 道题/ }))
      fireEvent.click(await screen.findByRole('button', { name: '使用 Codex 生成 6 题' }))
      fireEvent.click(await screen.findByRole('button', { name: '重试保存' }))
      await screen.findByText('题组已准备好，正在保存到本机…')
      await waitFor(() => expect(add).toHaveBeenCalledTimes(2))
      fireEvent.click(screen.getByRole('button', { name: '测试切换课程' }))
      await screen.findByRole('button', { name: '使用 Codex 生成 25 题' })
      await act(async () => { await finish() })
      expect(screen.queryByText('题目 1 / 6')).not.toBeInTheDocument()
      expect(screen.queryByText(/已保存 6 道题/)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: '使用 Codex 生成 25 题' })).toBeVisible()
      expect((await db.exerciseSets.toArray())[0].unitId).toBe('grammar-week-3')
      expect(generateExerciseMock).toHaveBeenCalledTimes(1)
    } finally { add.mockRestore() }
  })

  it('clears the previous generation notice when putting the group aside', async () => {
    const { studyUnitById } = await import('@/legacy/studyCatalog')
    const { buildPracticeLearnerContext } = await import('@/lib/adaptivePractice')
    const { generateLocalExercise } = await import('@/lib/localPractice')
    const unit = studyUnitById('grammar-week-3')!
    const context = await buildPracticeLearnerContext(unit, 15, db, { questionCount: 6 })
    generateExerciseMock.mockResolvedValue({ ...generateLocalExercise(unit, context), localReplacementCount: 1 })
    aiStatusMock.mockResolvedValue({ configured: true, reachable: true, models: ['deepseek-v4-flash'] })
    render(<MemoryRouter initialEntries={['/practice/grammar-week-3']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /^6 道题/ }))
    fireEvent.click(await screen.findByRole('button', { name: '使用 Codex 生成 6 题' }))
    await screen.findByText('题目 1 / 6')
    expect(screen.getByRole('status')).toHaveTextContent('已保存 6 道题到本机。5 道 AI 题 + 1 道本地替补。')
    fireEvent.click(screen.getByRole('button', { name: '结束本组并重新选题' }))
    fireEvent.click(await screen.findByRole('button', { name: '确认结束并重新选题' }))
    await screen.findByRole('button', { name: '使用 Codex 生成 6 题' })
    expect(screen.queryByText(/已保存 6 道题到本机/)).not.toBeInTheDocument()
    expect(await db.exerciseSets.count()).toBe(1)
  })

  it('starts a requested local exercise without waiting for the optional AI status call', async () => {
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/practice/grammar-week-3',
        state: { autoGenerate: true, questionCount: 6, preferredMode: 'local', returnTo: '/grammar', returnLabel: '语法主页' },
      }]}>
        <Routes>
          <Route path="/practice/:unitId" element={<PracticePage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(async () => {
      expect(await db.exerciseSets.count()).toBe(1)
    })
    expect((await db.exerciseSets.toArray())[0]).toMatchObject({
      unitId: 'grammar-week-3',
      generator: 'local',
    })
    expect(screen.getByRole('link', { name: '← 语法主页' })).toHaveAttribute('href', '/grammar')
  })

  it('generates a standalone same-category group from a focused error instead of the diagnostic bank', async () => {
    await db.settings.add({
      id: 'primary', startDate: '2026-08-31', weeklyMinutes: 600,
      currentLevel: 'A2', targetLevel: 'B2', placementMode: 'diagnostic',
      placementUpdatedAt: '2026-08-31T08:00:00.000Z', placementStartWeek: 11,
      createdAt: '2026-08-31T08:00:00.000Z', updatedAt: '2026-08-31T08:00:00.000Z',
    })
    await db.tasks.add({
      id: 'task-w11-grammar', weekId: 11, category: 'grammar', title: '第 11 周语法',
      required: true, plannedMinutes: 120, actualMinutes: 0, scheduledDate: '2026-08-31',
      status: 'planned', updatedAt: '2026-08-31T08:00:00.000Z',
    })
    await db.errors.add({
      id: 'error-preposition',
      original: 'Elle habite à France.',
      correction: 'Elle habite en France.',
      category: 'preposition',
      componentKey: 'unmapped-place-relation',
      rule: '阴性国家前使用介词 en。',
      newExample: 'Elle voyage en Italie.',
      sourceType: 'exercise',
      sourceDetached: false,
      nextRetestDate: '2099-01-01',
      status: 'pending',
      createdAt: '2026-08-31T08:00:00.000Z',
      updatedAt: '2026-08-31T08:00:00.000Z',
    })

    render(
      <MemoryRouter initialEntries={[{
        pathname: '/practice/grammar-week-11',
        state: {
          autoGenerate: true, questionCount: 6,
          preferredMode: 'local',
          focusErrorIds: ['error-preposition'],
          focusLabel: '介词 · 基于 1 条待巩固错误生成同类新题组',
          includeNotDue: true,
          returnTo: '/grammar',
          returnLabel: '语法主页',
        },
      }]}>
        <Routes>
          <Route path="/practice/:unitId" element={<PracticePage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(async () => expect(await db.exerciseSets.count()).toBe(1))
    const exerciseSet = (await db.exerciseSets.toArray())[0]
    expect(exerciseSet).toMatchObject({
      unitId: 'grammar-week-11',
      generator: 'local',
    })
    expect(exerciseSet.questions).toHaveLength(6)
    expect(exerciseSet.questions[0].conceptKey).toMatch(/介词|preposition/u)
    expect(exerciseSet.questions[0].prompt).not.toBe('Il ___ parle pas allemand.')
    expect(exerciseSet.taskId).toBeUndefined()
    expect(exerciseSet.instructions).toContain('优先选相关结构，题库不足时包含基础题')
    expect(await screen.findByRole('heading', { name: '语法错题定向练习' })).toBeInTheDocument()
    expect(screen.getByText(/介词 · 基于 1 条待巩固错误生成同类新题组/)).toBeInTheDocument()
  })

  it('does not attach a review task to an unrelated grammar set', async () => {
    await db.tasks.add({
      id: 'task-w3-review', weekId: 3, category: 'review', title: '周测与错题复盘',
      required: true, plannedMinutes: 60, actualMinutes: 0, scheduledDate: '2026-07-25',
      status: 'planned', updatedAt: '2026-07-25T00:00:00.000Z',
    })
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/practice/grammar-week-3',
        search: '?task=task-w3-review',
        state: { autoGenerate: true, questionCount: 6, preferredMode: 'local' },
      }]}>
        <Routes>
          <Route path="/practice/:unitId" element={<PracticePage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(async () => {
      expect(await db.exerciseSets.count()).toBe(1)
    })
    expect((await db.exerciseSets.toArray())[0]?.taskId).toBeUndefined()
  })

  it('does not attach a same-category task from another week', async () => {
    await db.tasks.add({
      id: 'task-w4-grammar', weekId: 4, category: 'grammar', title: '第 4 周语法',
      required: true, plannedMinutes: 120, actualMinutes: 0, scheduledDate: '2026-08-01',
      status: 'planned', updatedAt: '2026-08-01T00:00:00.000Z',
    })
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/practice/grammar-week-3',
        search: '?task=task-w4-grammar',
        state: { autoGenerate: true, questionCount: 6, preferredMode: 'local' },
      }]}>
        <Routes>
          <Route path="/practice/:unitId" element={<PracticePage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(async () => {
      expect(await db.exerciseSets.count()).toBe(1)
    })
    expect((await db.exerciseSets.toArray())[0]?.taskId).toBeUndefined()
  })

  it('does not attach an already-completed scheduled task to a new set', async () => {
    await db.tasks.add({
      id: 'task-w3-grammar', weekId: 3, category: 'grammar', title: '第 3 周语法',
      required: true, plannedMinutes: 120, actualMinutes: 20, scheduledDate: '2026-07-25',
      status: 'completed', completedAt: '2026-07-25T01:00:00.000Z', updatedAt: '2026-07-25T01:00:00.000Z',
    })
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/practice/grammar-week-3',
        state: { autoGenerate: true, questionCount: 6, preferredMode: 'local' },
      }]}>
        <Routes>
          <Route path="/practice/:unitId" element={<PracticePage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(async () => {
      expect(await db.exerciseSets.count()).toBe(1)
    })
    expect((await db.exerciseSets.toArray())[0]?.taskId).toBeUndefined()
  })

  it('completes the second setup week without recalibrating the formal W1 placement', async () => {
    await db.settings.add({
      id: 'primary', startDate: '2026-07-25', weeklyMinutes: 600,
      currentLevel: 'B1', targetLevel: 'B2', placementMode: 'diagnostic',
      placementUpdatedAt: '2026-07-25T00:00:00.000Z', placementStartWeek: 21,
      createdAt: '2026-07-25T00:00:00.000Z', updatedAt: '2026-07-25T00:00:00.000Z',
    })
    await db.tasks.add({
      id: 'task-w2-grammar', weekId: 2, category: 'grammar', title: '第 2 周语法',
      required: true, plannedMinutes: 120, actualMinutes: 0, scheduledDate: '2026-08-02',
      status: 'planned', updatedAt: '2026-07-25T00:00:00.000Z',
    })
    render(
      <MemoryRouter initialEntries={['/practice/grammar-week-2?week=2&task=task-w2-grammar&start=1']}>
        <Routes>
          <Route path="/practice/:unitId" element={<PracticePage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(async () => expect(await db.exerciseSets.count()).toBe(1))
    const exerciseSet = (await db.exerciseSets.toArray())[0]
    await screen.findByText(`题目 1 / ${exerciseSet.questions.length}`)
    for (const [index, question] of exerciseSet.questions.entries()) {
      if (question.type === 'multiple-choice') {
        fireEvent.click(screen.getByRole('radio', { name: question.answer }))
      } else if (question.type === 'fill-blank') {
        fireEvent.change(screen.getByLabelText('填写空格中的法语'), { target: { value: question.answer } })
      } else {
        fireEvent.change(screen.getByLabelText('写出完整改写句'), { target: { value: question.answer } })
      }
      const submit = screen.getByRole('button', { name: /提交答案|正在开始计时/ })
      await waitFor(() => expect(submit).toBeEnabled())
      fireEvent.click(submit)
      await screen.findByText('正确', { exact: true })
      fireEvent.click(screen.getByRole('button', { name: index === exerciseSet.questions.length - 1 ? '查看结果' : '下一题' }))
    }

    await screen.findByRole('heading', { name: '本次课程任务已完成' })
    expect(await db.tasks.get('task-w2-grammar')).toMatchObject({ status: 'completed' })
    expect(await db.settings.get('primary')).toMatchObject({
      currentLevel: 'B1',
      placementStartWeek: 21,
      placementUpdatedAt: '2026-07-25T00:00:00.000Z',
    })
  })
})

describe('durable practice continuation', () => {
  const route = '/practice/grammar-week-3'
  const mount = (url = route) => render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
  const fixture = async (count = 25) => {
    const set = {
      id: 'paid-resume', unitId: 'grammar-week-3', title: '已生成的正式题组', instructions: '选择正确答案',
      level: 'A1' as const, generator: 'deepseek' as const, model: 'deepseek-v4-flash', createdAt: new Date().toISOString(),
      questions: Array.from({ length: count }, (_, index) => ({ id: `resume-q${index}`, type: 'multiple-choice' as const, prompt: `Question ${index + 1}`, options: ['suis', 'préparais'], answer: 'suis', acceptableAnswers: [], explanation: '使用指定形式。', skill: 'être', conceptKey: 'present-etre-avoir' })),
    }
    await db.exerciseSets.add(set)
    return set
  }
  it('resumes the paid set, two real outcomes and the unsubmitted answer from DB with no sessionStorage', async () => {
    await fixture()
    let view = mount()
    await screen.findByText('题目 1 / 25')
    for (const answer of ['suis', 'préparais']) {
      fireEvent.click(screen.getByRole('radio', { name: answer }))
      fireEvent.click(await screen.findByRole('button', { name: '提交答案' }))
      fireEvent.click(await screen.findByRole('button', { name: '下一题' }))
    }
    fireEvent.click(screen.getByRole('radio', { name: 'préparais' }))
    await waitFor(async () => expect((await db.exerciseSets.get('paid-resume'))?.draft).toMatchObject({ version: 2, index: 2, answer: 'préparais', responses: { 'resume-q0': { status: 'correct' }, 'resume-q1': { status: 'incorrect' } }, revealed: false }))
    view.unmount()
    await flushPracticeDraftWrites()
    sessionStorage.clear()
    db.close()
    await db.open()
    view = mount(`${route}?start=1`)
    await screen.findByText('题目 3 / 25')
    expect(screen.getByRole('radio', { name: 'préparais' })).toHaveAttribute('aria-checked', 'true')
    expect(await db.exerciseSets.count()).toBe(1)
    expect(await db.exerciseAttempts.count()).toBe(2)
    expect(generateExerciseMock).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: '提交答案' }))
    await screen.findByRole('button', { name: '下一题' })
    view.unmount()
    await flushPracticeDraftWrites()
    sessionStorage.clear()
    mount(`${route}?start=1`)
    await screen.findByText('题目 3 / 25')
    expect(screen.getByRole('button', { name: '下一题' })).toBeVisible()
    expect(await db.exerciseAttempts.count()).toBe(3)
    fireEvent.click(screen.getByRole('button', { name: '结束本组并重新选题' }))
    fireEvent.click(await screen.findByRole('button', { name: '确认结束并重新选题' }))
    await screen.findByRole('button', { name: /25 道题.*正式练习/ })
    expect((await db.exerciseSets.get('paid-resume'))?.practiceState).toBe('dismissed')
    expect(await db.exerciseAttempts.count()).toBe(3)
  })

  it('finishes a resumed set durably and does not resurrect it or an orphaned sessionStorage draft', async () => {
    const set = await fixture(1)
    const view = mount()
    await screen.findByText('题目 1 / 1')
    fireEvent.click(screen.getByRole('radio', { name: 'suis' }))
    fireEvent.click(await screen.findByRole('button', { name: '提交答案' }))
    fireEvent.click(await screen.findByRole('button', { name: '查看结果' }))
    await waitFor(async () => expect((await db.exerciseSets.get(set.id))?.practiceState).toBe('completed'))
    expect((await db.exerciseSets.get(set.id))?.draft).toBeUndefined()
    view.unmount()
    await flushPracticeDraftWrites()
    sessionStorage.clear()
    const next = mount()
    await screen.findByRole('button', { name: /25 道题.*正式练习/ })
    next.unmount()
    await db.exerciseSets.clear()
    sessionStorage.setItem(`parcours.practice.1.${route}`, JSON.stringify({ version: 1, set, index: 0, answer: 'suis', outcomes: [], revealed: false, elapsedSeconds: 3 }))
    mount()
    await screen.findByRole('button', { name: /25 道题.*正式练习/ })
    expect(await db.exerciseSets.count()).toBe(0)
    expect(screen.queryByText('题目 1 / 1')).not.toBeInTheDocument()
  })
})

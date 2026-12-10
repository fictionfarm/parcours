import { useContext } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { SessionPage } from './Session'
import { parentFor } from '../shell/navigation'
import { BANK } from '../learn/bank'
import { RecordsContext } from '../learn/recordsContext'
import { TodayPlanContext, calculateTodayPlan } from '../learn/useTodayPlan'
import { emptyRecords, fixtureBooks } from '../../learn/mainlineFixture'
import { makeSession, type SessionCandidates } from '../../learn/coreSession.mjs'
import { mainlinePosition } from '../../learn/mainline.mjs'
import { candidatesFor } from '../learn/mainline'
import type { LearnRecords } from '../learn/types'
import authored from '../../../server/acfle/fixtures/mainline.json'
import { adaptAcfle, type AcfleItem } from '../../learn/acfle.mjs'
import authoredBooks from '../../../server/books/fixtures/mainline.json'
import { adaptBooks, type BookItem } from '../../learn/books.mjs'
import { registerUnitExerciseSource } from '../../learn/unitExercises.mjs'
import { StepProvider } from '../shell/StepProvider'
import { StepContext } from '../shell/stepContext'

/** The question counter is in the toolbar (useLearningStep), not on the page; this stands in for it. */
function StepText() { const { step } = useContext(StepContext); return step ? <p data-testid="step">{step.title} · {step.progress}</p> : null }

afterEach(cleanup)
it('continues with Enter after a choice button becomes disabled, and keeps the right/wrong symbols', async () => {
  const questions = adaptAcfle(authored as AcfleItem[], { level: 'A1' })
  const remove = registerUnitExerciseSource('authored-keyboard-choice', () => [questions[0]])
  try {
    open()
    const wrong = screen.getByRole('button', { name: 'chaise' })
    fireEvent.click(wrong)
    await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
    expect(document.querySelector('.options3 .is-answer')).toHaveTextContent('✓')
    expect(document.querySelector('.options3 .is-wrong')).toHaveTextContent('✗')
    fireEvent.keyDown(wrong, { key: 'Enter' })
    expect(screen.queryByRole('group', { name: '选项' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '你的答案' })).toHaveFocus()
  } finally { remove() }
})
it('moves focus to the next button once grading disables the focused field', async () => {
  const [question] = adaptAcfle([{ ...(authored[1] as AcfleItem), prompt: 'Il aime {{1}} hiver.', answers: [["l'"]], blanks: 1 }], { level: 'A1' })
  const remove = registerUnitExerciseSource('authored-focus-after-grade', () => [question])
  try {
    open()
    const field = screen.getByRole('textbox', { name: '填空' })
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: "l'" } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toHaveFocus())
    expect(field).toBeDisabled()
  } finally { remove() }
})
it.each(["l'", 'l’'])('joins the blank and feedback for elision %s without changing grading', async (answer) => {
  const [question] = adaptAcfle([{ ...(authored[1] as AcfleItem), prompt: "Il aime {{1}} hiver.", answers: [[answer]], blanks: 1 }], { level: 'A1' })
  const remove = registerUnitExerciseSource('authored-elision', () => [question])
  try {
    const { recordAttempt } = open()
    const field = screen.getByRole('textbox', { name: '填空' })
    expect(field.nextSibling?.textContent).toBe('hiver.')
    fireEvent.change(field, { target: { value: answer } })
    expect(field.nextSibling?.textContent).toBe('hiver.')
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(recordAttempt).toHaveBeenCalledWith(expect.objectContaining({ itemId: question.id, answer, correct: true })))
    expect(document.querySelector('.feedback3 .key')?.textContent).toBe(`Il aime ${answer}hiver.`)
  } finally { remove() }
})
function open(done = 0, fail = false, candidates?: SessionCandidates, prepare?: (records: LearnRecords) => void, flagItem = vi.fn().mockResolvedValue(undefined)) {
  const books = fixtureBooks(), records = emptyRecords(), current = mainlinePosition(books, records).current!
  prepare?.(records)
  const session = makeSession({ current, records, today: '2026-10-29', at: '2026-10-29T10:00:00Z', candidates: candidates ?? candidatesFor(current, records, '2026-10-29') })!
  records.mainline!.push(session)
  const task = session.tasks[1]
  records.attempts.push(...current.exercises.slice(0, done).map((item) => ({ at: session.at, itemId: item.id, activityId: task.activityId, sourceRef: item.sourceRef, sessionId: 'previous', kind: 'first' as const, answer: item.answer, correct: true, ms: 100 })))
  const recordAttempt = fail ? vi.fn().mockRejectedValueOnce(new Error('磁盘暂时不可写')).mockResolvedValue(undefined) : vi.fn().mockResolvedValue(undefined)
  render(<MemoryRouter initialEntries={[`/session?source=today&book=latelier-a1&unit=0&activity=${task.activityId}`]}>
    <RecordsContext.Provider value={{ records, recordMaterialAttempt: vi.fn(), recordAttempt, recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem, saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }}>
      <TodayPlanContext.Provider value={{ ...calculateTodayPlan(records, '2026-10-29', books), books }}><StepProvider><StepText /><SessionPage /></StepProvider></TodayPlanContext.Provider>
    </RecordsContext.Provider>
  </MemoryRouter>)
  return { item: current.exercises[done], recordAttempt, task }
}
it('resumes the selected unit exercise set and saves source and unit attribution separately', async () => {
  const { item, recordAttempt, task } = open(2)
  expect(screen.getByText(item.prompt)).toBeVisible()
  expect(screen.getByTestId('step')).toHaveTextContent('第 1 / 4 题')
  fireEvent.change(screen.getByRole('textbox', { name: '你的答案' }), { target: { value: item.answer } })
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  await waitFor(() => expect(recordAttempt).toHaveBeenCalledWith(expect.objectContaining({ itemId: item.id, correct: true, sourceRef: item.sourceRef, unitRef: task.sourceRef, activityId: task.activityId })))
  await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
})
it('keeps a failed answer retryable and does not advance before persistence succeeds', async () => {
  const { item, recordAttempt } = open(0, true)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: item.answer } })
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  expect(await screen.findByRole('alert')).toHaveTextContent('磁盘暂时不可写')
  expect(screen.getByRole('button', { name: '下一题' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
  await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
  // The same clientId both times: if the queue already saved it, the service answers the stored row.
  expect(recordAttempt.mock.calls[1][0]).toEqual(recordAttempt.mock.calls[0][0])
  expect((recordAttempt.mock.calls[0][0] as { clientId?: string }).clientId).toEqual(expect.any(String))
})
it('keeps a failed 记下这题 apart from the answer: 下一题 stays usable, and pressing it again reuses the same id', async () => {
  const flagItem = vi.fn().mockRejectedValueOnce(new Error('正在导出备份，请稍候。')).mockResolvedValue(undefined)
  const { item } = open(0, false, undefined, undefined, flagItem)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: item.answer } })
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: '这题有问题' }))
  fireEvent.click(screen.getByRole('button', { name: '记下这题' }))
  expect(await screen.findByText('没有记下来：正在导出备份，请稍候。')).toHaveAttribute('role', 'alert')
  expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '记下这题' }))
  await screen.findByText(/已记下/)
  const [[first], [second]] = flagItem.mock.calls as [[{ clientId?: string }], [{ clientId?: string }]]
  expect(first.clientId).toEqual(expect.any(String))
  expect(second.clientId).toBe(first.clientId)
})
it('shows ac-fle instruction/options without answer markers and keeps blank answers out of DOM until submitted', async () => {
  const questions = adaptAcfle(authored as AcfleItem[], { level: 'A1' })
  const remove = registerUnitExerciseSource('authored-acfle', () => [questions[0], questions[2], questions[5]])
  try {
    const { recordAttempt, task } = open()
    expect(screen.getByText('Choisissez la bonne réponse.')).toBeVisible()
    expect(screen.getByRole('group', { name: '选项' }).querySelector('.is-answer')).toBeNull()
    expect(document.querySelector('[data-answer], [data-correct], [data-correct-choice-index]')).toBeNull()
    expect(document.body.innerHTML).not.toMatch(/correctChoiceIndex|"answers"|"accept"/u)
    fireEvent.click(screen.getByRole('button', { name: 'pomme' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
    expect(recordAttempt).toHaveBeenCalledWith(expect.objectContaining({ sourceRef: questions[0].sourceRef, unitRef: task.sourceRef }))
    fireEvent.click(screen.getByRole('button', { name: '下一题' }))
    expect(screen.getByText('Complétez les phrases au féminin.')).toBeVisible()
    expect(document.body.innerHTML).not.toContain('petite')
    expect(document.body.innerHTML).not.toContain('Ils sont prêts')
    fireEvent.change(screen.getByRole('textbox', { name: '填空' }), { target: { value: 'petite' } })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '下一题' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ILS SONT PRÊTS!' } })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    await waitFor(() => expect(recordAttempt).toHaveBeenLastCalledWith(expect.objectContaining({ correct: true, itemId: questions[5].id })))
  } finally { remove() }
})

it.each(['cloze', 'sentence'] as const)('renders book context and examples but no key before submission: %s', async (type) => {
  const prompt = type === 'cloze' ? authoredBooks[0].prompt : 'Que prépare Mina ?'
  const [question] = adaptBooks([{ ...authoredBooks[0], type, answers: ['cadeau'], prompt,
    context: [authoredBooks[0].context[0], `1. ${prompt}`, '2. Son ami arrive ___.'] } as BookItem], { level: 'A1' })
  const remove = registerUnitExerciseSource('authored-books', () => [question])
  try {
    // U0 has six existing conjugation items; books follow them.
    const { recordAttempt } = open(6)
    expect(screen.getByText("Mina aime offrir des objets qu'elle fabrique.")).toBeVisible()
    expect(screen.getByText('Exemple inventé : Elle écrit une lettre.')).toBeVisible()
    const context = screen.getByLabelText('整道练习的上下文和范例')
    expect(context).toHaveTextContent('→ 本题')
    expect(context).not.toHaveTextContent(type === 'cloze' ? 'Mina prépare' : 'Que prépare Mina')
    expect(context).toHaveTextContent('2. Son ami arrive ….')
    expect(document.body.innerHTML).not.toContain('cadeau')
    if (type === 'sentence') expect(screen.getByText('写出完整句子')).toBeVisible()
    const field = screen.getByRole('textbox', { name: type === 'cloze' ? '填空' : '你的答案' })
    fireEvent.change(field, { target: { value: 'CADEAU!' } }); fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(recordAttempt).toHaveBeenCalledWith(expect.objectContaining({ itemId: question.id, correct: true, sourceRef: question.sourceRef })))
    expect(document.querySelector('.feedback3 .key')).toHaveTextContent('cadeau')
  } finally { remove() }
})

it('announces frozen review rotation and retains the original owner on both first answer and retry', async () => {
  const [question] = adaptAcfle([{ ...(authored[1] as AcfleItem), prompt: 'Nora {{1}} ici.', answers: [['habite']], blanks: 1 }], { level: 'A1' })
  const remove = registerUnitExerciseSource('rotation-ui-fixture', () => [question])
  try {
    const candidates: SessionCandidates = { reviewIds: [question.id], itemIds: [], rotations: {
      [question.id]: { forItemId: 'fixture-original', fromType: 'choice', toType: 'cloze', topic: 'present' },
    } }
    const { recordAttempt } = open(0, false, candidates)
    // One line over the question: the kind as a tag, then the level and the change of type.
    expect(document.querySelector('.v8-kicker')).toHaveTextContent(/^到期复习.*A1 · 换了题型（上次是选择题）$/)
    const field = screen.getByRole('textbox', { name: '填空' })
    fireEvent.change(field, { target: { value: 'wrong' } }); fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(recordAttempt).toHaveBeenCalledWith(expect.objectContaining({ itemId: question.id, kind: 'first', correct: false, rotation: { forItemId: 'fixture-original' } })))
    await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '下一题' }))
    fireEvent.change(screen.getByRole('textbox', { name: '填空' }), { target: { value: 'habite' } })
    fireEvent.keyDown(screen.getByRole('textbox', { name: '填空' }), { key: 'Enter' })
    await waitFor(() => expect(recordAttempt).toHaveBeenLastCalledWith(expect.objectContaining({ itemId: question.id, kind: 'retry', correct: true, rotation: { forItemId: 'fixture-original' } })))
    cleanup()
    open(0, false, { reviewIds: [question.id], itemIds: [] })
    expect(document.querySelector('.v8-kicker')).toHaveTextContent(/^(到期复习|再做一次).*A1$/)
    expect(screen.queryByText(/换了题型/u)).not.toBeInTheDocument()
  } finally { remove() }
})

it.each([false, true])('keeps the large sentence correct after grading (correct=%s) and pins reporting in the footer', async (correct) => {
  const [question] = adaptAcfle([{ ...(authored[0] as AcfleItem), prompt: 'Nora ___ une lampe.', choices: ['allume', 'allumes'], answers: [['allume']], correctChoiceIndex: 0 }], { level: 'A1' })
  const remove = registerUnitExerciseSource('phase11d-choice', () => [question])
  try {
    open()
    fireEvent.click(screen.getByRole('button', { name: correct ? 'allume' : 'allumes' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
    expect(document.querySelector('.prompt3')).toHaveTextContent('Nora allume une lampe.')
    expect(document.querySelector('.prompt3 .is-answer')).toHaveTextContent('allume')
    expect(document.querySelector('.session5-chosen del')?.textContent).toBe(correct ? undefined : 'allumes')
    expect(screen.getByRole('button', { name: '这题有问题' }).closest('footer')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '这题有问题' }))
    expect(screen.getByRole('textbox', { name: '哪里有问题' })).toBeVisible()
  } finally { remove() }
})

it('also replaces a wrong typed blank with the correct form and keeps the crossed-out submitted form', async () => {
  const [question] = adaptAcfle([{ ...(authored[1] as AcfleItem), prompt: 'Lina {{1}} ici.', answers: [['habite']], blanks: 1 }], { level: 'A1' })
  const remove = registerUnitExerciseSource('phase11d-cloze', () => [question])
  try {
    open()
    const field = screen.getByRole('textbox', { name: '填空' })
    fireEvent.change(field, { target: { value: 'habites' } }); fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
    expect(screen.getByRole('textbox', { name: '正确答案' })).toHaveValue('habite')
    expect(document.querySelector('.feedback3 .mine')).toHaveTextContent('habites')
  } finally { remove() }
})

function openAt(url: string) {
  const books = fixtureBooks(), records = emptyRecords()
  // One invented earlier miss, so 重做答错的题 has a question to show.
  records.attempts.push({ at: '2026-10-28T10:00:00Z', itemId: BANK[0].id, sessionId: 'previous', kind: 'first', answer: 'x', correct: false, ms: 100 })
  render(<MemoryRouter initialEntries={[url]}>
    <RecordsContext.Provider value={{ records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn().mockResolvedValue(undefined), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }}>
      <TodayPlanContext.Provider value={{ ...calculateTodayPlan(records, '2026-10-29', books), books }}><StepProvider><SessionPage /></StepProvider></TodayPlanContext.Provider>
    </RecordsContext.Provider>
  </MemoryRouter>)
}
it.each([
  ['a grammar point from 工具', () => `/session?${new URLSearchParams({ source: 'point', point: BANK[0].point })}`, '/practice'],
  ['the missed questions from 工具', () => '/session?source=mistakes&from=practice', '/practice'],
  ['the core round from 今天', () => '/session?source=today', '/'],
  ['the missed questions from 我的', () => '/session?source=mistakes&from=me', `/me/archive?tab=${encodeURIComponent('错题')}`],
])('the toolbar’s way back after %s leads where it started', (_name, url, exit) => {
  // The page has no « 结束本组 » of its own any more: the shell's back control is the one way out.
  const [path, search = ''] = url().split('?')
  expect(parentFor(path, `?${search}`)?.to).toBe(exit)
})

it('redoing the missed questions from 我的 ends with a way back to 我的, not 今天', async () => {
  openAt('/session?source=mistakes&from=me')
  const field = await screen.findByRole('group', { name: '选项' })
  fireEvent.click(within(field).getByRole('button', { name: BANK[0].answer }))
  fireEvent.click(await screen.findByRole('button', { name: '看小结' }))
  expect(await screen.findByRole('link', { name: '回到我的' })).toHaveAttribute('href', `/me/archive?tab=${encodeURIComponent('错题')}`)
  expect(screen.queryByRole('link', { name: '回到今天' })).toBeNull()
  // The mistakes came out all right: leaving is the default button and another set the second choice.
  expect(screen.getByRole('link', { name: '回到我的' })).toHaveClass('primary')
  expect(screen.getByRole('button', { name: '再练一组' })).not.toHaveClass('primary')
})

it('a free set ends with 再练一组 as the default button and the way back as the second choice', async () => {
  openAt(`/session?${new URLSearchParams({ source: 'point', point: BANK[0].point })}`)
  for (;;) {
    const options = await screen.findByRole('group', { name: '选项' }).catch(() => undefined)
    if (options) fireEvent.click(within(options).getAllByRole('button')[0])
    else { fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } }); fireEvent.click(screen.getByRole('button', { name: '检查' })) }
    const done = await screen.findByRole('button', { name: /^(下一题|看小结)$/u })
    fireEvent.click(done)
    if (done.textContent === '看小结') break
  }
  expect(await screen.findByRole('button', { name: '再练一组' })).toHaveClass('primary')
  expect(screen.getByRole('link', { name: '回到练习' })).not.toHaveClass('primary')
})

// 查两次进复习: an authored word, queued for the session's day, comes up in 语言聚焦 with the due items.
const queued = (sentence: boolean) => (records: LearnRecords) => {
  records.wordReviews = [{ at: '2026-10-28T09:00:00Z', wordId: '11111111-2222-4333-8444-555555555555', availableOn: '2026-10-29', itemId: 'w-11111111-2222-4333-8444-555555555555',
    lemma: 'la fenêtre', meaningZh: '窗户', partOfSpeech: '名词', lookups: 2, ...(sentence ? { sentence: { before: 'Elle ouvre la ', form: 'Fenêtre', after: ' du salon.' } } : {}) }]
}
it('a word looked up twice comes up in 语言聚焦 as a blank in its own sentence, graded against the original', async () => {
  const { recordAttempt, task } = open(0, false, undefined, queued(true))
  expect(task.reviewIds).toContain('w-11111111-2222-4333-8444-555555555555')
  expect(screen.getByText('到期复习')).toBeVisible()
  expect(screen.getByText('查过的词')).toBeVisible()
  expect(screen.getByText('（窗户 · 名词）')).toBeVisible()
  const field = screen.getByRole('textbox', { name: '填空' })
  fireEvent.change(field, { target: { value: 'fenêtre' } }); fireEvent.keyDown(field, { key: 'Enter' })
  await waitFor(() => expect(recordAttempt).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'w-11111111-2222-4333-8444-555555555555', answer: 'fenêtre', correct: true, activityId: task.activityId })))
})
it('without a sentence the word is asked from its meaning, and a missing accent is a near miss', async () => {
  const { recordAttempt } = open(0, false, undefined, queued(false))
  expect(screen.getByText('看释义，写出这个词')).toBeVisible()
  fireEvent.change(screen.getByRole('textbox', { name: '你的答案' }), { target: { value: 'fenetre' } })
  fireEvent.keyDown(screen.getByRole('textbox', { name: '你的答案' }), { key: 'Enter' })
  expect(await screen.findByText('字母对了，重音符号或撇号不对')).toBeVisible()
  await waitFor(() => expect(recordAttempt).toHaveBeenCalledWith(expect.objectContaining({ answer: 'fenetre', correct: false })))
})

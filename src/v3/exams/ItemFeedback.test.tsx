import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ItemFeedback } from './ItemFeedback'
import type { ExamResultItem } from './types'

afterEach(cleanup)

// Invented item: a true/false question whose stored values are « true » / « false ».
const item = (over: Partial<ExamResultItem> = {}): ExamResultItem => ({
  itemId: 'invented-1', number: '1', exercise: '1', type: 'boolean', points: 1, auto: true, options: ['true', 'false'],
  response: 'true', answer: 'false', reference: 'false', correct: false, awarded: 0, ...over,
})

it('reads a true/false answer back as the option the learner chose, not the stored value', () => {
  const { container } = render(<ItemFeedback item={item()} />)
  expect(screen.getByText('你的作答：是 / Vrai')).toBeVisible()
  expect(screen.getByText('官方答案：否 / Faux')).toBeVisible()
  expect(container).not.toHaveTextContent(/\btrue\b|\bfalse\b/u)
})

it('keeps the reason after a justified judgement', () => {
  render(<ItemFeedback item={item({ type: 'judgement', requiresJustification: true, response: 'false\nIl part demain.', reference: 'Faux : il part demain.' })} />)
  expect(screen.getByText('你的作答：否 / Faux；理由：Il part demain.')).toBeVisible()
  expect(screen.getByText('官方答案：Faux : il part demain.')).toBeVisible()
})

it('leaves other answers as written', () => {
  render(<ItemFeedback item={item({ type: 'choice', options: ['A', 'B'], response: 'B', reference: 'A' })} />)
  expect(screen.getByText('你的作答：B')).toBeVisible()
})

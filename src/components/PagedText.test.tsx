import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PagedText } from '@/legacy/ArchiveText'
import { splitTextPages } from '@/legacy/textPaging'

afterEach(cleanup)

describe('long feedback pagination', () => {
  it('preserves short lines without putting a whole poem or contents list on one screen', () => {
    const text = 'Bonjour.\n\nUne autre ligne.\n'.repeat(40)
    const pages = splitTextPages(text, 580, 40)
    expect(pages.join('')).toBe(text)
    expect(pages.every((page) => (page.match(/\n/g) ?? []).length <= 14)).toBe(true)
    expect(pages.length).toBeGreaterThan(splitTextPages(text, 580).length)
  })

  it('preserves complete bilingual text and unicode while keeping pages bounded', () => {
    const text = 'Il pleuvait.  我当时在等车。\n« Pourtant… » 🇫🇷 '.repeat(100)
    const pages = splitTextPages(text, 180)
    expect(pages.length).toBeGreaterThan(10)
    expect(pages.join('')).toBe(text)
    for (const page of pages) expect(Array.from(page).length).toBeLessThanOrEqual(180)
    expect(splitTextPages('é'.repeat(500), 100)).toHaveLength(5)
  })

  it('shows all explanation pages and resets to the beginning when the question changes', () => {
    const { rerender } = render(<PagedText label="解释" text="Une phrase. Deux phrases." budget={14} />)
    expect(screen.getByText('Une phrase.')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '解释下一段' }))
    expect(screen.getByText('Deux phrases.')).toBeVisible()
    rerender(<PagedText label="解释" text="Une autre explication." budget={14} />)
    expect(screen.getByRole('button', { name: '解释上一段' })).toBeDisabled()
  })
})

it('supports an initial page and a controlled page, clamping after text or budget changes', () => {
  const text = 'Une phrase. Deux phrases. Trois phrases.'
  const changed: number[] = []
  const { rerender } = render(<PagedText label="原文" text={text} budget={14} initialPage={2} onPageChange={(page) => changed.push(page)} />)
  expect(screen.getByText('Trois phrases.')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '原文上一段' }))
  expect(changed).toEqual([1])
  expect(screen.getByText('Deux phrases.')).toBeVisible()
  rerender(<PagedText label="原文" text={text} budget={14} page={0} onPageChange={(page) => changed.push(page)} />)
  fireEvent.click(screen.getByRole('button', { name: '原文下一段' }))
  expect(changed).toEqual([1, 1])
  expect(screen.getByText('Une phrase.')).toBeVisible()
  rerender(<PagedText label="原文" text={text} budget={14} page={99} />)
  expect(screen.getByText('Trois phrases.')).toBeVisible()
  rerender(<PagedText label="原文" text="Une courte phrase." budget={100} page={99} />)
  expect(screen.getByText('Une courte phrase.')).toBeVisible()
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
})

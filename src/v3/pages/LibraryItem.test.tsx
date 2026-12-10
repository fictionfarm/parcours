import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { catalogApi, type CatalogDetail, type CatalogItem } from '../learn/catalog'
import { LibraryItemPane } from './LibraryItem'

// Every item here is made up for the test.
const flags = { canDelete: false, canProcess: false, canFillAuthors: true, editable: true, cover: true }
const issue: CatalogItem = { ...flags, id: 'cahiers-inv9', segment: 'magazine', source: 'bundled', title: 'Revue inventée · Mars 2026', author: 'Rédactrice Inventée',
  info: ['N° 9', '80 页', '3 篇', '作者 2/3'], sort: '1', status: 'reading', progress: { read: 1, total: 3, unit: 'articles' } }
const magazine: CatalogDetail = { item: issue, contents: { kind: 'magazine', sections: [
  { name: 'Cinéma', articles: [{ id: 'a1', title: 'Un plan inventé', author: 'Nom Inventé', pages: [4, 6], readMinutes: 5, level: 'B2' },
    { id: 'a2', title: 'Une salle inventée', author: '', pages: [7, 7], readMinutes: 2, level: 'B1' }] },
  { name: 'Autres', articles: [{ id: 'a3', title: 'Un entretien inventé', author: 'Autre Nom', pages: [8, 12], readMinutes: 9, level: 'B2' }] },
] } }
const imported: CatalogItem = { ...flags, id: 'book-1111111111111111', segment: 'literature', source: 'imported', title: 'Le Départ', author: '', info: ['EPUB'], sort: 'a',
  status: 'unprocessed', canDelete: true, canProcess: true, canFillAuthors: false, cover: false,
  upload: { id: 'book-1111111111111111', kind: 'literature', title: 'Le Départ', author: '', format: 'epub', importedAt: '2026-11-26T08:00:00.000Z', textSource: 'text', paragraphCount: 9, processing: { status: 'unprocessed' } } }

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const open = (id: string) => render(<MemoryRouter><LibraryItemPane id={id} /></MemoryRouter>)

describe('书库 › one item, beside the list', () => {
  it('shows the cover, title, author and info, and the contents by section as plain text', async () => {
    vi.spyOn(catalogApi, 'get').mockResolvedValue(magazine)
    open(issue.id)
    expect(await screen.findByRole('heading', { level: 2, name: issue.title })).toBeVisible()
    expect(screen.getByText('Rédactrice Inventée')).toBeVisible()
    expect(screen.getByText('N° 9 · 80 页 · 3 篇 · 作者 2/3 · 读了 1 篇')).toBeVisible()
    expect(document.querySelector('.lib-cover img')).toHaveAttribute('src', '/api/library/catalog/cahiers-inv9/cover')
    // The drawn cover repeats the title on screen; it is hidden from screen readers, so the title is read once (12-05 复验).
    expect(document.querySelector('.lib-cover .rd-cover')).toHaveAttribute('aria-hidden', 'true')
    expect(document.querySelector('.lib-cover img')).toHaveAttribute('alt', '')
    expect(screen.getAllByText(issue.title, { ignore: '[aria-hidden="true"] *, script, style' })).toHaveLength(1)
    const cinema = screen.getByRole('region', { name: 'Cinéma' })
    const rows = within(cinema).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Un plan inventé')
    expect(rows[0]).toHaveTextContent('Nom Inventé · p. 4–6 · 5 分钟 · B2')
    expect(rows[1]).toHaveTextContent('署名不详 · p. 7 · 2 分钟 · B1')
    // Contents rows open nothing: no link, no button, not focusable.
    for (const row of screen.getAllByRole('listitem')) {
      expect(within(row).queryByRole('link')).toBeNull()
      expect(within(row).queryByRole('button')).toBeNull()
      expect(row).not.toHaveAttribute('tabindex')
    }
    // Nothing here leads anywhere: no link, no menu (the row's ••• holds the actions, once).
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText(/阅读|继续读/u)).not.toBeInTheDocument()
  })
  it('says a book has no chapters, and shows the reason when not organised yet', async () => {
    const get = vi.spyOn(catalogApi, 'get').mockResolvedValue({ item: { ...imported, status: 'new', upload: { ...imported.upload!, processing: { status: 'processed' } } }, contents: { kind: 'literature', chapters: [], paragraphCount: 42 } })
    const view = open(imported.id)
    expect(await screen.findByText('这本书没有分章 · 共 42 段。')).toBeVisible()
    expect(screen.getByText('作者不详')).toBeVisible()
    view.unmount()
    get.mockResolvedValue({ item: imported, contents: { kind: 'none', reason: '还没有整理，整理后才有目录。' } })
    open(imported.id)
    expect(await screen.findByText('还没有整理，整理后才有目录。')).toBeVisible()
  })
  it('lists chapters and units with where they start', async () => {
    const get = vi.spyOn(catalogApi, 'get').mockResolvedValue({ item: imported, contents: { kind: 'literature', chapters: [{ title: 'Chapitre un', from: 1 }, { title: 'Chapitre deux', from: 30 }], paragraphCount: 60 } })
    const view = open(imported.id)
    const chapters = await screen.findByRole('list', { name: '章节' })
    expect(within(chapters).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Chapitre un第 1 段起', 'Chapitre deux第 30 段起'])
    view.unmount()
    get.mockResolvedValue({ item: { ...imported, segment: 'textbook' }, contents: { kind: 'textbook', units: [{ title: 'Unité 1 · Bonjour', pages: [10, 21] }, { title: 'Piste 1 · Une voix' }] } })
    open(imported.id)
    const units = await screen.findByRole('list', { name: '单元' })
    expect(within(units).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Unité 1 · Bonjourp. 10–21', 'Piste 1 · Une voix'])
  })
  it('explains an item that cannot be found', async () => {
    const { ApiError } = await import('../api')
    vi.spyOn(catalogApi, 'get').mockRejectedValue(new ApiError('没有找到这一项。', 404))
    open('book-0000000000000000')
    expect(await screen.findByRole('alert')).toHaveTextContent('没有找到这一项。')
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchPublicArticle } from './library.mjs'

function htmlResponse(text) {
  return {
    ok: true,
    status: 200,
    url: 'https://pressbooks.library.vcu.edu/atelierreel/part/unite-2/',
    headers: { get: () => 'text/html; charset=UTF-8' },
    text: async () => `<html><head><title>Test</title></head><body><article><h1>Test</h1><p>${text}</p></article></body></html>`,
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('public French article boundary', () => {
  it('rejects an English landing page instead of labeling it as French study text', async () => {
    const english = 'This textbook is designed for language learning. Students review communication skills, everyday situations, cultural competencies, personal interests, professional goals, and classroom activities with their teachers.'.repeat(2)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(htmlResponse(english)))
    await expect(
      fetchPublicArticle('https://pressbooks.library.vcu.edu/atelierreel/'),
    ).rejects.toThrow('不是以法语为主')
  })

  it('accepts a predominantly French unit page', async () => {
    const french = "Dans cette unité, il s’agit des interactions entre vous et moi. Nous allons apprendre à faire connaissance, à poser des questions et à mieux comprendre les autres dans la vie quotidienne. Les activités sont en français et les étudiants peuvent aussi comparer leurs expériences.".repeat(2)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(htmlResponse(french)))
    await expect(
      fetchPublicArticle('https://pressbooks.library.vcu.edu/atelierreel/part/unite-2/'),
    ).resolves.toMatchObject({ text: expect.stringContaining('Dans cette unité') })
  })
})

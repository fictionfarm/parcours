import { afterEach, expect, it, vi } from 'vitest'
import { installDemoApi } from '../../../scripts/demo/mockApi'

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  vi.unstubAllGlobals()
})

it('keeps menu translation, collection support and word mutations inside the demo API', async () => {
  const external = vi.fn(() =>
    Promise.reject(new Error('unexpected network request')),
  )
  vi.stubGlobal('fetch', external)
  dispose = installDemoApi()
  const request = (path: string, body?: unknown, method = 'POST') =>
    fetch(path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const translated = await request('/api/translate/selection', {
    selection: 'sourire',
  })
  const definition = (await translated.json()) as {
    kind: string
    lemma: string
    meaningZh: string
  }
  expect(definition).toMatchObject({ kind: 'lexical', lemma: 'sourire' })
  const saved = await request('/api/learn/words', {
    lemma: definition.lemma,
    meaningZh: definition.meaningZh,
  })
  expect(saved.ok).toBe(true)
  const word = (await saved.json()) as { id: string; lemma: string }
  expect(await (await fetch('/api/learn/words')).json()).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: word.id })]),
  )
  expect(
    (await request(`/api/learn/words/${word.id}`, undefined, 'DELETE')).ok,
  ).toBe(true)
  expect(await (await fetch('/api/learn/words')).json()).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ id: word.id })]),
  )
  const sentence = await request('/api/translate/selection', {
    selection: 'Le poète arrive.',
    mode: 'sentence',
  })
  const sentenceResult = (await sentence.json()) as {
    kind: string
    translationZh: string
  }
  expect(sentenceResult.kind).toBe('sentence')
  expect(typeof sentenceResult.translationZh).toBe('string')
  const explanation = await request('/api/reading/explain', {
    text: 'Le poète arrive.',
  })
  expect(await explanation.json()).toMatchObject({
    provider: 'deepseek',
    notes: [],
  })
  expect(external).not.toHaveBeenCalled()
})

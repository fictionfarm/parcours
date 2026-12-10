// @vitest-environment node
import { expect, it } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { extractPage } from '../../scripts/content/textbooks/layout.mjs'
import { renderedCharacter } from '../../scripts/content/textbooks/visibility.mjs'
import { comparisonWords, similarity, pairScans } from '../../scripts/content/textbooks/alignment.mjs'

it.each([-1, 1])('preserves rotated white letters on a colored strip (direction %s)', (direction) => {
  const canvas = createCanvas(300, 300), ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 300, 300)
  ctx.fillStyle = '#734f91'; ctx.fillRect(25, 30, 30, 250)
  const text = 'ÉPREUVE COLLECTIVE'
  const html = `<style>.t{font-size:20px;color:white;transform:matrix(0,${direction},${-direction},0,0,0)}</style><div class="t">${text}</div>`
  const page = extractPage(html, { rendered: { scale: 1, pixels: ctx.getImageData(0, 0, 300, 300), lines: [{ id: 'line-1', bbox: { x: 30, y: 40, width: 20, height: text.length * 10 } }] } })
  expect(page.text).toBe(text)
  expect(page.layoutReview.invisible).toEqual([])
})

it('transforms glyph outlines and ink bounds with the same rotated, nonuniform matrix', () => {
  const piece = { offset: 10, size: 20, width: 10, ink: { left: 0, right: 0.5, top: 0.7, bottom: 0 }, path: [['M', 0, 0], ['L', 50000, 0], ['L', 0, 70000]], metrics: { ascender: 0.8, descender: -0.2 } }
  const result = renderedCharacter(piece, { x: 50, y: 100, width: 40, height: 120 }, [0, -3, 2, 0, 7, 9], 1, 40)
  expect(result.bbox).toEqual({ x: 54, y: 160, width: 28, height: 30 })
  expect(result.outline).toEqual([['M', 82, -190], ['L', 82, -160], ['L', 54, -190]])
})

it('retains an invisible underscore only when its field differs from the page background', () => {
  const c = createCanvas(200, 100), ctx = c.getContext('2d')
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 200, 100)
  ctx.fillStyle = '#bce5db'; ctx.fillRect(110, 15, 60, 40)
  const page = extractPage('<style>.t{font-size:20px;color:white}.field{color:#bce5db}</style><div class="t">_i</div><div class="t field">_i</div>', { rendered: { scale: 1, pixels: ctx.getImageData(0, 0, 200, 100), lines: [{ id: 'line-1', bbox: { x: 20, y: 20, width: 20, height: 20 } }, { id: 'line-2', bbox: { x: 120, y: 20, width: 20, height: 20 } }] } })
  expect(page.text).toBe('_')
  expect(page.layoutReview.invisible.map((i) => [i.line, i.character])).toEqual([['line-1', '_'], ['line-1', 'i'], ['line-2', 'i']])
})

it.each([
  ['0 3 10 17 21 31 60 70 71 79 80 81 90 91 99 100', 'zéro trois dix dix-sept vingt et un trente-et-un soixante soixante-dix soixante et onze soixante-dix-neuf quatre-vingts quatre-vingt-un quatre-vingt-dix quatre-vingt-onze quatre-vingt-dix-neuf cent'],
  ['Il est 10 h et le train part à 21h.', 'Il est dix heures et le train part à vingt et un heures.'],
])('normalizes French numbers and time notation for similarity', (digits, spelled) => {
  expect(similarity(digits, spelled)).toBe(1)
})
it('does not join number phrases across punctuation or rewrite source text', () => {
  expect(comparisonWords('quatre, vingt. 101')).toEqual(['4', '20', '101'])
})

const body = 'Nous allons visiter un grand jardin dans notre ville avec nos amis demain matin et prendre des photos pour notre famille.'
it('rejects a clearly better alternative for a substantial passage', () => {
  const result = pairScans([{ piste: 1, text: body }], [{ piste: 1, text: 'Autre dialogue sans lien avec le jardin et les photos de cette famille qui habite ici depuis longtemps.' }, { piste: 2, text: body }])
  expect(result.matches).toEqual([])
  expect(result.issues[0]).toMatchObject({ type: 'best-candidate-not-assumed', oldPiste: 1, assumedPiste: 1 })
  expect(result.issues[0].margin).toBeGreaterThanOrEqual(0.3)
})
it('keeps numbering for repeated prompts or a merely slightly better candidate', () => {
  for (const first of [body, body.replace('famille', 'voisine')]) {
    const result = pairScans([{ piste: 2, text: body }], [{ piste: 1, text: body }, { piste: 2, text: first }])
    expect(result.matches[0]).toMatchObject({ newPiste: 2, confirmed: true })
    expect(result.issues).toEqual([])
  }
})
it('keeps an inferred edition offset for a short exercise with uninformative ASR', () => {
  const result = pairScans([{ piste: 1, text: body }, { piste: 2, text: '[y] [u]' }], [{ piste: 4, text: body }, { piste: 5, text: 'Titre.' }], { differentEdition: true })
  expect(result.dominantOffset).toBe(3)
  expect(result.matches[1]).toMatchObject({ oldPiste: 2, newPiste: 5, confirmed: false })
})
it('keeps title-only, missing and truncated ASR paired by number without verification', () => {
  const source = [{ piste: 1, text: body }]
  const title = pairScans(source, [{ piste: 1, text: 'Podcast, page 53.' }])
  expect(title.issues).toEqual([])
  expect(title.matches[0]).toMatchObject({ newPiste: 1, confirmed: false })
  expect(pairScans(source, [{ piste: 1, text: '' }]).matches[0]).toMatchObject({ confirmed: false })
  expect(pairScans(source, [{ piste: 1, text: 'Podcast, page 53.', truncated: true }]).matches[0]).toMatchObject({ confirmed: false })
})

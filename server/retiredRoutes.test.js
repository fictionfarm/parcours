// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { retiredRoute } from './retiredRoutes.mjs'
import { isInside, staticCandidate } from './staticPath.mjs'

describe('retired routes', () => {
  it('answers for every Drive route and the old Codex-only AI routes, and for nothing else', () => {
    for (const [method, path] of [['GET', '/api/drive/status'], ['POST', '/api/drive/client'], ['POST', '/api/drive/sign-in'], ['GET', '/api/drive/callback'], ['POST', '/api/drive/sync'], ['POST', '/api/drive/disconnect'],
      ['POST', '/api/ai/exercise'], ['POST', '/api/ai/exercise-pedagogy'], ['POST', '/api/ai/exercise-answer'], ['POST', '/api/ai/writing'], ['POST', '/api/ai/dictation'], ['POST', '/api/ai/vocabulary'], ['POST', '/api/ai/reading']]) {
      expect(retiredRoute(method, path), `${method} ${path}`).toMatch(/停用/u)
    }
    for (const [method, path] of [['POST', '/api/ai/chat'], ['GET', '/api/ai/models'], ['GET', '/api/ai/reading/status'], ['POST', '/api/ai/claude/key'], ['POST', '/api/ai/codex/reading'],
      ['POST', '/api/reading/explain'], ['POST', '/api/writing/correct'], ['POST', '/api/translate/selection'], ['GET', '/api/ai/exercise']]) {
      expect(retiredRoute(method, path), `${method} ${path}`).toBeUndefined()
    }
  })
})

describe('static file path', () => {
  const dist = '/srv/app/dist'
  it('keeps to dist: a sibling folder that starts with the same letters is outside', () => {
    expect(isInside(dist, '/srv/app/dist')).toBe(true)
    expect(isInside(dist, '/srv/app/dist/assets/a.js')).toBe(true)
    expect(isInside(dist, '/srv/app/dist-old/secret.txt')).toBe(false)
    expect(isInside(dist, '/srv/app/distillery')).toBe(false)
    expect(isInside(dist, '/srv/app/other')).toBe(false)
    expect(staticCandidate(dist, '/')).toEqual({ file: '/srv/app/dist/index.html', inside: true })
    expect(staticCandidate(dist, '/assets/a.js')).toEqual({ file: '/srv/app/dist/assets/a.js', inside: true })
    // climbing out is neutralised by the path itself; whatever is left stays under dist
    for (const path of ['/%2e%2e/dist-old/x', '/../dist-old/x', '/a/../../dist-old/x', '/..%2f..%2fetc/passwd']) expect(staticCandidate(dist, path)?.inside, path).toBe(true)
  })

  it('returns nothing for a path that cannot be decoded, so the server can answer 400', () => {
    expect(staticCandidate(dist, '/%E0%A4%A')).toBeUndefined()
    expect(staticCandidate(dist, '/%')).toBeUndefined()
    for (const path of ['/%00', '/index.html%00.js', '/a%0Ab', '/x%1F', '/x%7F']) expect(staticCandidate(dist, path), path).toBeUndefined()
  })
})

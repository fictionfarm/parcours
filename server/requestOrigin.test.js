import { createServer } from 'node:http'
import { request as httpRequest } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkRequestOrigin, isLoopbackHostname, RequestOriginError, trustedOriginsFrom } from './requestOrigin.mjs'

function fake({ url = '/api/learn/words', method = 'POST', headers = {} } = {}) {
  const rawHeaders = Object.entries(headers).flatMap(([name, value]) => [].concat(value).flatMap((item) => [name, item]))
  return { url, method, rawHeaders, headers: {} }
}

function rejection(input, options = { port: 43782 }) {
  try { checkRequestOrigin(fake(input), options) } catch (error) {
    expect(error).toBeInstanceOf(RequestOriginError)
    return error.statusCode
  }
  return 'accepted'
}

describe('checkRequestOrigin', () => {
  const host = '127.0.0.1:43782'

  it('accepts same-origin requests from the app page', () => {
    expect(rejection({ headers: { Host: host, Origin: 'http://127.0.0.1:43782', 'Sec-Fetch-Site': 'same-origin' } })).toBe('accepted')
    expect(rejection({ headers: { Host: 'localhost:43782', Origin: 'http://localhost:43782' } })).toBe('accepted')
    // Native clients (the Swift health check, Playwright's request context, curl) send neither header.
    expect(rejection({ method: 'GET', url: '/api/health', headers: { Host: host } })).toBe('accepted')
    expect(rejection({ method: 'GET', url: '/api/health', headers: { Host: host, 'Sec-Fetch-Site': 'none' } })).toBe('accepted')
    expect(checkRequestOrigin(fake({ url: '/api/x?id=1', headers: { Host: host } }), { port: 43782 }).searchParams.get('id')).toBe('1')
  })

  it('refuses a cross-site Origin', () => {
    expect(rejection({ headers: { Host: host, Origin: 'https://evil.example' } })).toBe(403)
    // Another local port is another origin (e.g. a second Parcours copy or a dev server).
    expect(rejection({ headers: { Host: host, Origin: 'http://127.0.0.1:43783' } })).toBe(403)
    expect(rejection({ headers: { Host: host, Origin: 'http://localhost:43782' } })).toBe(403)
  })

  it('refuses the null Origin', () => {
    expect(rejection({ headers: { Host: host, Origin: 'null' } })).toBe(403)
  })

  it('refuses cross-site and same-site Sec-Fetch-Site', () => {
    expect(rejection({ headers: { Host: host, 'Sec-Fetch-Site': 'cross-site' } })).toBe(403)
    expect(rejection({ headers: { Host: host, 'Sec-Fetch-Site': 'same-site' } })).toBe(403)
    expect(rejection({ method: 'GET', url: '/api/library/cahiers/article?id=1', headers: { Host: host, 'Sec-Fetch-Site': 'cross-site' } })).toBe(403)
  })

  it('lets nothing arrive cross-site, the retired Drive OAuth redirect included', () => {
    expect(rejection({ method: 'GET', url: '/api/drive/callback?code=a&state=b', headers: { Host: host, 'Sec-Fetch-Site': 'cross-site' } })).toBe(403)
    expect(rejection({ method: 'POST', url: '/api/drive/callback', headers: { Host: host, 'Sec-Fetch-Site': 'cross-site' } })).toBe(403)
  })

  it('refuses a wrong or malformed Host', () => {
    expect(rejection({ headers: { Host: 'evil.example:43782' } })).toBe(403)
    expect(rejection({ headers: { Host: '127.0.0.1:43783' } })).toBe(403)
    expect(rejection({ headers: { Host: '192.168.1.5:43782' } })).toBe(403)
    expect(rejection({ headers: {} })).toBe(400)
    expect(rejection({ headers: { Host: [host, host] } })).toBe(400)
    expect(rejection({ headers: { Host: 'user@127.0.0.1:43782' } })).toBe(400)
    expect(rejection({ headers: { Host: '127.1:43782' } })).toBe(400)
    expect(rejection({ headers: { Host: '127.0.0.1.:43782' } })).toBe(400)
  })

  it('refuses non-canonical request targets', () => {
    expect(rejection({ url: '//evil.example/api/x', headers: { Host: host } })).toBe(400)
    expect(rejection({ url: 'http://evil.example/api/x', headers: { Host: host } })).toBe(400)
    expect(rejection({ url: '/api\\x', headers: { Host: host } })).toBe(400)
    expect(rejection({ url: '/api/x y', headers: { Host: host } })).toBe(400)
  })

  it('refuses duplicated Origin headers', () => {
    expect(rejection({ headers: { Host: host, Origin: ['http://127.0.0.1:43782', 'http://127.0.0.1:43782'] } })).toBe(400)
  })

  it('checks only Host and target for pages outside /api/', () => {
    expect(rejection({ method: 'GET', url: '/', headers: { Host: host, 'Sec-Fetch-Site': 'cross-site', Origin: 'null' } })).toBe('accepted')
    expect(rejection({ method: 'GET', url: '/', headers: { Host: 'evil.example' } })).toBe(403)
  })

  it('accepts an explicitly trusted proxy origin (the demo Vite page)', () => {
    const options = { port: 5197, trustedOrigins: trustedOriginsFrom('http://127.0.0.1:5195') }
    expect(rejection({ headers: { Host: '127.0.0.1:5195', Origin: 'http://127.0.0.1:5195', 'Sec-Fetch-Site': 'same-origin' } }, options)).toBe('accepted')
    expect(rejection({ headers: { Host: '127.0.0.1:5196', Origin: 'http://127.0.0.1:5196' } }, options)).toBe(403)
  })

  it('keeps only loopback http origins in the trusted list', () => {
    expect(trustedOriginsFrom('http://127.0.0.1:5195, https://127.0.0.1:1, http://evil.example:1, null, http://localhost:9/x')).toEqual(['http://127.0.0.1:5195'])
    expect(isLoopbackHostname('127.0.0.1')).toBe(true)
    expect(isLoopbackHostname('[::1]')).toBe(true)
    expect(isLoopbackHostname('127.0.0.256')).toBe(false)
    expect(isLoopbackHostname('127.0.0.1.evil.example')).toBe(false)
  })
})

describe('checkRequestOrigin on a real socket', () => {
  let server, port, bodyRead = false
  beforeAll(async () => {
    server = createServer((request, response) => {
      try { checkRequestOrigin(request, { port }) } catch (error) {
        response.writeHead(error.statusCode, { Connection: 'close' }); response.end(); return
      }
      request.on('data', () => { bodyRead = true })
      request.on('end', () => { response.writeHead(200); response.end('ok') })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = server.address().port
  })
  afterAll(() => new Promise((resolve) => server.close(resolve)))

  const send = (headers) => new Promise((resolve, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port, path: '/api/library/books', method: 'POST', headers, setHost: !('Host' in headers) }, (response) => {
      response.resume(); response.on('end', () => resolve(response.statusCode))
    })
    request.on('error', reject)
    request.end('{"x":1}')
  })

  it('rejects a cross-site upload before reading its body and passes a same-origin one', async () => {
    expect(await send({ Origin: 'https://evil.example', 'Content-Type': 'application/json' })).toBe(403)
    expect(bodyRead).toBe(false)
    expect(await send({ Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' })).toBe(200)
    expect(bodyRead).toBe(true)
  })
})

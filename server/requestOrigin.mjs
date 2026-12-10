// Request-origin guard for the local Node service.
//
// The service only ever answers its own page: the macOS app loads http://127.0.0.1:<port>/ from this
// very server (FeatureServer), the e2e suites load it directly, and `pnpm dev` serves the page through
// Vite middleware in the same process. Every check runs before routing and before any body is read:
//
//   1. Host: exactly one Host header, a plain authority whose name is loopback (localhost, 127.x.x.x,
//      [::1]) and whose port is this server's port, or the authority of an explicitly trusted origin.
//      This stops DNS-rebinding pages (Host: evil.example) from talking to the service.
//   2. Target: origin-form only ("/path?query"), no "//", backslashes, spaces or control characters.
//   3. For /api/ only:
//      - Origin, when present, must equal the origin the request was addressed to (http://<Host>) or a
//        trusted origin. "null" (sandboxed frames, file://, opaque redirects) is refused.
//      - Sec-Fetch-Site, when present, must be same-origin or none (typed URL, native client).
//        No exception: the Drive OAuth redirect that used to be one is retired (410).
//
// Trusted origins: PARCOURS_TRUSTED_ORIGINS (comma separated, loopback http origins only). Only the
// demo dev page sets it, because its Vite server on another port proxies /api to this service with
// the browser's Host and Origin unchanged. The macOS app needs none: its page and its API share one
// origin, and the native sync server (LocalHTTPServer) is a separate Swift service the page calls,
// not a caller of this one.

const AUTHORITY = /^(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::[0-9]{1,5})?$/u
const SERIALIZED_ORIGIN = /^http:\/\/(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::[0-9]{1,5})?$/u

export class RequestOriginError extends Error {
  constructor(statusCode, message) {
    super(message)
    this.name = 'RequestOriginError'
    this.statusCode = statusCode
  }
}

function headerValues(request, name) {
  const raw = request.rawHeaders
  if (!Array.isArray(raw)) {
    const value = request.headers?.[name]
    return value === undefined ? [] : [].concat(value)
  }
  const values = []
  for (let index = 0; index + 1 < raw.length; index += 2) if (raw[index].toLowerCase() === name) values.push(raw[index + 1])
  return values
}

function oneHeader(request, name) {
  const values = headerValues(request, name)
  if (values.length > 1) throw new RequestOriginError(400, `请求头 ${name} 重复。`)
  return values[0]
}

export function isLoopbackHostname(hostname) {
  const name = String(hostname).toLowerCase()
  if (name === 'localhost' || name === '[::1]') return true
  const parts = name.split('.')
  return parts.length === 4 && parts[0] === '127' && parts.every((part) => /^(?:0|[1-9][0-9]{0,2})$/u.test(part) && Number(part) <= 255)
}

function parseAuthority(authority) {
  if (typeof authority !== 'string' || !AUTHORITY.test(authority)) return undefined
  try {
    const url = new URL(`http://${authority}`)
    // Canonical form only: "127.1", "0x7f.0.0.1" or a trailing dot are rewritten by URL and refused.
    return url.host === authority.toLowerCase().replace(/:80$/u, '') ? url : undefined
  } catch { return undefined }
}

/** Parses PARCOURS_TRUSTED_ORIGINS; anything that is not a loopback http origin is ignored. */
export function trustedOriginsFrom(value) {
  return String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean).flatMap((item) => {
    if (!SERIALIZED_ORIGIN.test(item)) return []
    const url = parseAuthority(item.slice('http://'.length))
    return url && isLoopbackHostname(url.hostname) ? [url.origin] : []
  })
}

/**
 * Throws RequestOriginError (400/403) when the request is not one the local page itself made.
 * Returns the request URL resolved against the validated Host.
 */
export function checkRequestOrigin(request, { port, trustedOrigins = [] }) {
  const hosts = headerValues(request, 'host')
  if (hosts.length !== 1) throw new RequestOriginError(400, '请求缺少有效的 Host。')
  const address = parseAuthority(hosts[0])
  if (!address) throw new RequestOriginError(400, '请求缺少有效的 Host。')
  const trusted = new Set(trustedOrigins)
  const ownPort = Number(address.port || 80) === Number(port) && isLoopbackHostname(address.hostname)
  if (!ownPort && !trusted.has(address.origin)) throw new RequestOriginError(403, '只接受本机 Parcours 页面发出的请求。')

  const target = request.url ?? ''
  if (!target.startsWith('/') || target.startsWith('//') || /[\\\u0000- \u007f]/u.test(target)) {
    throw new RequestOriginError(400, '请求路径无效。')
  }
  const url = new URL(target, address.origin)
  if (url.origin !== address.origin) throw new RequestOriginError(400, '请求路径无效。')
  if (!url.pathname.startsWith('/api/')) return url

  const origin = oneHeader(request, 'origin')
  if (origin !== undefined && origin !== address.origin && !trusted.has(origin)) {
    throw new RequestOriginError(403, '不接受来自其他网页的请求。')
  }
  const site = oneHeader(request, 'sec-fetch-site')
  if (site !== undefined && site !== 'same-origin' && site !== 'none') {
    throw new RequestOriginError(403, '不接受来自其他网页的请求。')
  }
  return url
}

import { join, normalize, resolve, sep } from 'node:path'

/** Whether `file` is `directory` itself or below it: `dist-old/x` is not inside `dist`. */
export function isInside(directory, file) {
  const base = resolve(directory)
  const target = resolve(file)
  return target === base || target.startsWith(base.endsWith(sep) ? base : base + sep)
}

/**
 * The file a request path names under `dist`, or `undefined` when the path cannot be decoded (a bad %-escape) or
 * decodes to a control character (`%00`…): the caller answers 400. `inside` tells whether it stays under `dist`; the caller serves index.html when it does not.
 */
export function staticCandidate(dist, pathname) {
  let decoded
  try { decoded = decodeURIComponent(pathname) } catch { return undefined }
  // `%00` and other escaped control characters are not a file name (a NUL would make fs calls throw).
  if (/[\u0000-\u001f\u007f]/u.test(decoded)) return undefined
  const requested = normalize(decoded).replace(/^(\.\.[/\\])+/, '')
  const file = join(dist, requested === '/' ? 'index.html' : requested)
  return { file, inside: isInside(dist, file) }
}

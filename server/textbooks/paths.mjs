import { lstat, realpath } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

// Path guards shared by the read-only textbook API and the importer. They live
// with the server because the app bundle ships server/ but not scripts/.
export function relativePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || /[\u0000-\u001f]/u.test(value) || value.startsWith('/') || value.split('/').some((p) => p === '..' || p === '.' || !p)) throw new Error('不安全的相对路径')
  return value
}

/** Refuse symlinks in every component, even symlinks pointing inside the book. */
export async function noSymlinks(path, { missing = false } = {}) {
  const absolute = resolve(path), parts = absolute.split(sep).filter(Boolean)
  let current = sep
  for (const part of parts) {
    current = resolve(current, part)
    try {
      if ((await lstat(current)).isSymbolicLink()) {
        // macOS itself aliases /var and /tmp to /private. These are outside the
        // content tree; all user-created/content symlinks remain forbidden.
        const systemAlias = { '/var': '/private/var', '/tmp': '/private/tmp' }[current]
        if (!systemAlias || await realpath(current) !== systemAlias) throw new Error(`拒绝符号链接：${current}`)
      }
    }
    catch (error) { if (missing && error.code === 'ENOENT') return; throw error }
  }
}

export async function safePath(root, child) {
  relativePath(child)
  const path = resolve(root, child)
  if (!path.startsWith(resolve(root) + sep)) throw new Error('路径超出目录')
  await noSymlinks(path)
  return path
}

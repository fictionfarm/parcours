import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createGoogleDrive, parseOAuthClient } from './googleDrive.mjs'

const CLIENT_FILE = JSON.stringify({ installed: { client_id: '123-abc.apps.googleusercontent.com', client_secret: 'client-secret-value', redirect_uris: ['http://localhost'] } })
const directories = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

function memoryTokens(initial) {
  let value = initial
  return { read: async () => value, write: async (token) => { value = token }, remove: async () => { value = undefined }, get value() { return value } }
}

/** A small Drive: « 法语 » with a magazine, an unpacked EPUB, audio and a Google Doc. */
function fakeGoogle(files = {}) {
  const tree = {
    root: [{ id: 'fr', name: '法语', mimeType: 'application/vnd.google-apps.folder' }],
    fr: [
      { id: 'mag', name: '杂志', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'books', name: '书籍', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'audio', name: 'piste001.mp3', mimeType: 'audio/mpeg', md5Checksum: 'a1', size: '9' },
      { id: 'gdoc', name: 'Notes', mimeType: 'application/vnd.google-apps.document' },
    ],
    mag: [{ id: 'issue', name: 'Cahiers_du_Cinéma_2026_04_fr..pdf', mimeType: 'application/pdf', md5Checksum: files.issueMd5 ?? 'm1', size: '4' }],
    books: [{ id: 'amant', name: "L'Amant.epub", mimeType: 'application/vnd.google-apps.folder' }],
    amant: [
      { id: 'mimetype', name: 'mimetype', mimeType: 'application/octet-stream', md5Checksum: 'e1', size: '20' },
      { id: 'chapter', name: 'chapter1.xhtml', mimeType: 'application/xhtml+xml', md5Checksum: 'e2', size: '5' },
    ],
  }
  const calls = []
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(String(init.body))
      if (body.get('grant_type') === 'refresh_token' && body.get('refresh_token') === 'revoked') return Response.json({ error: 'invalid_grant' }, { status: 400 })
      return Response.json({ access_token: 'access-token-value', expires_in: 3600, ...(body.get('grant_type') === 'authorization_code' ? { refresh_token: '1//refresh-token-value' } : {}) })
    }
    if (url.pathname.endsWith('/revoke')) return new Response('')
    if (url.pathname === '/drive/v3/about') return Response.json({ user: { emailAddress: 'learner@example.com' } })
    if (url.pathname === '/drive/v3/files') {
      const query = url.searchParams.get('q')
      if (query.startsWith("name = '法语'")) return Response.json({ files: tree.root })
      return Response.json({ files: tree[query.match(/^'([^']+)' in parents/u)[1]] ?? [] })
    }
    const id = url.pathname.split('/').at(-1)
    return new Response(`content of ${id}`)
  }
  return { fetchImpl, calls }
}

function setup(options = {}) {
  const appSupport = mkdtempSync(join(tmpdir(), 'parcours-drive-'))
  directories.push(appSupport)
  const google = fakeGoogle(options.files)
  const tokens = memoryTokens(options.token)
  const synced = []
  const drive = createGoogleDrive({ appSupport, fetchImpl: google.fetchImpl, tokenStore: tokens, onSynced: async (result) => { synced.push(result) } })
  return { appSupport, drive, google, tokens, synced }
}

describe('parseOAuthClient', () => {
  it('accepts a desktop client and explains the other kinds', () => {
    expect(parseOAuthClient(CLIENT_FILE)).toEqual({ clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'client-secret-value' })
    expect(() => parseOAuthClient(JSON.stringify({ web: { client_id: 'x.apps.googleusercontent.com', client_secret: 'y' } }))).toThrow('桌面应用')
    expect(() => parseOAuthClient('not json')).toThrow('JSON')
    expect(() => parseOAuthClient(JSON.stringify({ installed: { client_id: 'x' } }))).toThrow('client_id')
  })
})

describe('Google Drive sign-in', () => {
  it('needs the client file before it can offer a sign-in link', async () => {
    const { drive } = setup()
    expect(() => drive.beginSignIn('http://127.0.0.1:43782')).toThrow('OAuth 客户端')
    await expect(drive.status()).resolves.toMatchObject({ clientConfigured: false, connected: false })
  })

  it('signs in with PKCE through the loopback server and keeps the token out of files and status', async () => {
    const { appSupport, drive, google, tokens } = setup()
    await drive.saveClient(CLIENT_FILE)
    expect(statSync(join(appSupport, 'private-data', 'google-oauth-client.json')).mode & 0o777).toBe(0o600)
    expect(() => drive.beginSignIn('https://example.com')).toThrow('本机地址')

    const link = new URL(drive.beginSignIn('http://127.0.0.1:43782').url)
    expect(link.origin + link.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(link.searchParams)).toMatchObject({
      redirect_uri: 'http://127.0.0.1:43782/api/drive/callback', scope: 'https://www.googleapis.com/auth/drive.readonly',
      access_type: 'offline', code_challenge_method: 'S256', response_type: 'code',
    })

    await expect(drive.finishSignIn(new URLSearchParams({ state: 'forged', code: 'x' }))).rejects.toThrow('过期')
    await expect(drive.finishSignIn(new URLSearchParams({ state: link.searchParams.get('state'), code: 'auth-code' }))).resolves.toEqual({ account: 'learner@example.com' })
    const exchange = new URLSearchParams(String(google.calls.find((call) => call.url.href.endsWith('/token')).init.body))
    expect(createHash('sha256').update(exchange.get('code_verifier')).digest('base64url')).toBe(link.searchParams.get('code_challenge'))
    expect(tokens.value).toBe('1//refresh-token-value')

    const status = await drive.status()
    expect(status).toMatchObject({ clientConfigured: true, connected: true, account: 'learner@example.com' })
    const visible = JSON.stringify(status) + readFileSync(join(appSupport, 'private-data', 'google-drive.json'), 'utf8')
    expect(visible).not.toMatch(/refresh-token-value|access-token-value|client-secret-value/u)
    // A link is used once.
    await expect(drive.finishSignIn(new URLSearchParams({ state: link.searchParams.get('state'), code: 'auth-code' }))).rejects.toThrow('过期')
  })

  it('reports a cancelled consent and forgets a revoked grant', async () => {
    const { drive, tokens } = setup({ token: 'revoked' })
    await drive.saveClient(CLIENT_FILE)
    const link = new URL(drive.beginSignIn('http://localhost:5191').url)
    expect(link.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:5191/api/drive/callback')
    const state = link.searchParams.get('state')
    await expect(drive.finishSignIn(new URLSearchParams({ state, error: 'access_denied' }))).rejects.toThrow('取消')
    drive.startSync()
    await expect(drive.whenIdle()).resolves.toMatchObject({ state: 'failed', error: expect.stringContaining('重新连接') })
    expect(tokens.value).toBeUndefined()
  })
})

describe('Google Drive sync', () => {
  it('copies documents and unpacked EPUBs down, skipping audio and Google Docs', async () => {
    const { appSupport, drive, synced } = setup({ token: '1//refresh' })
    await drive.saveClient(CLIENT_FILE)
    expect(drive.startSync()).toMatchObject({ state: 'syncing' })
    await expect(drive.whenIdle()).resolves.toMatchObject({ state: 'done', downloaded: 3, fileCount: 3 })
    const mirror = join(appSupport, 'library', 'Google Drive', '法语')
    expect(readFileSync(join(mirror, '杂志', 'Cahiers_du_Cinéma_2026_04_fr..pdf'), 'utf8')).toBe('content of issue')
    expect(readFileSync(join(mirror, '书籍', "L'Amant.epub", 'mimetype'), 'utf8')).toBe('content of mimetype')
    expect(existsSync(join(mirror, 'piste001.mp3'))).toBe(false)
    expect(existsSync(join(mirror, 'Notes'))).toBe(false)
    expect(synced).toHaveLength(1)
    await expect(drive.status()).resolves.toMatchObject({ lastSync: expect.any(String), fileCount: 3 })

    drive.startSync()
    await expect(drive.whenIdle()).resolves.toMatchObject({ state: 'done', downloaded: 0 })
  })

  it('downloads a file again only when Drive reports new content', async () => {
    const first = setup({ token: '1//refresh' })
    await first.drive.saveClient(CLIENT_FILE)
    first.drive.startSync()
    await first.drive.whenIdle()
    const edited = createGoogleDrive({ appSupport: first.appSupport, fetchImpl: fakeGoogle({ issueMd5: 'm2' }).fetchImpl, tokenStore: memoryTokens('1//refresh') })
    edited.startSync()
    await expect(edited.whenIdle()).resolves.toMatchObject({ state: 'done', downloaded: 1 })
  })

  it('disconnects by revoking and deleting the token but keeps the copied files', async () => {
    const { appSupport, drive, tokens } = setup({ token: '1//refresh' })
    await drive.saveClient(CLIENT_FILE)
    drive.startSync()
    await drive.whenIdle()
    await expect(drive.disconnect()).resolves.toMatchObject({ connected: false })
    expect(tokens.value).toBeUndefined()
    expect(existsSync(join(appSupport, 'library', 'Google Drive', '法语', '杂志', 'Cahiers_du_Cinéma_2026_04_fr..pdf'))).toBe(true)
  })
})

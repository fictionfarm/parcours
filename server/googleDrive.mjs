// Google Drive as the library inbox. The learner signs in once in their own
// browser; Parcours keeps the refresh token in the macOS Keychain and mirrors
// the « 法语 » folder into Application Support, read-only on the Drive side.
import { createHash, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { chmodSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { refuseLinksSync, temporaryBeside } from './safeFiles.mjs'
import { realKeychainBlocked } from './profileKeychain.mjs'

export const GOOGLE_DRIVE_FOLDER = '法语'
const APP_SUPPORT = join(homedir(), 'Library', 'Application Support', 'Parcours')
export const GOOGLE_DRIVE_MIRROR = join(APP_SUPPORT, 'library', 'Google Drive')

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly'
const FOLDER = 'application/vnd.google-apps.folder'
const DOCUMENT = /\.(?:pdf|epub|docx|html?|txt)$/iu
const SIGN_IN_TTL = 10 * 60_000

export class GoogleDriveError extends Error {
  constructor(message, statusCode = 409) {
    super(message)
    this.statusCode = statusCode
  }
}

const KEYCHAIN_SERVICE = 'Parcours Google Drive'
const SECURITY_TIMEOUT_MS = 15_000

function runSecurity(args, input) {
  if (realKeychainBlocked()) return Promise.resolve({ code: 1, stdout: '' })
  return new Promise((resolvePromise) => {
    const child = spawn('/usr/bin/security', args, { stdio: ['pipe', 'pipe', 'ignore'] })
    let stdout = ''
    // A Keychain that asks for a password must not hold the sign-in forever.
    const timer = setTimeout(() => child.kill(), SECURITY_TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    // `security` may exit before reading its input (EPIPE); 'close' still answers.
    child.stdin.on('error', () => {})
    child.on('error', () => { clearTimeout(timer); resolvePromise({ code: 1, stdout: '' }) })
    child.on('close', (code) => { clearTimeout(timer); resolvePromise({ code, stdout }) })
    child.stdin.end(input ?? '')
  })
}

/**
 * The refresh token lives in the user's login Keychain; it never reaches a file,
 * a log or the web page. The Keychain is named by the account's real home, so it
 * works when HOME points at an isolated profile (the trial build), and each data
 * folder keeps its own entry: disconnecting the trial leaves the installed app signed in.
 */
export function keychainTokenStore(appSupport = APP_SUPPORT) {
  const account = `refresh-token ${createHash('sha1').update(appSupport).digest('hex').slice(0, 10)}`
  const loginKeychain = join(userInfo().homedir, 'Library', 'Keychains', 'login.keychain-db')
  const keychain = existsSync(loginKeychain) ? [loginKeychain] : []
  return {
    async read() {
      const { code, stdout } = await runSecurity(['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w', ...keychain])
      return code === 0 && stdout.trim() ? stdout.trim() : undefined
    },
    async write(token) {
      if (!/^[\w./~+-]+$/u.test(token)) throw new GoogleDriveError('Google 返回的授权格式无法保存。', 502)
      // Interactive mode reads the command from stdin, so the token never appears in a process list.
      const target = keychain.map((path) => ` "${path}"`).join('')
      const { code } = await runSecurity(['-i'], `add-generic-password -U -s "${KEYCHAIN_SERVICE}" -a "${account}" -w "${token}"${target}\n`)
      if (code !== 0) throw new GoogleDriveError('无法把 Google 授权保存到钥匙串。', 500)
    },
    async remove() {
      await runSecurity(['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, ...keychain])
    },
  }
}

const base64url = (buffer) => buffer.toString('base64').replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '')
const quoted = (value) => `'${value.replace(/\\/gu, '\\\\').replace(/'/gu, "\\'")}'`
// A Drive name becomes one path segment on this Mac.
const segment = (name) => {
  const value = String(name).normalize('NFC').replace(/[/:\0]/gu, '-').trim()
  return !value || value === '.' || value === '..' ? '_' : value
}

function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback }
}

/** A unique temporary name (two writes in a row cannot share one) and no link on the way (safeFiles.mjs). */
function writePrivateJson(path, value) {
  refuseLinksSync(path)
  mkdirSync(dirname(path), { recursive: true })
  refuseLinksSync(path)
  const partial = temporaryBeside(path)
  try {
    writeFileSync(partial, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' })
    renameSync(partial, path)
  } catch (error) { rmSync(partial, { force: true }); throw error }
  chmodSync(path, 0o600)
}

/** Reads the « client_secret_….json » downloaded from Google Cloud for a Desktop app client. */
export function parseOAuthClient(text) {
  let parsed
  try { parsed = JSON.parse(text) } catch { throw new GoogleDriveError('这不是 Google 下载的 JSON 文件。', 422) }
  if (parsed?.web) throw new GoogleDriveError('这是「Web 应用」类型的客户端；请在 Google Cloud 新建「桌面应用」类型的 OAuth 客户端。', 422)
  const client = parsed?.installed
  if (typeof client?.client_id !== 'string' || !client.client_id.endsWith('.apps.googleusercontent.com') || typeof client.client_secret !== 'string' || !client.client_secret) {
    throw new GoogleDriveError('文件里没有桌面应用 OAuth 客户端的 client_id 和 client_secret。', 422)
  }
  return { clientId: client.client_id, clientSecret: client.client_secret }
}

export function createGoogleDrive({
  appSupport = APP_SUPPORT,
  mirrorRoot = join(appSupport, 'library', 'Google Drive'),
  folderName = GOOGLE_DRIVE_FOLDER,
  fetchImpl = (...args) => fetch(...args),
  tokenStore = keychainTokenStore(appSupport),
  now = () => Date.now(),
  onSynced = async () => undefined,
} = {}) {
  const clientPath = join(appSupport, 'private-data', 'google-oauth-client.json')
  const statePath = join(appSupport, 'private-data', 'google-drive.json')
  const signIns = new Map()
  let access
  let sync = { state: 'idle' }
  let running

  const client = () => readJson(clientPath, undefined)
  const saved = () => readJson(statePath, { files: {} })

  async function tokenRequest(fields) {
    const configured = client()
    if (!configured) throw new GoogleDriveError('还没有导入 Google OAuth 客户端文件。')
    const response = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: configured.clientId, client_secret: configured.clientSecret, ...fields }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      if (payload.error === 'invalid_grant') {
        await tokenStore.remove()
        access = undefined
        throw new GoogleDriveError('Google 授权已失效或被撤销，请重新连接。', 401)
      }
      throw new GoogleDriveError(`Google 登录失败：${payload.error_description ?? payload.error ?? response.status}`, 502)
    }
    return payload
  }

  async function accessToken() {
    if (access && access.expiresAt > now() + 60_000) return access.token
    const refreshToken = await tokenStore.read()
    if (!refreshToken) throw new GoogleDriveError('还没有连接 Google Drive。')
    const payload = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken })
    access = { token: payload.access_token, expiresAt: now() + Number(payload.expires_in ?? 3600) * 1000 }
    return access.token
  }

  async function drive(path, params = {}) {
    const url = new URL(`${DRIVE_API}/${path}`)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${await accessToken()}` } })
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      throw new GoogleDriveError(`Google Drive 返回错误：${payload.error?.message ?? response.status}`, 502)
    }
    return response
  }

  async function children(folderId) {
    const files = []
    let pageToken = ''
    do {
      const page = await (await drive('files', {
        q: `${quoted(folderId)} in parents and trashed = false`,
        fields: 'nextPageToken, files(id, name, mimeType, md5Checksum, modifiedTime, size)',
        pageSize: '1000',
        ...(pageToken ? { pageToken } : {}),
      })).json()
      files.push(...(page.files ?? []))
      pageToken = page.nextPageToken ?? ''
    } while (pageToken)
    return files
  }

  /** Documents under the folder; an unpacked EPUB (« L'Amant.epub » as a folder) is taken whole. */
  async function inventory(folderId, path = [], insideBook = false) {
    const entries = []
    for (const file of await children(folderId)) {
      const name = segment(file.name)
      if (file.mimeType === FOLDER) entries.push(...await inventory(file.id, [...path, name], insideBook || /\.epub$/iu.test(name)))
      else if (!file.mimeType.startsWith('application/vnd.google-apps.') && (insideBook || DOCUMENT.test(name))) {
        entries.push({ id: file.id, path: [...path, name].join('/'), md5: file.md5Checksum ?? file.modifiedTime, size: Number(file.size) || 0 })
      }
    }
    return entries
  }

  async function download(entry) {
    const target = join(mirrorRoot, folderName, ...entry.path.split('/'))
    refuseLinksSync(target)
    mkdirSync(dirname(target), { recursive: true })
    refuseLinksSync(target)
    const response = await drive(`files/${encodeURIComponent(entry.id)}`, { alt: 'media' })
    const partial = temporaryBeside(target)
    try {
      await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
      renameSync(partial, target)
    } catch (error) {
      rmSync(partial, { force: true })
      throw error
    }
  }

  async function runSync() {
    const folders = await (await drive('files', {
      q: `name = ${quoted(folderName)} and mimeType = ${quoted(FOLDER)} and 'root' in parents and trashed = false`,
      fields: 'files(id, name)',
    })).json()
    const folder = folders.files?.[0]
    if (!folder) throw new GoogleDriveError(`在「我的云端硬盘」里没有找到「${folderName}」文件夹。`, 404)
    const previous = saved()
    const entries = await inventory(folder.id)
    // Drive is never changed; files there are only copied down when new or edited.
    const changed = entries.filter((entry) => previous.files?.[entry.id]?.md5 !== entry.md5 || previous.files[entry.id].path !== entry.path
      || !existsSync(join(mirrorRoot, folderName, ...entry.path.split('/'))))
    sync = { ...sync, total: changed.length, done: 0, bytes: changed.reduce((sum, entry) => sum + entry.size, 0) }
    const files = { ...previous.files }
    for (const entry of changed) {
      sync = { ...sync, current: entry.path }
      await download(entry)
      files[entry.id] = { path: entry.path, md5: entry.md5, size: entry.size }
      sync = { ...sync, done: sync.done + 1 }
      writePrivateJson(statePath, { ...previous, folderId: folder.id, files })
    }
    const finishedAt = new Date(now()).toISOString()
    writePrivateJson(statePath, { ...previous, folderId: folder.id, files, lastSync: finishedAt, fileCount: entries.length })
    return { downloaded: changed.length, fileCount: entries.length, finishedAt }
  }

  return {
    mirrorRoot,

    async status() {
      const state = saved()
      return {
        clientConfigured: Boolean(client()),
        connected: Boolean(client()) && Boolean(await tokenStore.read()),
        folder: folderName,
        ...(state.account ? { account: state.account } : {}),
        ...(state.lastSync ? { lastSync: state.lastSync, fileCount: state.fileCount ?? 0 } : {}),
        sync,
      }
    },

    saveClient(text) {
      writePrivateJson(clientPath, parseOAuthClient(text))
      access = undefined
      return this.status()
    },

    /** A Google sign-in link for the system browser; Google returns to this Mac's loopback server. */
    beginSignIn(origin) {
      const configured = client()
      if (!configured) throw new GoogleDriveError('还没有导入 Google OAuth 客户端文件。')
      if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/u.test(origin)) throw new GoogleDriveError('Google 登录只能回到这台 Mac 的本机地址。', 422)
      for (const [key, pending] of signIns) if (pending.expiresAt < now()) signIns.delete(key)
      const state = base64url(randomBytes(24))
      const verifier = base64url(randomBytes(48))
      // The server listens on IPv4 only; « localhost » can resolve to ::1 in the browser.
      const redirectUri = `${origin.replace('//localhost:', '//127.0.0.1:')}/api/drive/callback`
      signIns.set(state, { verifier, redirectUri, expiresAt: now() + SIGN_IN_TTL })
      const url = new URL(AUTH_URL)
      url.search = new URLSearchParams({
        client_id: configured.clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE,
        access_type: 'offline', prompt: 'consent', state,
        code_challenge: base64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
      }).toString()
      return { url: url.toString(), expiresAt: new Date(now() + SIGN_IN_TTL).toISOString() }
    },

    async finishSignIn(params) {
      const pending = signIns.get(params.get('state') ?? '')
      if (!pending || pending.expiresAt < now()) throw new GoogleDriveError('这次登录已过期，请回到 Parcours 重新点「在浏览器中登录 Google」。', 400)
      signIns.delete(params.get('state'))
      if (params.get('error')) throw new GoogleDriveError(params.get('error') === 'access_denied' ? '你在 Google 页面取消了授权。' : `Google 授权失败：${params.get('error')}`, 400)
      const payload = await tokenRequest({ grant_type: 'authorization_code', code: params.get('code') ?? '', code_verifier: pending.verifier, redirect_uri: pending.redirectUri })
      if (!payload.refresh_token) throw new GoogleDriveError('Google 没有返回长期授权，请重新连接。', 502)
      await tokenStore.write(payload.refresh_token)
      access = { token: payload.access_token, expiresAt: now() + Number(payload.expires_in ?? 3600) * 1000 }
      const about = await (await drive('about', { fields: 'user(emailAddress)' })).json().catch(() => ({}))
      writePrivateJson(statePath, { ...saved(), account: about.user?.emailAddress ?? '' })
      return { account: about.user?.emailAddress ?? '' }
    },

    async disconnect() {
      const refreshToken = await tokenStore.read()
      if (refreshToken) await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`, { method: 'POST' }).catch(() => undefined)
      await tokenStore.remove()
      access = undefined
      const { account: _account, ...state } = saved()
      writePrivateJson(statePath, state)
      return this.status()
    },

    /** Starts copying new or changed documents down; progress is read back through status(). */
    startSync() {
      if (sync.state === 'syncing') return sync
      sync = { state: 'syncing', startedAt: new Date(now()).toISOString(), done: 0, total: 0 }
      running = runSync()
        .then(async (result) => {
          sync = { state: 'done', ...result }
          await onSynced(result)
        })
        .catch((error) => { sync = { state: 'failed', error: error instanceof Error ? error.message : String(error) } })
        .then(() => sync)
      return sync
    },

    /** Settles when the current copy has finished (for callers that need the result). */
    whenIdle() {
      return running ?? Promise.resolve(sync)
    },
  }
}

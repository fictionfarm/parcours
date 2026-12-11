// AI service keys (Claude, DeepSeek) in the login Keychain, one item per profile.
//
// The installed app, the trial and any isolated copy each have their own data folder (their HOME differs;
// the trial's is …/Parcours-Trial/home). Each keeps its key under its own account name, made from that
// folder as googleDrive.mjs does for its token, so saving or removing a key in the trial never touches the
// installed app's key. Keys saved before this (account « local-user », shared by every profile) still work:
// reading tries this profile's item first and falls back to the shared one. Saving and removing only ever
// act on this profile's item; the shared item is left to Keychain Access.
//
// `run(args, stdin)` replaces /usr/bin/security in tests: no test may write to or delete from a real Keychain.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, sep } from 'node:path'

export const SHARED_KEY_ACCOUNT = 'local-user'
/** A locked or prompting Keychain must not hold a request forever: every `security` call stops after this. */
export const SECURITY_TIMEOUT_MS = 15_000

/** This profile's data folder: HOME's Application Support/Parcours (the trial's HOME is its own). */
export const profileAppSupport = (home = homedir()) => join(home, 'Library', 'Application Support', 'Parcours')
export const profileKeyAccount = (appSupport = profileAppSupport()) => `${SHARED_KEY_ACCOUNT} ${createHash('sha1').update(appSupport).digest('hex').slice(0, 10)}`

/**
 * The profile in words, for 设置: « 正式档案 » when HOME is the account's own home, otherwise the folder
 * under Application Support that holds the isolated HOME (« Parcours-Trial »), never a full path.
 */
export function profileLabel(home = homedir(), realHome = userInfo().homedir) {
  if (home === realHome) return '正式档案'
  const parts = home.split(sep).filter(Boolean)
  const at = parts.lastIndexOf('Application Support')
  const name = at >= 0 && parts[at + 1] ? parts[at + 1] : parts.at(-2) ?? parts.at(-1) ?? ''
  return name ? `隔离档案「${name}」` : '这个隔离档案'
}

/**
 * Under the test runner the real Keychain is never read, written or cleared: a lookup only goes through
 * when the test has replaced the call (`call` is a vi.fn, which carries `.mock`).
 */
export const realKeychainBlocked = (call) => Boolean(process.env.VITEST) && typeof call?.mock !== 'object'

export function runSecurity(args, input, command = '/usr/bin/security') {
  if (command === '/usr/bin/security' && realKeychainBlocked()) return Promise.resolve({ code: 1, stdout: '' })
  return new Promise((resolvePromise) => {
    // stderr is dropped: nothing `security` prints reaches a log or a response.
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    let stdout = ''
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
 * `service`: the Keychain item's service name. `pattern`: what a key may look like (it is quoted into
 * `security -i`'s stdin, so only plain characters pass). `invalid(message, status)` builds the caller's error.
 * `fallbackDefaultSearch`: when the shared item is not in the login Keychain named by path, also look in
 * the default search list, as DeepSeek did before (read only).
 */
export function createProfileKeychain({
  service, pattern, invalid = (message, statusCode) => Object.assign(new Error(message), { statusCode }),
  run = runSecurity, platform = process.platform, appSupport = profileAppSupport(), label = profileLabel(),
  loginKeychain = join(userInfo().homedir, 'Library', 'Keychains', 'login.keychain-db'), exists = existsSync, fallbackDefaultSearch = false,
}) {
  const keychain = () => exists(loginKeychain) ? [loginKeychain] : []
  const own = profileKeyAccount(appSupport)
  const item = (account) => ['-s', service, '-a', account]
  const find = async (account, { secret, anywhere = false } = {}) => {
    const { code, stdout } = await run(['find-generic-password', ...item(account), ...(secret ? ['-w'] : []), ...(anywhere ? [] : keychain())])
    return code === 0 ? (secret ? stdout.trim() || null : true) : (secret ? null : false)
  }
  const sharedSearch = async (options) => (await find(SHARED_KEY_ACCOUNT, options)) || (fallbackDefaultSearch && keychain().length ? find(SHARED_KEY_ACCOUNT, { ...options, anywhere: true }) : options.secret ? null : false)
  return {
    account: own,
    label,
    /** The key and where it came from: this profile's item, else the shared one. */
    async read() {
      if (platform !== 'darwin') return null
      const mine = await find(own, { secret: true })
      if (mine) return { key: mine, scope: 'profile' }
      const shared = await sharedSearch({ secret: true })
      return shared ? { key: shared, scope: 'shared' } : null
    },
    /** This profile's own item only, never the shared one. */
    async readOwn() {
      if (platform !== 'darwin') return null
      return await find(own, { secret: true })
    },
    /** Without -w, `security` prints the item's attributes, never its secret; the output is discarded. */
    async presence() {
      if (platform !== 'darwin') return { profile: false, shared: false }
      return { profile: await find(own), shared: await sharedSearch({}) }
    },
    /** Saves (or replaces) this profile's item only. */
    async save(rawKey) {
      const key = typeof rawKey === 'string' ? rawKey.trim() : ''
      if (!pattern.test(key)) throw invalid('这不像 API 密钥，请重新复制。', 400)
      if (platform !== 'darwin') throw invalid('只有 macOS 钥匙串可以保存密钥。', 409)
      // Interactive mode reads the command from stdin, so the key never appears in a process list or argv.
      const target = keychain().map((path) => ` "${path}"`).join('')
      const { code } = await run(['-i'], `add-generic-password -U -s "${service}" -a "${own}" -w "${key}"${target}\n`)
      if (code !== 0) throw invalid('没有把密钥保存到钥匙串，请重试。', 500)
    },
    /** Removes this profile's item only; the shared item and other profiles' items stay. */
    async remove() {
      if (platform !== 'darwin') return
      // A missing item also exits non-zero; either way nothing of this profile is left.
      await run(['delete-generic-password', ...item(own), ...keychain()])
    },
  }
}

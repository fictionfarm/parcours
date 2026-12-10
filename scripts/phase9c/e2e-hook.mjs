import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sep } from 'node:path'
if (process.env.PARCOURS_PHASE9C_FIXTURE !== '1' || process.env.PARCOURS_MAC_APP !== '0') throw new Error('仅供阶段 9c 隔离夹具')
for (const value of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR]) {
  if (!value || !(await realpath(value)).startsWith((await realpath(tmpdir())) + sep)) throw new Error('夹具必须在系统临时目录')
}
globalThis.fetch = async () => { throw new Error('阶段 9c 夹具禁止外部网络请求') }

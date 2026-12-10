import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sep } from 'node:path'
if (process.env.PARCOURS_PHASE9B_FIXTURE !== '1') throw new Error('仅供阶段 9b 自编夹具')
const temporary = await realpath(tmpdir())
for (const value of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR]) {
  if (!value || !(await realpath(value)).startsWith(temporary + sep)) throw new Error('夹具必须在系统临时目录')
}
globalThis.fetch = async () => { throw new Error('阶段 9b 夹具禁止外部网络请求') }

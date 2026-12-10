import { realpath } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { noSymlinks } from '../../../server/textbooks/paths.mjs'

async function canonical(path) {
  try { return await realpath(path) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return join(await canonical(dirname(path)), path.slice(dirname(path).length + 1))
  }
}
export async function protectInputs(report, inputs) {
  const output = resolve(report)
  await noSymlinks(output, { missing: true })
  const target = await canonical(output)
  for (const path of inputs.filter(Boolean)) {
    const source = await canonical(resolve(path))
    if (source === target || target.startsWith(source + sep) || source.startsWith(target + sep)) throw new Error('报告必须在只读输入目录之外')
  }
}

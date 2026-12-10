import { join, resolve } from 'node:path'
import { verifyBook } from './import.mjs'
import { readJson, fileHash, digest, safePath } from './storage.mjs'
import { recoverBook, RECOVERY_VERSION } from './recovery.mjs'
import { classifyAnswerType } from './answer-rules.mjs'
import { applyGeometry } from './geometry.mjs'

export async function readRecoverySource(directory) {
  const manifest = await readJson(join(directory, 'manifest.json'))
  if (manifest.realignment) throw new Error('离线对齐必须直接引用原整书，不能串联覆盖')
  await verifyBook(directory)
  const exercises = await readJson(join(directory, 'exercises.json')), answers = await readJson(join(directory, 'answers.json'))
  const chapters = await readJson(join(directory, 'chapters.json'))
  const pages = await Promise.all(manifest.documents.questions.pages.map(async (p) => readJson(await safePath(directory, p.text))))
  const answerPages = await Promise.all((manifest.documents.answers?.pages ?? []).map(async (p) => readJson(await safePath(directory, p.text))))
  return { directory, manifest, manifestSha256: await fileHash(join(directory, 'manifest.json')), exercises, answers, chapters, pages, answerPages }
}

export function recoveredExercises(input, { version = RECOVERY_VERSION, geometry } = {}) {
  const source = applyGeometry(input, geometry)
  return recoverBook(source.exercises, source.answers, source.pages, source.chapters, { book: source.manifest.id, title: source.manifest.title, version, answerPages: source.answerPages })
    .map((e) => e.alignmentRecovery ? { ...e, ...classifyAnswerType(e, source.answers) } : e)
}

/** A small, hash-checked overlay; page images and caches stay at the read-only
 * source. Recompute the overlay before it is used by a real blind request. */
export async function readAlignedBook(directory) {
  const manifest = await readJson(join(directory, 'manifest.json'))
  if (!manifest.realignment) {
    await verifyBook(directory)
    return { directory, manifest, exercises: await readJson(join(directory, 'exercises.json')), answers: await readJson(join(directory, 'answers.json')) }
  }
  const provenance = manifest.realignment, originalDirectory = resolve(provenance.sourceDirectory)
  if (originalDirectory === resolve(directory) || ![1, RECOVERY_VERSION].includes(provenance.version)) throw new Error('离线对齐来源或版本无效')
  if (await fileHash(join(originalDirectory, 'manifest.json')) !== provenance.sourceManifestSha256) throw new Error('原整书清单已变化')
  const source = await readRecoverySource(originalDirectory)
  if (source.manifest.id !== manifest.id) throw new Error('离线对齐书号不符')
  const files = manifest.files
  for (const name of ['exercises.json', 'answers.json', ...(files['geometry.json'] ? ['geometry.json'] : [])]) if (!files[name] || await fileHash(join(directory, name)) !== files[name]) throw new Error('离线对齐文件哈希不符')
  const exercises = await readJson(join(directory, 'exercises.json')), answers = await readJson(join(directory, 'answers.json'))
  const geometry = files['geometry.json'] ? await readJson(join(directory, 'geometry.json')) : null
  if (geometry && provenance.version !== RECOVERY_VERSION) throw new Error('旧版对齐不能使用补充坐标')
  if (JSON.stringify(exercises) !== JSON.stringify(recoveredExercises(source, { version: provenance.version, geometry })) || JSON.stringify(answers) !== JSON.stringify(source.answers)) throw new Error('离线对齐回算不一致')
  if (manifest.fingerprint !== digest(JSON.stringify({ provenance, files }))) throw new Error('离线对齐指纹不符')
  return { directory: originalDirectory, manifest, exercises, answers }
}

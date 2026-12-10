// 书库 in the learning-record backup (learnFolder.mjs exports, learnRestore.mjs restores).
// The backup zip keeps its one top folder (the learn folder); the imported books ride inside it as
// <learn>/.parcours-library/books/, a copy of the books folder with only what a book is made of:
//   book-<id>.json, book-<id>.processed.json, book-<id>.status.json and ocr/book-<id>/ (an unfinished scan).
// Left out: .trash (最近删除), cache/ (model answers, rebuilt on demand), temporary files and anything
// that is not a plain file or folder (links are never followed). A backup without this folder (made
// before 书库 was backed up) restores the learn folder alone and leaves 书库 as it is.
import { existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const LIBRARY_IN_BACKUP = '.parcours-library'
/**
 * OCR 校对 (content/overrides/, examples.mjs) rides the same way, as <learn>/.parcours-content-overrides/:
 * a copy of that folder (plain files and folders). A backup without it leaves the corrections as they are.
 */
export const OVERRIDES_IN_BACKUP = '.parcours-content-overrides'
export const BOOKS_IN_BACKUP = 'books'
const BOOK_FILE = /^book-[a-f0-9]{16}(?:\.processed|\.status)?\.json$/u
const BOOK_RECORD = /^book-[a-f0-9]{16}\.json$/u
const BOOK_ID = /^book-[a-f0-9]{16}$/u

/** Whether a folder holds anything at all (false when it is missing or is not a folder). */
export async function hasEntries(directory) {
  if (!directory || !(await lstat(directory).catch(() => undefined))?.isDirectory()) return false
  return (await readdir(directory)).length > 0
}

/** Books on the shelf (not in 最近删除) in a books folder; 0 if there is none. */
export async function countBooks(directory) {
  if (!directory) return 0
  const names = await readdir(directory).catch(() => [])
  return names.filter((name) => BOOK_RECORD.test(name)).length
}

/** Plain files and folders only, nothing followed: a link anywhere is skipped. */
export async function copyTree(from, to) {
  await mkdir(to, { recursive: true, mode: 0o700 })
  for (const name of await readdir(from)) {
    const source = join(from, name), info = await lstat(source)
    if (info.isDirectory()) await copyTree(source, join(to, name))
    else if (info.isFile()) await copyFile(source, join(to, name))
  }
}

/** Copy the books folder's books into `target` (created). Returns how many books were copied. */
export async function copyLibrary(directory, target) {
  await mkdir(target, { recursive: true, mode: 0o700 })
  if (!directory || !existsSync(directory) || !(await lstat(directory)).isDirectory()) return 0
  let books = 0
  for (const name of await readdir(directory)) {
    if (!BOOK_FILE.test(name)) continue
    const source = join(directory, name), info = await lstat(source)
    if (!info.isFile()) continue
    await copyFile(source, join(target, name))
    if (BOOK_RECORD.test(name)) books++
  }
  const ocr = join(directory, 'ocr')
  if ((await lstat(ocr).catch(() => undefined))?.isDirectory()) {
    for (const name of await readdir(ocr)) {
      const source = join(ocr, name)
      if (BOOK_ID.test(name) && (await lstat(source)).isDirectory()) await copyTree(source, join(target, 'ocr', name))
    }
  }
  return books
}

/**
 * Whether the books folder is reached through a link (the folder itself or its library folder), as in
 * an older trial profile that linked the real library: a restore then leaves 书库 alone, so nothing
 * outside this profile's own folders is moved.
 */
export async function libraryLinked(directory) {
  for (const path of [directory, dirname(directory)]) {
    if ((await lstat(path).catch(() => undefined))?.isSymbolicLink()) return true
  }
  return false
}

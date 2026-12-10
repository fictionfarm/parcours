import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { ensureDirectory } from './safeFiles.mjs'
import { join, resolve } from 'node:path'
import { conservativeFrhelperEntry, EDITABLE_FIELDS, mergeWord, parseFrhelperCsv, validateWordInput, validateWordRecord, WordError } from '../src/learn/words.mjs'

import { organizeFrhelperBatch, FRHELPER_BATCH_SIZE } from './frhelperOrganize.mjs'
import { friendlyReadingError, ReadingProviderError } from './readingProvider.mjs'
import { mergeFrhelperRow } from './frhelperMerge.mjs'

// Serialize all read-modify-write operations, including multiple store handles.
const queues = new Map()
export function createWordsStore(directory) {
  const path = join(resolve(directory), 'words.json')
  async function words() {
    let raw
    try { raw = await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return []; throw error }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new WordError('词库文件格式无效，未修改原文件。', 500)
    return parsed.map(validateWordRecord)
  }
  function mutate(change, signal) {
    const next = (queues.get(path) ?? Promise.resolve()).then(async () => {
      signal?.throwIfAborted()
      const entries = await words()
      signal?.throwIfAborted()
      const result = change(entries)
      await ensureDirectory(directory)
      const temporary = `${path}.${randomUUID()}.tmp`
      try {
        signal?.throwIfAborted()
        await writeFile(temporary, JSON.stringify(entries, null, 2))
        signal?.throwIfAborted()
        await rename(temporary, path)
      }
      finally { await rm(temporary, { force: true }) }
      return result
    })
    const settled = next.catch(() => {})
    queues.set(path, settled)
    void settled.then(() => { if (queues.get(path) === settled) queues.delete(path) })
    return next
  }
  function upsert(entries, input, at) {
    const index = entries.findIndex((word) => word.lemma === input.lemma)
    const word = index < 0 ? validateWordRecord({ ...input, id: randomUUID(), createdAt: at, updatedAt: at }) : mergeWord(entries[index], input, at)
    if (index < 0) entries.push(word); else entries[index] = word
    return { word, added: index < 0 }
  }
  return {
    words,
    addWord: (payload) => mutate((entries) => upsert(entries, validateWordInput(payload), new Date().toISOString()).word),
    patchWord: (id, payload) => mutate((entries) => {
      const index = entries.findIndex((word) => word.id === id)
      if (index < 0) throw new WordError('词条不存在。', 404)
      const patch = validateWordInput(payload, { partial: true })
      if (patch.lemma && entries.some((word) => word.id !== id && word.lemma === patch.lemma)) throw new WordError('这个原形已在词库中。', 409)
      entries[index] = validateWordRecord({ ...entries[index], ...patch,
        editedFields: [...new Set([...(entries[index].editedFields ?? []), ...EDITABLE_FIELDS.filter((field) => payload[field] !== undefined)])], updatedAt: new Date().toISOString() })
      return entries[index]
    }),
    deleteWord: (id) => mutate((entries) => {
      const index = entries.findIndex((word) => word.id === id)
      if (index < 0) throw new WordError('词条不存在。', 404)
      entries.splice(index, 1)
      return { deleted: true }
    }),
    async importFrhelper(csv, { signal, onProgress, batches, organize = organizeFrhelperBatch } = {}) {
      signal?.throwIfAborted()
      const at = new Date().toISOString()
      const parsed = parseFrhelperCsv(csv, at)
      const totalBatches = Math.ceil(parsed.rows.length / FRHELPER_BATCH_SIZE)
      if (batches !== undefined && (!Array.isArray(batches) || batches.some((batch) => !Number.isInteger(batch) || batch < 1 || batch > totalBatches))) throw new WordError('重试批次无效。')
      const selected = batches === undefined ? Array.from({ length: totalBatches }, (_, index) => index + 1) : [...new Set(batches)].sort((a, b) => a - b)
      const report = { added: 0, merged: 0, skipped: batches === undefined ? parsed.skipped : 0, fallback: 0, totalBatches, completedBatches: [], failedBatches: [] }
      const progress = (batch, phase) => onProgress?.({ batch, totalBatches, phase, report: structuredClone(report) })
      progress(0, 'preparing')
      for (const batch of selected) {
        signal?.throwIfAborted()
        const rows = parsed.rows.slice((batch - 1) * FRHELPER_BATCH_SIZE, batch * FRHELPER_BATCH_SIZE)
        progress(batch, 'organizing')
        signal?.throwIfAborted()
        let organized, reason = ''
        try { organized = await organize(rows, { signal, at }) }
        catch (error) {
          signal?.throwIfAborted()
          reason = error instanceof ReadingProviderError ? error.message : friendlyReadingError(error)
          organized = rows.map(() => null)
        }
        signal?.throwIfAborted()
        if (!Array.isArray(organized) || organized.length !== rows.length) { organized = rows.map(() => null); reason = 'DeepSeek 返回的词条数量不一致。' }
        const batchReport = await mutate((entries) => {
          const result = { added: 0, merged: 0, skipped: 0, fallback: 0, issues: 0 }
          for (let index = 0; index < rows.length; index++) {
            const quality = organized[index] ? 'ai' : 'fallback'
            const input = organized[index] ?? conservativeFrhelperEntry(rows[index], at)
            if (quality === 'fallback') { result.fallback++; result.issues++ }
            try {
              const changed = mergeFrhelperRow(entries, rows[index], input, quality, at)
              entries.splice(0, entries.length, ...changed.entries)
              result[changed.added ? 'added' : 'merged']++
            } catch (error) {
              if (!(error instanceof WordError)) throw error
              result.skipped++; result.issues++; reason = error.message
            }
          }
          return result
        }, signal)
        for (const field of ['added', 'merged', 'skipped', 'fallback']) report[field] += batchReport[field]
        report.completedBatches.push(batch)
        if (batchReport.issues) report.failedBatches.push({ batch, count: batchReport.issues, reason: reason || '部分整理结果不合格，已用保守解析保存。' })
        progress(batch, 'saved')
      }
      return report
    },
  }
}

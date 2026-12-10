import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { cahiersRefreshErrorMessage, refreshCahiersIndex } from './cahiersIndex.mjs'

let running

/**
 * Runs the index refresh off the main thread. Rendering and OCR of a scanned
 * issue take minutes of synchronous work, which would otherwise keep the
 * server from answering the app's startup health check.
 */
export function refreshCahiersIndexInWorker({ root, roots = [root], indexPath, knownIndexPaths = [] }) {
  running ??= new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { roots, indexPath, knownIndexPaths } })
    worker.once('message', (reply) => (reply?.ok ? resolve(reply.result) : reject(new Error(reply?.error ?? '电影手册索引更新失败。'))))
    // The raw error, with its paths, stays in the server log; the app gets a plain sentence.
    worker.once('error', (error) => { console.error('Cahiers index refresh failed:', error); reject(new Error(cahiersRefreshErrorMessage(error))) })
    worker.once('exit', (code) => { if (code !== 0) reject(new Error(`杂志索引更新意外中止（${code}）。`)) })
  }).finally(() => { running = undefined })
  return running
}

if (!isMainThread && parentPort && workerData?.indexPath) {
  try {
    parentPort.postMessage({ ok: true, result: await refreshCahiersIndex(workerData) })
  } catch (error) {
    console.error('Cahiers index refresh failed:', error)
    parentPort.postMessage({ ok: false, error: cahiersRefreshErrorMessage(error) })
  }
}

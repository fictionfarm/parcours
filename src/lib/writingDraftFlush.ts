let activeWriter: (() => Promise<void>) | undefined
const detachedWriters = new Set<() => Promise<void>>()

export function registerWritingDraftFlush(flush: () => Promise<void>): () => void {
  activeWriter = flush
  return () => {
    if (activeWriter === flush) activeWriter = undefined
    // Route changes can unmount the editor while its last IndexedDB write is
    // still in flight. Keep that writer visible to backup/quit until it settles.
    detachedWriters.add(flush)
    void flush().then(() => detachedWriters.delete(flush), () => undefined)
  }
}

export async function flushWritingDraftWrites(): Promise<void> {
  let writer: typeof activeWriter
  do {
    writer = activeWriter
    await Promise.all([...new Set([...detachedWriters, ...(writer ? [writer] : [])])].map(async (flush) => {
      await flush()
      detachedWriters.delete(flush)
    }))
  } while (writer !== activeWriter || detachedWriters.size > 0)
}

import { isAbsolute } from 'node:path'
import { extractCahiersArticleLayout, readCahiersPdfIdentity, renderCahiersPage } from './cahiers-pdf-core.mjs'

// This entry point has no HTTP interface. Paths/articles come only from the
// parent's existing local index and source-identity checks, never from a URL.
if (!process.send) throw new Error('原刊读取进程需要本机父进程。')
// No writes need flushing. process.exit() can wait for blocked libuv file
// workers; a lost parent must not leave this read-only process behind.
process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'))
process.on('message', async (message) => {
  const id = message?.id
  if (!Number.isSafeInteger(id)) return
  try {
    const { operation, path, article, pageNumber, targetWidth } = message
    if (typeof path !== 'string' || !isAbsolute(path) || !/\.pdf$/iu.test(path)) throw new Error('原刊文件路径无效。')
    let result
    if (operation === 'identity') result = await readCahiersPdfIdentity(path)
    else if (operation === 'extract') {
      if (!Array.isArray(article?.pages) || !article.pages.length || article.pages.some((page) => !Number.isInteger(page) || page < 1)) throw new Error('原刊页码无效。')
      result = await extractCahiersArticleLayout(path, article)
    } else if (operation === 'render') {
      if (!Number.isInteger(pageNumber) || pageNumber < 1 || !Number.isInteger(targetWidth) || targetWidth < 320 || targetWidth > 1600) throw new Error('原刊图像参数无效。')
      result = await renderCahiersPage(path, pageNumber, targetWidth)
    } else throw new Error('原刊读取操作无效。')
    if (process.connected) process.send({ id, ok: true, result })
  } catch (error) {
    if (process.connected) process.send({ id, ok: false, error: { code: error?.code, message: error?.message || '原刊读取失败。' } })
  }
})

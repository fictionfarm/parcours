import { pipeline } from 'node:stream/promises'

/** Pipes a file stream into an HTTP response. A read error (evicted iCloud file, EIO) or a client
 * that goes away ends both sides and closes the file descriptor instead of crashing the server. */
export function pipeToResponse(source, response, { log = console.error } = {}) {
  return pipeline(source, response).catch((error) => {
    source.destroy()
    if (!response.destroyed) response.destroy()
    if (error?.code !== 'ERR_STREAM_PREMATURE_CLOSE') log(`Parcours 文件传输中断：${error?.code ?? error?.message ?? error}`)
  })
}

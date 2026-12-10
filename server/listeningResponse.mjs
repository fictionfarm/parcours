// Reuse the app's POST/NDJSON convention; no polling or extra connection.
export async function listeningResponse(request, response, run, { detached = false } = {}) {
  const controller = new AbortController()
  let disconnected = false
  const cancel = () => { disconnected = true; if (!detached && !response.writableEnded) controller.abort() }
  response.once('close', cancel)
  const streaming = request.headers.accept?.includes('application/x-ndjson')
  const send = (event) => { if (!disconnected && !controller.signal.aborted) response.write(`${JSON.stringify(event)}\n`) }
  if (streaming) response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
  try {
    const result = await run({ signal: controller.signal, onProgress: streaming ? (progress) => send({ type: 'progress', progress }) : undefined })
    if (!disconnected && !controller.signal.aborted) {
      if (streaming) { send({ type: 'result', result }); response.end() }
      else { response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(result)) }
    }
  } catch (error) {
    if (!disconnected && !controller.signal.aborted) {
      if (streaming) { send({ type: 'error', error: error instanceof Error ? error.message : '题目没有准备好，请重试。' }); response.end() }
      else throw error
    }
  } finally { response.off('close', cancel) }
}

import { requestDeepSeekJson as runValidatedTask } from './deepseek.mjs'
import { createGenerationConnection, generationServiceOf } from './generationProvider.mjs'
import { createLearnStore, learnDirectory } from './learn.mjs'

// Reuse the teaching validation/repair pipeline with the transport of the service chosen in 设置
// (Codex unless changed). On Codex, legacy DeepSeek credentials and HTTP functions are never used.
// On DeepSeek, drafting uses the drafting model and review the checking model, never the same one.
export async function requestCodexJson(task, input, effort, options = {}) {
  const service = options.service ?? generationServiceOf(await createLearnStore(options.directory ?? learnDirectory()).settings())
  const generation = await createGenerationConnection({ service, effort, signal: options.signal }, options.generationDeps)
  const provider = generation.connection
  try {
    return await runValidatedTask(task, input, generation.model, { ...options, provider })
  } catch (error) {
    // Cancellation reasons retain their identity, including DOMException's
    // read-only message. Translate only an ordinary writable Error message.
    if (generation.source === 'codex' && error !== options.signal?.reason && !['AbortError', 'TimeoutError'].includes(error?.name) && error instanceof Error) {
      const message = Object.getOwnPropertyDescriptor(error, 'message')
      if (message?.writable && typeof message.value === 'string' && message.value.includes('DeepSeek')) error.message = message.value.replaceAll('DeepSeek', 'Codex')
    }
    throw error
  }
}

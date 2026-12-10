import { describe, expect, it } from 'vitest'
import { ClaudeError } from './claude.mjs'
import { errorStatus } from './errorStatus.mjs'
import { GenerationProviderError } from './generationProvider.mjs'

class OwnError extends Error { constructor(message, statusCode) { super(message); this.statusCode = statusCode } }

describe('status of an error at the server\'s last catch', () => {
  it('uses the AI services\' own status codes instead of guessing from the text', () => {
    // These messages would have been guessed as 422 (« 无效 ») or 404 (« 没有找到 »).
    expect(errorStatus(new ClaudeError('Claude 密钥无效，请在设置中移除后重新粘贴。', 401))).toBe(401)
    expect(errorStatus(new ClaudeError('Claude 请求过于频繁，请稍后重试。', 429))).toBe(429)
    expect(errorStatus(new GenerationProviderError('没有找到 DeepSeek 密钥，暂时不能用 DeepSeek 出题。', 'deepseek', 503))).toBe(503)
    expect(errorStatus(new GenerationProviderError('DeepSeek 等了 10 分钟还没返回完，本次已停止。', 'deepseek', 504))).toBe(504)
  })
  it('keeps the types index.mjs names, and falls back to the message for anything else', () => {
    expect(errorStatus(new OwnError('无效', 418), [OwnError])).toBe(418)
    expect(errorStatus(new OwnError('x', undefined), [OwnError])).toBe(500)
    expect(errorStatus(new Error('尚未配置'))).toBe(409)
    expect(errorStatus(new Error('没有找到这本书'))).toBe(404)
    expect(errorStatus(new Error('参数无效'))).toBe(422)
    expect(errorStatus(new Error('崩了'))).toBe(500)
    expect(errorStatus('not an error')).toBe(500)
  })
})

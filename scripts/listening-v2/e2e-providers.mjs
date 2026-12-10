export * from '../../server/codex.mjs'
export * from '../../server/readingProvider.mjs'
export const createCodexConnection = () => { throw new Error('自编验收禁止真实 Codex 请求') }
export const createReadingConnection = () => { throw new Error('自编验收禁止真实 DeepSeek 请求') }

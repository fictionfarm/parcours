import { describe, expect, it } from 'vitest'
import { serverOptions } from './cli.mjs'

describe('local server command-line options', () => {
  it('prefers explicit command-line host and port', () => {
    expect(serverOptions(['node', 'server/index.mjs', '--host', '::1', '--port', '4173'], { HOST: '127.0.0.1', PORT: '5173' }))
      .toEqual({ host: '::1', port: 4173 })
  })

  it('supports equals syntax and environment fallback', () => {
    expect(serverOptions(['node', 'server/index.mjs', '--port=4180', '--host=localhost'], {})).toEqual({ host: 'localhost', port: 4180 })
    expect(serverOptions(['node', 'server/index.mjs'], { HOST: '127.0.0.1', PORT: '5190' })).toEqual({ host: '127.0.0.1', port: 5190 })
    expect(serverOptions(['node', 'server/index.mjs'], {})).toEqual({ host: '127.0.0.1', port: 5173 })
  })

  it('refuses to listen on anything but this Mac', () => {
    for (const host of ['0.0.0.0', '::', '192.168.1.20', '10.0.0.2', 'example.com', '127.0.0.1.evil.com', '127.0.0.256', '', '[::1]', '127.00.0.1', '127.0.0.01', '127.0.0.2', '0:0:0:0:0:0:0:1']) {
      expect(() => serverOptions(['node', 'server/index.mjs', '--host', host], {}), host).toThrow(/host/)
    }
    expect(() => serverOptions(['node', 'server/index.mjs'], { HOST: '0.0.0.0' })).toThrow(/本机地址/)
    for (const host of ['127.0.0.1', '::1', 'localhost']) {
      expect(serverOptions(['node', 'server/index.mjs', '--host', host], {}).host).toBe(host)
    }
    expect(serverOptions(['node', 'server/index.mjs', '--host', 'LOCALHOST'], {}).host).toBe('localhost')
    expect(() => serverOptions(['node', 'server/index.mjs', '--host', '[::1]'], {})).toThrow(/不带方括号/)
  })

  it('rejects invalid host and port values', () => {
    expect(() => serverOptions(['node', 'server/index.mjs', '--host', ' '], {})).toThrow(/host/)
    expect(() => serverOptions(['node', 'server/index.mjs', '--port', '0'], {})).toThrow(/port/)
    expect(() => serverOptions(['node', 'server/index.mjs', '--port', 'abc'], {})).toThrow(/port/)
  })
})

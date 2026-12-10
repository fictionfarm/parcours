/** Collects raw request bytes and decodes once, so a multi-byte UTF-8 character split across
 * network chunks (é, «, 中) is never turned into U+FFFD. `tooLarge` builds the caller's own error. */
export async function readBodyBytes(request, limit, tooLarge = () => new Error('请求内容过大。')) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += bytes.length
    if (size > limit) throw tooLarge()
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

export async function readBodyText(request, limit, tooLarge) {
  return (await readBodyBytes(request, limit, tooLarge)).toString('utf8')
}

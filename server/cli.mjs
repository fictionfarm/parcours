function optionValue(argv, name) {
  const exactIndex = argv.indexOf(name)
  if (exactIndex >= 0) return argv[exactIndex + 1]
  const prefix = `${name}=`
  return argv.find((item) => item.startsWith(prefix))?.slice(prefix.length)
}

/** The only hosts the server listens on, exactly as server.listen takes them (::1 without brackets). */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost'])
export const isLoopbackHost = (host) => LOOPBACK_HOSTS.has(String(host).trim().toLowerCase())

export function serverOptions(argv = process.argv, env = process.env) {
  const host = String(optionValue(argv, '--host') ?? env.HOST ?? '127.0.0.1').trim()
  const port = Number(optionValue(argv, '--port') ?? env.PORT ?? 5173)
  if (!host) throw new Error('服务 host 不能为空。')
  // Parcours has no sign-in: anything but this Mac's own address would open the learner's records to the network.
  if (!isLoopbackHost(host)) throw new Error(`服务 host 只能是本机地址（127.0.0.1、::1 或 localhost），不能是 ${host}：Parcours 不对局域网开放（IPv6 写 ::1，不带方括号）。`)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('服务 port 必须是 1–65535 的整数。')
  return { host: host.toLowerCase(), port }
}

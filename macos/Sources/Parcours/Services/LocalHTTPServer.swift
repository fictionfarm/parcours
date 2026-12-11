import Darwin
import Foundation

final class LocalHTTPServer: @unchecked Sendable {
  static let preferredPort: UInt16 = AppPorts.production.sync
  static let maxRequestSize = HTTPParser.maxHeaderSize + HTTPParser.maxBodySize
  /// Per recv/send call: loopback traffic from the page never stalls this long.
  static let socketTimeout: TimeInterval = 15
  /// A whole request must arrive within this, so a peer dripping bytes cannot hold a thread.
  static let requestDeadline: TimeInterval = 60

  let port: UInt16
  private let allowedFeaturePort: UInt16
  private let webRoot: URL
  private let store: SyncStore
  private let authorizationToken: String
  private let acceptQueue = DispatchQueue(label: "com.xiu.parcours.http.accept", qos: .userInitiated)
  private let clientQueue = DispatchQueue(label: "com.xiu.parcours.http.clients", qos: .utility, attributes: .concurrent)
  private let descriptorLock = NSLock()
  private var serverDescriptor: Int32 = -1

  init(
    webRoot: URL,
    authorizationToken: String,
    port: UInt16 = LocalHTTPServer.preferredPort,
    allowedFeaturePort: UInt16 = FeatureServer.preferredPort,
    store: SyncStore? = nil
  ) throws {
    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: webRoot.path, isDirectory: &isDirectory), isDirectory.boolValue else {
      throw ServerError.socket("Web 资源不存在：\(webRoot.path)")
    }
    self.webRoot = webRoot.standardizedFileURL
    self.port = port
    self.allowedFeaturePort = allowedFeaturePort
    guard authorizationToken.count >= 32 else {
      throw ServerError.socket("同步授权令牌无效。")
    }
    self.authorizationToken = authorizationToken
    let dataDirectory = ProcessInfo.processInfo.environment["PARCOURS_DATA_DIR"]
      .map { URL(fileURLWithPath: $0, isDirectory: true) }
    self.store = try store ?? SyncStore(baseDirectory: dataDirectory)
  }

  deinit { stop() }

  func start() throws {
    let descriptor = Darwin.socket(AF_INET, SOCK_STREAM, 0)
    guard descriptor >= 0 else { throw ServerError.socket(lastSocketError("无法创建本机端口")) }

    var reuse: Int32 = 1
    guard setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size)) == 0 else {
      Darwin.close(descriptor)
      throw ServerError.socket(lastSocketError("无法配置本机端口"))
    }

    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_port = in_port_t(port).bigEndian
    address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

    let bindResult = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    guard bindResult == 0 else {
      Darwin.close(descriptor)
      throw ServerError.socket(lastSocketError("无法绑定 127.0.0.1:\(port)"))
    }
    guard Darwin.listen(descriptor, 32) == 0 else {
      Darwin.close(descriptor)
      throw ServerError.socket(lastSocketError("无法监听本机端口"))
    }

    descriptorLock.lock()
    serverDescriptor = descriptor
    descriptorLock.unlock()
    acceptQueue.async { [weak self] in self?.acceptConnections(on: descriptor) }
  }

  func stop() {
    descriptorLock.lock()
    let descriptor = serverDescriptor
    serverDescriptor = -1
    descriptorLock.unlock()
    guard descriptor >= 0 else { return }
    Darwin.shutdown(descriptor, SHUT_RDWR)
    Darwin.close(descriptor)
  }

  private func acceptConnections(on descriptor: Int32) {
    while true {
      var address = sockaddr()
      var length = socklen_t(MemoryLayout<sockaddr>.size)
      let client = Darwin.accept(descriptor, &address, &length)
      if client < 0 {
        if errno == EINTR { continue }
        break
      }
      clientQueue.async { [weak self] in self?.handleClient(client) }
    }
  }

  private func handleClient(_ descriptor: Int32) {
    defer {
      Darwin.shutdown(descriptor, SHUT_RDWR)
      Darwin.close(descriptor)
    }
    Self.applyTimeouts(to: descriptor, seconds: Self.socketTimeout)

    do {
      let request = try readRequest(from: descriptor)
      let response = route(request)
      try send(response.serialized(includeBody: request.method != "HEAD"), to: descriptor)
    } catch let error as ServerError {
      let response = HTTPResponse.text(status: 400, reason: "Bad Request", message: error.localizedDescription)
      try? send(response.serialized(), to: descriptor)
    } catch {
      let response = HTTPResponse.text(status: 500, reason: "Internal Server Error", message: "本机服务发生错误。")
      try? send(response.serialized(), to: descriptor)
    }
  }

  private func readRequest(from descriptor: Int32) throws -> HTTPRequest {
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 16_384)
    let deadline = Date().addingTimeInterval(Self.requestDeadline)
    while data.count <= Self.maxRequestSize {
      guard Date() < deadline else { throw ServerError.badRequest("请求超时。") }
      let count = Darwin.recv(descriptor, &buffer, buffer.count, 0)
      if count == 0 { break }
      if count < 0 {
        if errno == EINTR { continue }
        if errno == EAGAIN || errno == EWOULDBLOCK { throw ServerError.badRequest("请求超时。") }
        throw ServerError.socket(lastSocketError("读取请求失败"))
      }
      data.append(contentsOf: buffer.prefix(count))
      if let expected = try HTTPParser.expectedLength(in: data), data.count >= expected {
        return try HTTPParser.parse(data)
      }
    }
    if data.count > Self.maxRequestSize { throw ServerError.badRequest("同步档案超过 32 MB 限制。") }
    return try HTTPParser.parse(data)
  }

  private func route(_ request: HTTPRequest) -> HTTPResponse {
    if request.path.hasPrefix("/api/") {
      guard Self.isAllowedOrigin(request.origin, featurePort: allowedFeaturePort, syncPort: port) else {
        return HTTPResponse.text(status: 403, reason: "Forbidden", message: "只允许 Parcours 本机页面访问同步服务。")
      }
      guard request.method == "OPTIONS" || Self.hasValidAuthorization(request, token: authorizationToken) else {
        return withCORS(
          HTTPResponse.text(status: 401, reason: "Unauthorized", message: "同步授权已失效，请重新载入 Parcours Mac。"),
          origin: request.origin
        )
      }
      return withCORS(routeAPI(request), origin: request.origin)
    }
    guard request.method == "GET" || request.method == "HEAD" else {
      return HTTPResponse.text(status: 405, reason: "Method Not Allowed", message: "不支持此请求方法。")
    }
    return serveStatic(path: request.path)
  }

  private func routeAPI(_ request: HTTPRequest) -> HTTPResponse {
    if request.method == "OPTIONS" {
      return HTTPResponse(status: 204, reason: "No Content", headers: [
        "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
        "Access-Control-Allow-Headers": "Accept, Content-Type, X-Parcours-Sync-Token",
        "Access-Control-Max-Age": "600",
      ], body: Data())
    }
    if request.path == "/api/health", request.method == "GET" {
      return .json(data: Data("{\"status\":\"ok\"}".utf8))
    }
    guard request.path == "/api/sync/state" else {
      return .text(status: 404, reason: "Not Found", message: "接口不存在。")
    }
    if request.method == "GET" {
      guard let state = store.read() else {
        return HTTPResponse(status: 204, reason: "No Content", headers: ["Cache-Control": "no-store"], body: Data())
      }
      return .json(data: state)
    }
    if request.method == "PUT" {
      do {
        switch try store.write(requestData: request.body) {
        case .written(let state):
          return .json(data: state)
        case .conflict(let state):
          return state.map { .json(status: 409, reason: "Conflict", data: $0) }
            ?? .text(status: 409, reason: "Conflict", message: "同步修订已变化，请重试。")
        }
      } catch {
        return .text(status: 422, reason: "Unprocessable Content", message: error.localizedDescription)
      }
    }
    return .text(status: 405, reason: "Method Not Allowed", message: "同步接口只接受 GET 与 PUT。")
  }

  private func serveStatic(path rawPath: String) -> HTTPResponse {
    let decoded = rawPath.removingPercentEncoding ?? rawPath
    guard !decoded.contains("..") else {
      return .text(status: 400, reason: "Bad Request", message: "路径无效。")
    }
    let relative = decoded == "/" ? "index.html" : String(decoded.drop(while: { $0 == "/" }))
    let candidate = webRoot.appendingPathComponent(relative).standardizedFileURL
    let rootPrefix = webRoot.path.hasSuffix("/") ? webRoot.path : webRoot.path + "/"
    guard candidate.path.hasPrefix(rootPrefix), FileManager.default.fileExists(atPath: candidate.path),
          let data = try? Data(contentsOf: candidate) else {
      return .text(status: 404, reason: "Not Found", message: "资源不存在。")
    }
    return HTTPResponse(status: 200, reason: "OK", headers: [
      "Content-Type": mimeType(for: candidate.pathExtension),
      "Cache-Control": relative == "index.html" ? "no-store" : "no-cache",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' http://127.0.0.1:\(port) http://127.0.0.1:\(allowedFeaturePort) wss://generativelanguage.googleapis.com; media-src 'self' http://127.0.0.1:\(allowedFeaturePort); worker-src 'self' blob:; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
    ], body: data)
  }

  /// SO_RCVTIMEO / SO_SNDTIMEO: a blocked recv or send returns EAGAIN after `seconds`.
  @discardableResult
  static func applyTimeouts(to descriptor: Int32, seconds: TimeInterval) -> Bool {
    var timeout = timeval(tv_sec: Int(seconds), tv_usec: Int32((seconds - floor(seconds)) * 1_000_000))
    let size = socklen_t(MemoryLayout<timeval>.size)
    let receive = setsockopt(descriptor, SOL_SOCKET, SO_RCVTIMEO, &timeout, size) == 0
    let send = setsockopt(descriptor, SOL_SOCKET, SO_SNDTIMEO, &timeout, size) == 0
    return receive && send
  }

  static func isAllowedOrigin(_ origin: String?, featurePort: UInt16, syncPort: UInt16) -> Bool {
    guard let origin else { return true }
    guard let url = URL(string: origin), url.scheme == "http" else { return false }
    guard url.host == "127.0.0.1" else { return false }
    return url.port == Int(featurePort) || url.port == Int(syncPort)
  }

  static func hasValidAuthorization(_ request: HTTPRequest, token: String) -> Bool {
    request.headers["x-parcours-sync-token"] == token
  }

  private func withCORS(_ response: HTTPResponse, origin: String?) -> HTTPResponse {
    var response = response
    response.headers["Access-Control-Allow-Origin"] = origin ?? "http://127.0.0.1:\(port)"
    response.headers["Vary"] = "Origin"
    response.headers["Cache-Control"] = "no-store"
    return response
  }

  private func mimeType(for extensionName: String) -> String {
    switch extensionName.lowercased() {
    case "html": "text/html; charset=utf-8"
    case "js": "text/javascript; charset=utf-8"
    case "css": "text/css; charset=utf-8"
    case "json": "application/json; charset=utf-8"
    case "png": "image/png"
    case "jpg", "jpeg": "image/jpeg"
    case "svg": "image/svg+xml"
    case "webp": "image/webp"
    case "woff2": "font/woff2"
    case "woff": "font/woff"
    case "ico": "image/x-icon"
    case "map": "application/json"
    default: "application/octet-stream"
    }
  }

  private func send(_ data: Data, to descriptor: Int32) throws {
    try data.withUnsafeBytes { rawBuffer in
      guard let base = rawBuffer.baseAddress else { return }
      var sent = 0
      while sent < rawBuffer.count {
        let count = Darwin.send(descriptor, base.advanced(by: sent), rawBuffer.count - sent, MSG_NOSIGNAL)
        if count < 0 {
          if errno == EINTR { continue }
          throw ServerError.socket(lastSocketError("发送响应失败"))
        }
        sent += count
      }
    }
  }

  private func lastSocketError(_ prefix: String) -> String {
    "\(prefix)：\(String(cString: strerror(errno)))"
  }
}

import Foundation

struct HTTPRequest {
  let method: String
  let target: String
  let headers: [String: String]
  let body: Data

  var path: String {
    target.split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"
  }

  var origin: String? { headers["origin"] }
}

struct HTTPResponse {
  let status: Int
  let reason: String
  var headers: [String: String]
  var body: Data

  static func json(status: Int = 200, reason: String = "OK", data: Data) -> HTTPResponse {
    HTTPResponse(status: status, reason: reason, headers: ["Content-Type": "application/json; charset=utf-8"], body: data)
  }

  static func text(status: Int, reason: String, message: String) -> HTTPResponse {
    HTTPResponse(status: status, reason: reason, headers: ["Content-Type": "text/plain; charset=utf-8"], body: Data(message.utf8))
  }

  func serialized(includeBody: Bool = true) -> Data {
    var resolvedHeaders = headers
    resolvedHeaders["Content-Length"] = String(body.count)
    resolvedHeaders["Connection"] = "close"
    resolvedHeaders["X-Content-Type-Options"] = "nosniff"

    var head = "HTTP/1.1 \(status) \(reason)\r\n"
    for (name, value) in resolvedHeaders.sorted(by: { $0.key < $1.key }) {
      head += "\(name): \(value)\r\n"
    }
    head += "\r\n"

    var data = Data(head.utf8)
    if includeBody { data.append(body) }
    return data
  }
}

enum HTTPParser {
  static let headerTerminator = Data("\r\n\r\n".utf8)
  /// The largest body the sync service accepts: the whole archive in one PUT. It is the 32 MB cap
  /// LocalHTTPServer already applied to a whole request (maxRequestSize) and names in its error.
  static let maxBodySize = 32 * 1_024 * 1_024
  /// Request line plus headers; the page sends a handful of short headers.
  static let maxHeaderSize = 64 * 1_024

  static func expectedLength(in data: Data) throws -> Int? {
    guard let range = data.range(of: headerTerminator) else {
      if data.count > maxHeaderSize { throw ServerError.badRequest("请求头过大。") }
      return nil
    }
    guard range.lowerBound <= maxHeaderSize else { throw ServerError.badRequest("请求头过大。") }
    guard let text = String(data: data[..<range.lowerBound], encoding: .utf8) else {
      throw ServerError.badRequest("请求头不是 UTF-8。")
    }
    let contentLength = try validContentLength(headerValue("content-length", in: text))
    return range.upperBound + contentLength
  }

  /// A missing header is 0; anything not a plain non-negative integer within `maxBodySize` is refused,
  /// so `header end + length` can never overflow.
  static func validContentLength(_ raw: String?) throws -> Int {
    guard let raw else { return 0 }
    guard !raw.isEmpty, raw.utf8.allSatisfy({ $0 >= 0x30 && $0 <= 0x39 }) else {
      throw ServerError.badRequest("Content-Length 无效。")
    }
    // Digits only: a nil here means the number does not even fit in Int, i.e. far over the limit.
    guard let value = Int(raw) else { throw ServerError.badRequest("同步档案超过 32 MB 限制。") }
    guard value <= maxBodySize else { throw ServerError.badRequest("同步档案超过 32 MB 限制。") }
    return value
  }

  static func parse(_ data: Data) throws -> HTTPRequest {
    guard let range = data.range(of: headerTerminator),
          let head = String(data: data[..<range.lowerBound], encoding: .utf8) else {
      throw ServerError.badRequest("请求不完整。")
    }
    let lines = head.components(separatedBy: "\r\n")
    guard let requestLine = lines.first else { throw ServerError.badRequest("缺少请求行。") }
    let parts = requestLine.split(separator: " ")
    guard parts.count == 3 else { throw ServerError.badRequest("请求行无效。") }

    var headers: [String: String] = [:]
    for line in lines.dropFirst() {
      guard let separator = line.firstIndex(of: ":") else { continue }
      let name = line[..<separator].trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      let value = line[line.index(after: separator)...].trimmingCharacters(in: .whitespacesAndNewlines)
      headers[name] = value
    }
    let contentLength = try validContentLength(headers["content-length"])
    let bodyStart = range.upperBound
    guard bodyStart + contentLength <= data.count else {
      throw ServerError.badRequest("请求正文不完整。")
    }
    return HTTPRequest(
      method: String(parts[0]).uppercased(),
      target: String(parts[1]),
      headers: headers,
      body: data.subdata(in: bodyStart..<(bodyStart + contentLength))
    )
  }

  private static func headerValue(_ name: String, in text: String) -> String? {
    for line in text.components(separatedBy: "\r\n").dropFirst() {
      guard let separator = line.firstIndex(of: ":") else { continue }
      if line[..<separator].trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == name {
        return line[line.index(after: separator)...].trimmingCharacters(in: .whitespacesAndNewlines)
      }
    }
    return nil
  }
}

enum ServerError: LocalizedError {
  case socket(String)
  case badRequest(String)
  case invalidSync(String)

  var errorDescription: String? {
    switch self {
    case .socket(let message), .badRequest(let message), .invalidSync(let message): message
    }
  }
}

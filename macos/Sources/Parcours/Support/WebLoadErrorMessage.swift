import Foundation

/// Turns a WKWebView navigation failure into the Chinese line shown under「无法显示学习空间」.
/// Common URL-loading errors get a plain explanation; anything else keeps the system text after「加载失败：」.
enum WebLoadErrorMessage {
  /// Cancelled navigations (a newer load replaced this one) are not failures; callers ignore them.
  static func isCancellation(_ error: Error) -> Bool {
    (error as NSError).code == NSURLErrorCancelled
  }

  static func describe(_ error: Error) -> String {
    let error = error as NSError
    return describe(domain: error.domain, code: error.code, systemDescription: error.localizedDescription)
  }

  static func describe(domain: String, code: Int, systemDescription: String) -> String {
    if domain == NSURLErrorDomain {
      switch code {
      case NSURLErrorTimedOut:
        return "本机服务没有在时限内回应。"
      case NSURLErrorCannotConnectToHost, NSURLErrorCannotFindHost:
        return "连不上本机服务。"
      case NSURLErrorNetworkConnectionLost:
        return "和本机服务的连接断了。"
      case NSURLErrorNotConnectedToInternet:
        return "没有网络连接。"
      default:
        break
      }
    }
    return "加载失败：\(systemDescription)"
  }
}

import Foundation
import Testing
@testable import Parcours

@Suite("WebLoadErrorMessage")
struct WebLoadErrorMessageTests {
  func message(_ code: Int, domain: String = NSURLErrorDomain, text: String = "The request timed out.") -> String {
    WebLoadErrorMessage.describe(NSError(domain: domain, code: code, userInfo: [NSLocalizedDescriptionKey: text]))
  }

  @Test
  func commonURLErrorsAreExplainedInChinese() {
    #expect(message(NSURLErrorTimedOut) == "本机服务没有在时限内回应。")
    #expect(message(NSURLErrorCannotConnectToHost) == "连不上本机服务。")
    #expect(message(NSURLErrorCannotFindHost) == "连不上本机服务。")
    #expect(message(NSURLErrorNetworkConnectionLost) == "和本机服务的连接断了。")
    #expect(message(NSURLErrorNotConnectedToInternet) == "没有网络连接。")
  }

  @Test
  func otherErrorsKeepTheSystemText() {
    #expect(message(NSURLErrorBadServerResponse, text: "bad response") == "加载失败：bad response")
    // Same code in another domain is not a URL-loading timeout.
    #expect(message(NSURLErrorTimedOut, domain: "WebKitErrorDomain", text: "Frame load interrupted") == "加载失败：Frame load interrupted")
  }

  @Test
  func cancellationIsIgnored() {
    #expect(WebLoadErrorMessage.isCancellation(NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled)))
    #expect(!WebLoadErrorMessage.isCancellation(NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)))
  }

  @Test
  func timeoutMessageMatchesTheHealthCheck() {
    // 0.12 + 40 × (0.6 + 0.25) = 34.12 s, rounded up.
    #expect(FeatureServer.HealthCheck.maximumWaitSeconds == 35)
    #expect(FeatureServerError.timedOut.errorDescription == "Parcours 的本机服务没有在 35 秒内启动。")
  }
}

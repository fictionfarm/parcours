import XCTest
@testable import Parcours

final class WebNavigationPolicyTests: XCTestCase {
  private let ports: Set<Int> = [43_811, 43_812]

  private func decide(_ raw: String?, mainFrame: Bool = true, clicked: Bool = false) -> WebNavigationPolicy.Decision {
    WebNavigationPolicy.decide(url: raw.flatMap(URL.init(string:)), targetsMainFrame: mainFrame, userClickedLink: clicked, localPorts: ports)
  }

  func testMainFrameStaysOnTheAppsOwnLoopbackPages() {
    XCTAssertEqual(decide("http://127.0.0.1:43812/?platform=macos"), .allow)
    XCTAssertEqual(decide("http://127.0.0.1:43812/#/settings", clicked: true), .allow)
    XCTAssertEqual(decide("http://127.0.0.1:5173/"), .cancel)
    XCTAssertEqual(decide("https://127.0.0.1:43812/"), .cancel)
    XCTAssertEqual(decide("http://localhost:43812/"), .cancel)
    XCTAssertEqual(decide(nil), .cancel)
  }

  func testScriptNavigationsAndRedirectsAwayAreCancelled() {
    XCTAssertEqual(decide("https://example.invalid/"), .cancel)
    XCTAssertEqual(decide("about:blank"), .cancel)
    XCTAssertEqual(decide("blob:http://127.0.0.1:43812/abc"), .cancel)
  }

  func testClickedOutsideLinksOpenOnlyForWebAndMail() {
    // The Google Drive sign-in link and the RFI programme page are clicked links like these.
    XCTAssertEqual(decide("https://accounts.google.com/o/oauth2/v2/auth?x=1", clicked: true), .openExternally)
    XCTAssertEqual(decide("http://www.rfi.fr/fr/podcasts", clicked: true), .openExternally)
    XCTAssertEqual(decide("mailto:someone@example.invalid", clicked: true), .openExternally)
    XCTAssertEqual(decide("file:///etc/hosts", clicked: true), .cancel)
    XCTAssertEqual(decide("ssh://example.invalid", clicked: true), .cancel)
    XCTAssertEqual(decide("javascript:alert(1)", clicked: true), .cancel)
  }

  func testSubframesLoadOnlyLocalPagesOrEmptyDocuments() {
    XCTAssertEqual(decide("http://127.0.0.1:43812/api/textbooks/x/pages/1", mainFrame: false), .allow)
    XCTAssertEqual(decide("about:blank", mainFrame: false), .allow)
    XCTAssertEqual(decide("about:srcdoc", mainFrame: false), .allow)
    XCTAssertEqual(decide("https://example.invalid/", mainFrame: false, clicked: true), .cancel)
  }

  func testNativeMessagesOnlyFromTheMainFrameOfTheAppsPage() {
    XCTAssertTrue(WebNavigationPolicy.acceptsMessage(isMainFrame: true, originProtocol: "http", originHost: "127.0.0.1", originPort: 43_812, localPorts: ports))
    XCTAssertFalse(WebNavigationPolicy.acceptsMessage(isMainFrame: false, originProtocol: "http", originHost: "127.0.0.1", originPort: 43_812, localPorts: ports))
    XCTAssertFalse(WebNavigationPolicy.acceptsMessage(isMainFrame: true, originProtocol: "https", originHost: "example.invalid", originPort: 443, localPorts: ports))
    XCTAssertFalse(WebNavigationPolicy.acceptsMessage(isMainFrame: true, originProtocol: "http", originHost: "127.0.0.1", originPort: 5_173, localPorts: ports))
  }
}

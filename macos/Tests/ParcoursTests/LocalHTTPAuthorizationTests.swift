import XCTest
@testable import Parcours

final class LocalHTTPAuthorizationTests: XCTestCase {
  private let token = String(repeating: "a", count: 64)

  func testRequiresExactPerRunAuthorizationToken() {
    let authorized = HTTPRequest(
      method: "GET",
      target: "/api/sync/state",
      headers: ["x-parcours-sync-token": token],
      body: Data()
    )
    let missing = HTTPRequest(method: "GET", target: "/api/sync/state", headers: [:], body: Data())
    let wrong = HTTPRequest(
      method: "GET",
      target: "/api/sync/state",
      headers: ["x-parcours-sync-token": String(repeating: "b", count: 64)],
      body: Data()
    )

    XCTAssertTrue(LocalHTTPServer.hasValidAuthorization(authorized, token: token))
    XCTAssertFalse(LocalHTTPServer.hasValidAuthorization(missing, token: token))
    XCTAssertFalse(LocalHTTPServer.hasValidAuthorization(wrong, token: token))
  }

  func testAcceptsOnlyTheBundledFeatureServerOrigin() {
    let featurePort: UInt16 = 43_812
    let syncPort: UInt16 = 43_811
    XCTAssertTrue(LocalHTTPServer.isAllowedOrigin(nil, featurePort: featurePort, syncPort: syncPort))
    XCTAssertTrue(LocalHTTPServer.isAllowedOrigin("http://127.0.0.1:\(featurePort)", featurePort: featurePort, syncPort: syncPort))
    XCTAssertTrue(LocalHTTPServer.isAllowedOrigin("http://127.0.0.1:\(syncPort)", featurePort: featurePort, syncPort: syncPort))
    XCTAssertFalse(LocalHTTPServer.isAllowedOrigin("http://127.0.0.1:4173", featurePort: featurePort, syncPort: syncPort))
    XCTAssertFalse(LocalHTTPServer.isAllowedOrigin("http://localhost:\(featurePort)", featurePort: featurePort, syncPort: syncPort))
    XCTAssertFalse(LocalHTTPServer.isAllowedOrigin("https://127.0.0.1:\(featurePort)", featurePort: featurePort, syncPort: syncPort))
  }

  func testSelectsDistinctFallbackPorts() throws {
    let featurePort = try LoopbackPort.firstAvailable(preferred: 48_100)
    let syncPort = try LoopbackPort.firstAvailable(preferred: 48_100, excluding: [featurePort])
    XCTAssertNotEqual(featurePort, syncPort)
    XCTAssertGreaterThanOrEqual(featurePort, 48_100)
    XCTAssertGreaterThanOrEqual(syncPort, 48_100)
  }
}

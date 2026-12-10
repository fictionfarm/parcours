import Foundation
import XCTest
@testable import Parcours

final class WebContainerBridgeTests: XCTestCase {
  @MainActor
  func testSettingsCommandWaitsForTheWebPageAndDoesNotReloadIt() {
    let model = AppModel()
    var navigations = 0
    model.openSettingsHandler = { navigations += 1 }
    model.openSettings()
    XCTAssertEqual(navigations, 0)

    model.webContentDidLoad()
    model.openSettings()
    XCTAssertEqual(navigations, 1)
    XCTAssertTrue(model.webContentReady)
    XCTAssertEqual(model.reloadToken, 0)

    model.webContentDidFail("模拟页面不可用")
    model.openSettings()
    XCTAssertEqual(navigations, 1)
  }

  @MainActor
  func testWebContentLifecycleKeepsLoadingVisibleUntilNavigationFinishes() {
    let model = AppModel()

    XCTAssertFalse(model.webContentReady)
    XCTAssertNil(model.webContentError)

    model.webContentDidFail("连接已中断")
    XCTAssertEqual(model.webContentError, "连接已中断")

    model.reload()
    XCTAssertFalse(model.webContentReady)
    XCTAssertNil(model.webContentError)

    model.webContentDidLoad()
    XCTAssertTrue(model.webContentReady)
    XCTAssertNil(model.webContentError)
  }

  func testSaveCallbackSerializesUntrustedValuesAsJSON() throws {
    let requestID = #"id");window.evil=true;//"#
    let message = "磁盘已满\n请更换位置"
    let script = try XCTUnwrap(
      WebContainerView.Coordinator.macSaveCallbackScript(
        requestID: requestID,
        status: "failed",
        message: message
      )
    )

    let prefix = "window.__parcoursResolveMacSave?.("
    let suffix = ");"
    XCTAssertTrue(script.hasPrefix(prefix))
    XCTAssertTrue(script.hasSuffix(suffix))
    let start = script.index(script.startIndex, offsetBy: prefix.count)
    let end = script.index(script.endIndex, offsetBy: -suffix.count)
    let data = try XCTUnwrap(String(script[start..<end]).data(using: .utf8))
    let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: String])

    XCTAssertEqual(payload["requestId"], requestID)
    XCTAssertEqual(payload["status"], "failed")
    XCTAssertEqual(payload["message"], message)
  }

  func testSaveCallbackCanReportCancellationWithoutAnErrorMessage() throws {
    let script = try XCTUnwrap(
      WebContainerView.Coordinator.macSaveCallbackScript(
        requestID: "request-1",
        status: "cancelled",
        message: nil
      )
    )
    XCTAssertTrue(script.contains(#""status":"cancelled""#))
    XCTAssertFalse(script.contains(#""message""#))
  }
}

import XCTest
@testable import Parcours

final class QuitSaveRequestTests: XCTestCase {
  @MainActor
  func testWaitsForSaveAcknowledgement() async {
    let result = await QuitSaveRequest.run(timeout: 1) { complete in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { complete(.saved) }
    }
    XCTAssertEqual(result, .saved)
  }

  @MainActor
  func testFailureIsNotConvertedToSuccess() async {
    let result = await QuitSaveRequest.run { complete in complete(.failed(.mirror)) }
    XCTAssertEqual(result, .failed(.mirror))
  }

  @MainActor
  func testTimeoutAllowsReturnAndIgnoresLateAcknowledgement() async {
    var lateCompletion: ((QuitSaveResult) -> Void)?
    let result = await QuitSaveRequest.run(timeout: 0.02) { lateCompletion = $0 }
    XCTAssertEqual(result, .failed(.timedOut))
    lateCompletion?(.saved)
    let retry = await QuitSaveRequest.run { $0(.saved) }
    XCTAssertEqual(retry, .saved)
  }

  func testOnlyRecognizedBridgeResultsConfirmSave() {
    XCTAssertEqual(QuitSaveResult.fromJavaScript(["status": "saved"]), .saved)
    XCTAssertEqual(QuitSaveResult.fromJavaScript(["status": "failed", "stage": "draft"]), .failed(.draft))
    XCTAssertEqual(QuitSaveResult.fromJavaScript(["status": "failed", "stage": "mirror"]), .failed(.mirror))
    XCTAssertEqual(QuitSaveResult.fromJavaScript(["status": "synced"]), .failed(.unavailable))
    XCTAssertEqual(QuitSaveResult.fromJavaScript(["status": "notNeeded"]), .failed(.unavailable))
    XCTAssertEqual(QuitSaveResult.fromJavaScript(nil), .failed(.unavailable))
  }

  @MainActor
  func testExitBeforeAnyLearningNavigationDoesNotRequireAnUnavailableBridge() async {
    let model = AppModel()
    var requestedSave = false
    model.quitSaveHandler = { complete in requestedSave = true; complete(.failed(.unavailable)) }
    let result = await model.prepareToQuit()
    XCTAssertEqual(result, .notNeeded)
    XCTAssertFalse(requestedSave)
  }

  @MainActor
  func testStartedPageWithoutLoadedWebBridgeCannotClaimSaved() async {
    let model = AppModel()
    model.webContentWillLoad()
    model.webContentDidFail("模拟首次导航失败")
    let result = await model.prepareToQuit()
    XCTAssertEqual(result, .failed(.unavailable))
  }

  @MainActor
  func testReloadOrServiceShutdownDoesNotBypassSaveForAnEarlierLearningPage() async {
    let model = AppModel()
    model.webContentDidLoad()
    model.reload()
    model.webContentDidFail("模拟重新加载失败")
    var requestedSave = 0
    model.quitSaveHandler = { complete in requestedSave += 1; complete(.failed(.mirror)) }
    let afterReload = await model.prepareToQuit()
    XCTAssertEqual(afterReload, .failed(.mirror))
    model.shutdown()
    let afterShutdown = await model.prepareToQuit()
    XCTAssertEqual(afterShutdown, .failed(.mirror))
    XCTAssertEqual(requestedSave, 2)
  }

  @MainActor
  func testLoadedPageStillWaitsForItsSuccessfulSave() async {
    let model = AppModel()
    model.webContentDidLoad()
    var requestedSave = false
    model.quitSaveHandler = { complete in requestedSave = true; complete(.saved) }
    let result = await model.prepareToQuit()
    XCTAssertEqual(result, .saved)
    XCTAssertTrue(requestedSave)
  }
}

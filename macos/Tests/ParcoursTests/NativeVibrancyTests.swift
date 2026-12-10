import AppKit
import WebKit
import XCTest
@testable import Parcours

private final class WebViewWithoutBackgroundAccessor: WKWebView {
  override func responds(to selector: Selector!) -> Bool {
    if selector == NSSelectorFromString("_setDrawsBackground:") { return false }
    return super.responds(to: selector)
  }
}

final class NativeVibrancyTests: XCTestCase {
  @MainActor
  private func configuration() -> WKWebViewConfiguration {
    _ = NSApplication.shared
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    return configuration
  }

  @MainActor
  func testWebViewBackingIsTransparentBeforeEnablingTheNativeCSSBridge() throws {
    let webView = WKWebView(frame: .zero, configuration: configuration())
    let content = NativeWebContentView(webView: webView)
    XCTAssertTrue(content.nativeVibrancyEnabled)
    XCTAssertFalse(webView.isOpaque)
    XCTAssertEqual(webView.underPageBackgroundColor.alphaComponent, 0)
    XCTAssertEqual(webView.value(forKey: "drawsBackground") as? Bool, false)
    XCTAssertFalse(webView.configuration.websiteDataStore.isPersistent)

    let script = try XCTUnwrap(webView.configuration.userContentController.userScripts.first)
    XCTAssertEqual(script.injectionTime, .atDocumentStart)
    XCTAssertTrue(script.isForMainFrameOnly)
    XCTAssertTrue(script.source.contains("root.dataset.nativeVibrancy = 'on'"))
    XCTAssertTrue(script.source.contains("MutationObserver"))
    XCTAssertTrue(script.source.contains("observer.disconnect()"))
  }

  @MainActor
  func testUnsupportedWebKitBackingKeepsTheWebFallbackInsteadOfClaimingVibrancy() throws {
    let webView = WebViewWithoutBackgroundAccessor(frame: .zero, configuration: configuration())
    let content = NativeWebContentView(webView: webView)
    XCTAssertFalse(content.nativeVibrancyEnabled)
    let script = try XCTUnwrap(webView.configuration.userContentController.userScripts.first)
    XCTAssertTrue(script.source.contains("delete root.dataset.nativeVibrancy"))
    XCTAssertFalse(script.source.contains("nativeVibrancy = 'on'"))
  }

  @MainActor
  func testSystemMaterialStaysBehindTheWebViewAndFillsResizedTransparentWindow() throws {
    let webView = WKWebView(frame: .zero, configuration: configuration())
    let content = NativeWebContentView(webView: webView)
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 1040, height: 700),
                          styleMask: [.titled, .closable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    window.contentView = content

    XCTAssertFalse(window.isOpaque)
    XCTAssertEqual(window.backgroundColor.alphaComponent, 0)
    XCTAssertFalse(content.isOpaque)
    XCTAssertTrue(content.subviews.first === content.materialView)
    XCTAssertTrue(content.subviews.last === webView)
    XCTAssertEqual(content.materialView.material, .sidebar)
    XCTAssertEqual(content.materialView.blendingMode, .behindWindow)
    XCTAssertEqual(content.materialView.state, .followsWindowActiveState)
    XCTAssertNil(content.materialView.appearance)

    for size in [CGSize(width: 1040, height: 700), CGSize(width: 1440, height: 900)] {
      window.setContentSize(size)
      content.layoutSubtreeIfNeeded()
      XCTAssertEqual(content.materialView.frame, content.bounds)
      XCTAssertEqual(webView.frame, content.bounds)
    }
  }
}

import AppKit
import XCTest
@testable import Parcours

private final class FlippedChromeContentView: NSView {
  override var isFlipped: Bool { true }
}

final class TrafficLightLayoutTests: XCTestCase {
  @MainActor
  private func makeWindow(size: CGSize, flipped: Bool = false) -> NSWindow {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: CGRect(origin: .zero, size: size),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.contentView = flipped ? FlippedChromeContentView(frame: CGRect(origin: .zero, size: size)) : NSView(frame: CGRect(origin: .zero, size: size))
    return window
  }

  @MainActor
  func testStandardToolbarKeepsEveryButtonInsideItsParentAcrossWindowSizes() throws {
    for size in [CGSize(width: 1040, height: 700), CGSize(width: 1440, height: 900)] {
      for flipped in [true, false] {
        let window = makeWindow(size: size, flipped: flipped)
        defer { window.close() }
        TrafficLightChrome.configure(window)
        let content = try XCTUnwrap(window.contentView)
        content.layoutSubtreeIfNeeded()
        XCTAssertEqual(window.toolbarStyle, .unified)
        XCTAssertTrue(try XCTUnwrap(window.toolbar).isVisible)

        for kind in TrafficLightLayout.buttons {
          let button = try XCTUnwrap(window.standardWindowButton(kind))
          let parent = try XCTUnwrap(button.superview)
          XCTAssertTrue(parent.bounds.contains(button.frame), "\(kind): \(button.frame) outside \(parent.bounds)")
          XCTAssertFalse(button.isHiddenOrHasHiddenAncestor)
        }

        let metrics = try XCTUnwrap(TrafficLightLayout.measure(window: window, in: content))
        XCTAssertEqual(metrics.frames.count, 3)
        XCTAssertGreaterThan(metrics.titlebarHeight, 0)
        XCTAssertEqual(metrics.y, metrics.titlebarHeight / 2, accuracy: 1)
        XCTAssertGreaterThan(metrics.gap, metrics.frames[0].width)
        for frame in metrics.frames {
          XCTAssertGreaterThanOrEqual(frame.minY, 0)
          XCTAssertLessThanOrEqual(frame.maxY, metrics.titlebarHeight)
        }
        XCTAssertEqual(metrics.right, metrics.frames[2].maxX)
      }
    }
  }

  @MainActor
  func testLegacyFixedOffsetEscapesTheStandardTitlebarParent() throws {
    let window = makeWindow(size: CGSize(width: 1040, height: 700))
    defer { window.close() }
    let content = try XCTUnwrap(window.contentView)
    content.layoutSubtreeIfNeeded()
    let button = try XCTUnwrap(window.standardWindowButton(.closeButton))
    let parent = try XCTUnwrap(button.superview)
    // Reproduce the removed v5 positioning, without mutating a real app window.
    let center = parent.convert(NSPoint(x: 36, y: content.bounds.height - 34), from: content)
    let oldFrame = CGRect(x: center.x - button.frame.width / 2, y: center.y - button.frame.height / 2,
                          width: button.frame.width, height: button.frame.height)
    try XCTSkipIf(parent.bounds.contains(oldFrame), "This OS no longer reproduces the old titlebar-height mismatch.")
    XCTAssertLessThan(oldFrame.minY, parent.bounds.minY)
    XCTAssertTrue(parent.bounds.contains(button.frame), "AppKit's own placement remains in bounds")
  }

  @MainActor
  func testStandardToolbarDoesNotCoverContentControlsInTheTopRow() throws {
    let window = makeWindow(size: CGSize(width: 1040, height: 700))
    defer { window.close() }
    TrafficLightChrome.configure(window)
    let content = try XCTUnwrap(window.contentView)
    content.layoutSubtreeIfNeeded()
    let metrics = try XCTUnwrap(TrafficLightLayout.measure(window: window, in: content))
    let control = NSButton(frame: CGRect(x: metrics.right + 8, y: content.bounds.height - metrics.y - 16, width: 32, height: 32))
    content.addSubview(control)
    let frameView = try XCTUnwrap(content.superview)
    let point = frameView.convert(NSPoint(x: control.frame.midX, y: control.frame.midY), from: content)
    XCTAssertTrue(frameView.hitTest(point) === control)
  }

  func testBridgePublishesMeasuredGeometryAndClearsFullscreenClearance() {
    let metrics = TrafficLightMetrics(frames: [
      CGRect(x: 19, y: 19, width: 14, height: 14),
      CGRect(x: 39, y: 19, width: 14, height: 14),
      CGRect(x: 59, y: 19, width: 14, height: 14),
    ], titlebarHeight: 52)
    let script = TrafficLightLayout.script(metrics: metrics)
    for key in ["x", "y", "gap", "right", "bottom"] { XCTAssertTrue(script.contains("--traffic-\(key)")) }
    XCTAssertTrue(script.contains("'--traffic-right', '73.0px'"))
    XCTAssertTrue(script.contains("'--titlebar-height', '52.0px'"))
    XCTAssertTrue(script.contains("root.dataset.nativeTraffic = 'visible'"))
    XCTAssertTrue(script.contains("MutationObserver"))
    XCTAssertTrue(script.contains("observer.disconnect()"))
    let hidden = TrafficLightLayout.script(metrics: nil)
    XCTAssertTrue(hidden.contains("root.dataset.nativeTraffic = 'hidden'"))
    XCTAssertTrue(hidden.contains("'--traffic-right', '0.0px'"))
  }
}

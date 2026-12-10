import AppKit
import WebKit

enum NativeVibrancy {
  @MainActor
  static func makeWebViewTransparent(_ webView: WKWebView) -> Bool {
    webView.underPageBackgroundColor = .clear
    // WKWebView's public underPageBackgroundColor only controls the area under
    // the page (including scroll bounce); NSView.isOpaque is read-only. The
    // macOS WebKit SDK exposes no public switch for the page's default backing.
    // This KVC key reaches private WebKit accessors and can change in a future
    // OS. Check both accessors first, keep the exception in this one place, and
    // enable the web-side transparent shell only after readback confirms it.
    guard webView.responds(to: NSSelectorFromString("_setDrawsBackground:")),
          webView.responds(to: NSSelectorFromString("_drawsBackground")) else { return false }
    webView.setValue(false, forKey: "drawsBackground")
    return (webView.value(forKey: "drawsBackground") as? Bool) == false && !webView.isOpaque
  }

  static func script(enabled: Bool) -> String {
    """
    (() => {
      const apply = () => {
        const root = document.documentElement;
        if (!root) return false;
        \(enabled ? "root.dataset.nativeVibrancy = 'on';" : "delete root.dataset.nativeVibrancy;")
        return true;
      };
      if (!apply()) {
        const observer = new MutationObserver(() => { if (apply()) observer.disconnect(); });
        observer.observe(document, { childList: true, subtree: true });
      }
    })();
    """
  }
}

/// One system material beneath the web surface. Only transparent web regions
/// reveal it; the learning area remains opaque white in CSS.
final class NativeWebContentView: NSView {
  let webView: WKWebView
  let materialView = NSVisualEffectView()
  let nativeVibrancyEnabled: Bool

  init(webView: WKWebView) {
    self.webView = webView
    nativeVibrancyEnabled = NativeVibrancy.makeWebViewTransparent(webView)
    super.init(frame: .zero)
    materialView.material = .sidebar
    materialView.blendingMode = .behindWindow
    materialView.state = .followsWindowActiveState
    // Do not override appearance or force an active material: AppKit owns the
    // inactive, fullscreen, and Reduce Transparency presentations.
    for view in [materialView, webView] {
      view.translatesAutoresizingMaskIntoConstraints = false
      addSubview(view)
      NSLayoutConstraint.activate([
        view.leadingAnchor.constraint(equalTo: leadingAnchor),
        view.trailingAnchor.constraint(equalTo: trailingAnchor),
        view.topAnchor.constraint(equalTo: topAnchor),
        view.bottomAnchor.constraint(equalTo: bottomAnchor),
      ])
    }
    webView.configuration.userContentController.addUserScript(WKUserScript(
      source: NativeVibrancy.script(enabled: nativeVibrancyEnabled),
      injectionTime: .atDocumentStart, forMainFrameOnly: true
    ))
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    window?.isOpaque = false
    window?.backgroundColor = .clear
  }
}

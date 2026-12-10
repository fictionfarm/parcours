import AppKit
import SwiftUI
import WebKit

enum TrafficLightLayout {
  static let buttons: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]

  @MainActor
  static func measure(window: NSWindow, in view: NSView) -> TrafficLightMetrics? {
    guard !window.styleMask.contains(.fullScreen) else { return nil }
    let frames = buttons.compactMap { kind -> CGRect? in
      guard let button = window.standardWindowButton(kind), !button.isHiddenOrHasHiddenAncestor else { return nil }
      let frame = view.convert(button.bounds, from: button)
      return CGRect(x: frame.minX - view.bounds.minX,
                    y: view.isFlipped ? frame.minY - view.bounds.minY : view.bounds.maxY - frame.maxY,
                    width: frame.width, height: frame.height)
    }
    guard frames.count == buttons.count else { return nil }
    let layout = view.convert(window.contentLayoutRect, from: nil)
    let height = view.isFlipped ? layout.minY - view.bounds.minY : view.bounds.maxY - layout.maxY
    return TrafficLightMetrics(frames: frames, titlebarHeight: max(0, height))
  }

  static func script(metrics: TrafficLightMetrics?) -> String {
    // documentElement can still be absent at documentStart. Observe the document
    // instead of dropping the variables, and disconnect as soon as it exists.
    let centerY = metrics.map { "root.style.setProperty('--traffic-y', '\($0.y)px');" }
      ?? "root.style.removeProperty('--traffic-y');"
    return """
    (() => {
      const apply = () => {
        const root = document.documentElement;
        if (!root) return false;
        root.style.setProperty('--traffic-x', '\(metrics?.x ?? 0)px');
        \(centerY)
        root.style.setProperty('--traffic-gap', '\(metrics?.gap ?? 0)px');
        root.style.setProperty('--traffic-right', '\(metrics?.right ?? 0)px');
        root.style.setProperty('--traffic-bottom', '\(metrics?.bottom ?? 0)px');
        root.style.setProperty('--titlebar-height', '\(metrics?.titlebarHeight ?? 0)px');
        root.dataset.nativeTraffic = '\(metrics == nil ? "hidden" : "visible")';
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

/// Observe window layout without replacing SwiftUI's / quit-save's delegate.
@MainActor
final class TrafficLightChrome: NSObject {
  static let didConfigureWindow = Notification.Name("ParcoursDidConfigureWindowChrome")
  private weak var webView: WKWebView?
  private weak var window: NSWindow?

  static func configure(_ window: NSWindow) {
    window.styleMask.insert(.fullSizeContentView)
    window.isMovableByWindowBackground = true
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.titlebarSeparatorStyle = .none
    window.tabbingMode = .disallowed
    // A standard unified toolbar gives AppKit enough titlebar height for its
    // buttons. Never move the buttons out of their native parent view.
    window.toolbarStyle = .unified
    if window.toolbar == nil {
      let toolbar = NSToolbar(identifier: "ParcoursMainToolbar")
      toolbar.displayMode = .iconOnly
      toolbar.allowsUserCustomization = false
      toolbar.autosavesConfiguration = false
      window.toolbar = toolbar
    }
    window.toolbar?.isVisible = true
  }

  init(webView: WKWebView, window: NSWindow) {
    self.webView = webView
    self.window = window
    super.init()
    Self.configure(window)
    for name in [NSWindow.didResizeNotification, NSWindow.didExitFullScreenNotification,
                 NSWindow.didEnterFullScreenNotification, NSWindow.didBecomeKeyNotification,
                 Self.didConfigureWindow] {
      NotificationCenter.default.addObserver(self, selector: #selector(windowDidLayout), name: name, object: window)
    }
    NotificationCenter.default.addObserver(self, selector: #selector(willEnterFullScreen), name: NSWindow.willEnterFullScreenNotification, object: window)
    refresh()
  }

  deinit { NotificationCenter.default.removeObserver(self) }

  @objc private func windowDidLayout(_ notification: Notification) { refresh() }
  @objc private func willEnterFullScreen(_ notification: Notification) {
    webView?.evaluateJavaScript(TrafficLightLayout.script(metrics: nil))
  }

  func refresh() {
    publishMeasurements()
    // AppKit may complete its standard-button layout after the notification.
    DispatchQueue.main.async { [weak self] in self?.publishMeasurements() }
  }

  private func publishMeasurements() {
    guard let webView, let window else { return }
    window.contentView?.layoutSubtreeIfNeeded()
    let metrics = TrafficLightLayout.measure(window: window, in: webView)
    webView.evaluateJavaScript(TrafficLightLayout.script(metrics: metrics))
  }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
  weak var model: AppModel?
  private var waitingForSave = false

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    guard let model else { return .terminateNow }
    guard !waitingForSave else { return .terminateLater }
    waitingForSave = true
    Task { @MainActor in
      var shouldQuit = false
      while true {
        let result = await model.prepareToQuit()
        if result == .saved || result == .notNeeded { shouldQuit = true; break }
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "尚未确认退出前保存"
        if case .failed(let reason) = result {
          alert.informativeText = reason.message + "\n可以取消退出后继续学习或导出档案，也可重试。仍然退出可能丢失最近修改。"
        }
        alert.addButton(withTitle: "取消退出")
        alert.addButton(withTitle: "重试保存")
        alert.addButton(withTitle: "仍然退出")
        let response = alert.runModal()
        if response == .alertSecondButtonReturn { continue }
        shouldQuit = response == .alertThirdButtonReturn
        break
      }
      if !shouldQuit { model.cancelQuit() }
      waitingForSave = false
      sender.reply(toApplicationShouldTerminate: shouldQuit)
    }
    return .terminateLater
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.regular)
    NSApp.activate(ignoringOtherApps: true)
    DispatchQueue.main.async {
      for window in NSApp.windows {
        TrafficLightChrome.configure(window)
        NotificationCenter.default.post(name: TrafficLightChrome.didConfigureWindow, object: window)
      }
    }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    true
  }
}

@main
struct ParcoursApp: App {
  @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  @StateObject private var model = AppModel()

  var body: some Scene {
    WindowGroup("Parcours", id: "main") {
      RootView(model: model)
        .frame(minWidth: 1_040, minHeight: 700)
        .onAppear { appDelegate.model = model; model.start() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
          model.shutdown()
        }
    }
    .defaultSize(width: 1_280, height: 820)
    .windowStyle(.titleBar)
    .commands {
      CommandGroup(replacing: .newItem) { }
      CommandGroup(replacing: .appSettings) {
        Button("设置…") { model.openSettings() }
          .keyboardShortcut(",", modifiers: [.command])
          .disabled(!model.webContentReady)
      }

      CommandMenu("学习") {
        Button("重新载入") { model.reload() }
          .keyboardShortcut("r", modifiers: [.command])
      }
    }
  }
}

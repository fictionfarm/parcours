import AppKit
import SwiftUI
import UniformTypeIdentifiers
import WebKit

struct WebContainerView: NSViewRepresentable {
  @ObservedObject var model: AppModel

  func makeCoordinator() -> Coordinator {
    Coordinator(model: model)
  }

  func makeNSView(context: Context) -> NativeWebContentView {
    let controller = WKUserContentController()
    controller.add(context.coordinator, name: "parcours")
    controller.addUserScript(WKUserScript(source: TrafficLightLayout.script(metrics: nil), injectionTime: .atDocumentStart, forMainFrameOnly: true))

    let configuration = WKWebViewConfiguration()
    let environment = ProcessInfo.processInfo.environment
    if environment["PARCOURS_DATA_DIR"] == nil {
      configuration.websiteDataStore = .default()
    } else if #available(macOS 14.0, *), let storeID = environment["PARCOURS_WEB_STORE_ID"].flatMap(UUID.init(uuidString:)) {
      // An isolated profile keeps its own persistent store, separate from the real archive.
      configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: storeID)
    } else {
      configuration.websiteDataStore = .nonPersistent()
    }
    configuration.userContentController = controller
    configuration.applicationNameForUserAgent = "ParcoursMac"
    configuration.preferences.isElementFullscreenEnabled = true
    // With macOS's default keyboard navigation, WebKit's Tab only visits text
    // fields. The learning pages are designed for Tab to reach every button and
    // link (as in Chromium and with Safari's "Press Tab to highlight each item").
    configuration.preferences.tabFocusesLinks = true

    let webView = QuitAwareWebView(frame: .zero, configuration: configuration)
    webView.navigationDelegate = context.coordinator
    webView.uiDelegate = context.coordinator
    webView.allowsMagnification = false
    webView.isHidden = !model.webContentReady
    let contentView = NativeWebContentView(webView: webView)
    context.coordinator.webView = webView
    model.quitSaveHandler = { [weak coordinator = context.coordinator] completion in
      guard let coordinator else { completion(.failed(.unavailable)); return }
      coordinator.prepareToQuit(completion: completion)
    }
    model.cancelQuitHandler = { [weak webView] in
      webView?.evaluateJavaScript("window.__parcoursCancelQuit?.();")
    }
    model.openSettingsHandler = { [weak webView] in
      webView?.evaluateJavaScript("window.location.hash = '/settings';")
    }
    context.coordinator.loadIfReady()
    return contentView
  }

  func updateNSView(_ contentView: NativeWebContentView, context: Context) {
    let webView = contentView.webView
    webView.isHidden = model.serverState != .ready || !model.webContentReady
    context.coordinator.model = model
    context.coordinator.loadIfReady()
    if context.coordinator.lastReloadToken != model.reloadToken {
      context.coordinator.lastReloadToken = model.reloadToken
      // After a first load that failed provisionally there is no current URL and reload() does
      // nothing, which would leave the loading overlay up for good: load the home page instead.
      if let url = webView.url, WebNavigationPolicy.isLocal(url, localPorts: model.localPorts) {
        webView.reload()
      } else {
        webView.load(URLRequest(url: model.macURL, cachePolicy: .reloadIgnoringLocalCacheData))
      }
    }
  }

  static func dismantleNSView(_ nsView: NativeWebContentView, coordinator: Coordinator) {
    nsView.webView.configuration.userContentController.removeScriptMessageHandler(forName: "parcours")
    nsView.webView.stopLoading()
    (nsView.webView as? QuitAwareWebView)?.restoreWindowDelegate()
    coordinator.model.quitSaveHandler = nil
    coordinator.model.cancelQuitHandler = nil
    coordinator.model.openSettingsHandler = nil
  }

  final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var model: AppModel
    weak var webView: WKWebView?
    var lastReloadToken = 0
    private var didLoad = false

    init(model: AppModel) {
      self.model = model
    }

    func prepareToQuit(completion: @escaping (QuitSaveResult) -> Void) {
      guard let webView, let url = webView.url,
            url.host == "127.0.0.1", model.localPorts.contains(url.port ?? -1) else {
        completion(.failed(.unavailable))
        return
      }
      webView.callAsyncJavaScript(
        "if (typeof window.__parcoursPrepareToQuit !== 'function') return null; return await window.__parcoursPrepareToQuit();",
        arguments: [:], in: nil, in: .page
      ) { result in
        switch result {
        case .success(let value): completion(QuitSaveResult.fromJavaScript(value))
        case .failure: completion(.failed(.unavailable))
        }
      }
    }

    func loadIfReady() {
      guard !didLoad, model.serverState == .ready, let webView else { return }
      didLoad = true
      model.webContentWillLoad()
      webView.load(URLRequest(url: model.macURL, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      (webView as? QuitAwareWebView)?.refreshWindowChrome()
      model.webContentDidLoad()
    }

    func webView(
      _ webView: WKWebView,
      didFail navigation: WKNavigation!,
      withError error: Error
    ) {
      reportNavigationFailure(error)
    }

    func webView(
      _ webView: WKWebView,
      didFailProvisionalNavigation navigation: WKNavigation!,
      withError error: Error
    ) {
      reportNavigationFailure(error)
    }

    private func reportNavigationFailure(_ error: Error) {
      guard !WebLoadErrorMessage.isCancellation(error) else { return }
      model.webContentDidFail(WebLoadErrorMessage.describe(error))
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
      let origin = message.frameInfo.securityOrigin
      guard message.name == "parcours",
            WebNavigationPolicy.acceptsMessage(
              isMainFrame: message.frameInfo.isMainFrame,
              originProtocol: origin.protocol,
              originHost: origin.host,
              originPort: origin.port,
              localPorts: model.localPorts
            ),
            let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
      switch type {
      case "saveJSON":
        guard let requestID = body["requestId"] as? String,
              let filename = body["filename"] as? String,
              let contents = body["contents"] as? String else { return }
        let outcome = saveJSON(filename: filename, contents: contents)
        resolveMacSave(requestID: requestID, outcome: outcome)
      default:
        break
      }
    }

    private enum SaveJSONOutcome {
      case saved
      case cancelled
      case failed(String)
    }

    private func saveJSON(filename: String, contents: String) -> SaveJSONOutcome {
      let panel = NSSavePanel()
      panel.allowedContentTypes = [.json]
      panel.canCreateDirectories = true
      panel.nameFieldStringValue = filename
      panel.title = "导出 Parcours 学习档案"
      guard panel.runModal() == .OK else { return .cancelled }
      guard let url = panel.url else { return .failed("macOS 没有返回保存位置。") }
      do {
        try contents.write(to: url, atomically: true, encoding: .utf8)
        return .saved
      } catch {
        return .failed(error.localizedDescription)
      }
    }

    private func resolveMacSave(requestID: String, outcome: SaveJSONOutcome) {
      guard let webView else { return }
      let status: String
      let message: String?
      switch outcome {
      case .saved:
        status = "saved"
        message = nil
      case .cancelled:
        status = "cancelled"
        message = nil
      case .failed(let detail):
        status = "failed"
        message = detail
      }
      guard let script = Self.macSaveCallbackScript(requestID: requestID, status: status, message: message) else { return }
      webView.evaluateJavaScript(script)
    }

    static func macSaveCallbackScript(requestID: String, status: String, message: String?) -> String? {
      var result: [String: Any] = ["requestId": requestID, "status": status]
      if let message { result["message"] = message }
      guard JSONSerialization.isValidJSONObject(result),
            let data = try? JSONSerialization.data(withJSONObject: result),
            let json = String(data: data, encoding: .utf8) else { return nil }
      return "window.__parcoursResolveMacSave?.(\(json));"
    }

    private func present(_ alert: NSAlert, for webView: WKWebView, completion: @escaping (NSApplication.ModalResponse) -> Void) {
      if let window = webView.window {
        alert.beginSheetModal(for: window, completionHandler: completion)
      } else {
        completion(alert.runModal())
      }
    }

    func webView(
      _ webView: WKWebView,
      runJavaScriptAlertPanelWithMessage message: String,
      initiatedByFrame frame: WKFrameInfo,
      completionHandler: @escaping () -> Void
    ) {
      let alert = NSAlert()
      alert.messageText = "Parcours"
      alert.informativeText = message
      alert.addButton(withTitle: "好")
      present(alert, for: webView) { _ in completionHandler() }
    }

    func webView(
      _ webView: WKWebView,
      runJavaScriptConfirmPanelWithMessage message: String,
      initiatedByFrame frame: WKFrameInfo,
      completionHandler: @escaping (Bool) -> Void
    ) {
      let alert = NSAlert()
      alert.alertStyle = .warning
      alert.messageText = "请确认"
      alert.informativeText = message
      alert.addButton(withTitle: "继续")
      alert.addButton(withTitle: "取消")
      present(alert, for: webView) { response in
        completionHandler(response == .alertFirstButtonReturn)
      }
    }

    func webView(
      _ webView: WKWebView,
      runJavaScriptTextInputPanelWithPrompt prompt: String,
      defaultText: String?,
      initiatedByFrame frame: WKFrameInfo,
      completionHandler: @escaping (String?) -> Void
    ) {
      let field = NSTextField(string: defaultText ?? "")
      field.frame = NSRect(x: 0, y: 0, width: 320, height: 24)
      let alert = NSAlert()
      alert.alertStyle = .warning
      alert.messageText = "请输入确认内容"
      alert.informativeText = prompt
      alert.accessoryView = field
      alert.addButton(withTitle: "确认")
      alert.addButton(withTitle: "取消")
      present(alert, for: webView) { response in
        completionHandler(response == .alertFirstButtonReturn ? field.stringValue : nil)
      }
    }

    /// Speaking practice records on this Mac only. Grant the microphone to the
    /// app's own loopback interface; macOS still asks the user once via TCC.
    func webView(
      _ webView: WKWebView,
      requestMediaCapturePermissionFor origin: WKSecurityOrigin,
      initiatedByFrame frame: WKFrameInfo,
      type: WKMediaCaptureType,
      decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
      let isLocal = origin.host == "127.0.0.1" && model.localPorts.contains(origin.port)
      decisionHandler(isLocal && type == .microphone ? .grant : .deny)
    }

    func webView(
      _ webView: WKWebView,
      decidePolicyFor navigationAction: WKNavigationAction,
      decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
      let url = navigationAction.request.url
      let decision = WebNavigationPolicy.decide(
        url: url,
        targetsMainFrame: navigationAction.targetFrame?.isMainFrame ?? true,
        userClickedLink: navigationAction.navigationType == .linkActivated,
        localPorts: model.localPorts
      )
      switch decision {
      case .allow:
        decisionHandler(.allow)
      case .openExternally:
        if let url { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
      case .cancel:
        decisionHandler(.cancel)
      }
    }

    func webView(
      _ webView: WKWebView,
      runOpenPanelWith parameters: WKOpenPanelParameters,
      initiatedByFrame frame: WKFrameInfo,
      completionHandler: @escaping ([URL]?) -> Void
    ) {
      let panel = NSOpenPanel()
      panel.allowedContentTypes = ParcoursOpenPanel.allowedContentTypes
      panel.allowsMultipleSelection = parameters.allowsMultipleSelection
      panel.canChooseDirectories = parameters.allowsDirectories
      panel.canChooseFiles = true
      panel.message = ParcoursOpenPanel.message
      panel.begin { response in
        guard response == .OK else { return completionHandler(nil) }
        let urls = panel.urls
        guard urls.contains(where: EpubFolderArchive.isFolderPackage) else { return completionHandler(urls) }
        // An Apple Books EPUB folder: pack it into one .epub off the main thread, then hand that over.
        DispatchQueue.global(qos: .userInitiated).async {
          let packed = Result { try urls.map { EpubFolderArchive.isFolderPackage($0) ? try EpubFolderArchive.export($0) : $0 } }
          DispatchQueue.main.async {
            switch packed {
            case let .success(files): completionHandler(files)
            case let .failure(error):
              completionHandler(nil)
              let alert = NSAlert()
              alert.messageText = "没能打包这个 EPUB 文件夹"
              alert.informativeText = error.localizedDescription
              alert.runModal()
            }
          }
        }
      }
    }
  }
}

/// Keep the web view alive when the red close button initiates normal application quit.
final class QuitAwareWebView: WKWebView {
  private var closeDelegate: QuitWindowDelegate?
  private var trafficChrome: TrafficLightChrome?

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    restoreWindowDelegate()
    guard let window else { return }
    let proxy = QuitWindowDelegate(window: window)
    closeDelegate = proxy
    window.delegate = proxy
    trafficChrome = TrafficLightChrome(webView: self, window: window)
  }

  func refreshWindowChrome() { trafficChrome?.refresh() }

  func restoreWindowDelegate() {
    trafficChrome = nil
    if let proxy = closeDelegate, proxy.window?.delegate === proxy {
      proxy.window?.delegate = proxy.original
    }
    closeDelegate = nil
  }
}

/// Forward SwiftUI's other window delegate callbacks instead of replacing their behavior.
final class QuitWindowDelegate: NSObject, NSWindowDelegate {
  weak var window: NSWindow?
  weak var original: NSWindowDelegate?

  init(window: NSWindow) {
    self.window = window
    original = window.delegate
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    NSApp.terminate(nil)
    return false
  }

  override func responds(to selector: Selector!) -> Bool {
    super.responds(to: selector) || (original?.responds(to: selector) ?? false)
  }

  override func forwardingTarget(for selector: Selector!) -> Any? {
    if original?.responds(to: selector) == true { return original }
    return super.forwardingTarget(for: selector)
  }
}

import Foundation

/// What the learning web view may load and who may talk to the native bridge.
///
/// - The main frame only ever shows this app's own loopback pages (`http://127.0.0.1:<own port>`).
/// - A link the learner clicks to the outside (`http`, `https`, `mailto`) opens in the default app
///   via NSWorkspace; this includes the Google Drive sign-in link, whose OAuth callback lands in the
///   system browser, not in this web view. Every other scheme (`file:`, `ssh:` …) is refused.
/// - Script navigations, redirects and form posts to anywhere else are cancelled.
/// - Subframes may load the app's own pages (the EPUB page iframe) or an empty `about:` document.
enum WebNavigationPolicy {
  enum Decision: Equatable {
    case allow
    case openExternally
    case cancel
  }

  static let externalSchemes: Set<String> = ["http", "https", "mailto"]

  static func isLocal(_ url: URL, localPorts: Set<Int>) -> Bool {
    url.scheme?.lowercased() == "http" && url.host == "127.0.0.1" && localPorts.contains(url.port ?? -1)
  }

  /// `targetsMainFrame` is true for the main frame and for new-window requests (no target frame).
  static func decide(url: URL?, targetsMainFrame: Bool, userClickedLink: Bool, localPorts: Set<Int>) -> Decision {
    guard let url else { return .cancel }
    if isLocal(url, localPorts: localPorts) { return .allow }
    if !targetsMainFrame {
      let scheme = url.scheme?.lowercased()
      if scheme == "about", ["blank", "srcdoc"].contains(url.absoluteString.dropFirst("about:".count).lowercased()) {
        return .allow
      }
      return .cancel
    }
    if userClickedLink, let scheme = url.scheme?.lowercased(), externalSchemes.contains(scheme) {
      return .openExternally
    }
    return .cancel
  }

  /// Native messages (saveJSON …) are accepted only from the app's own page in the main frame.
  static func acceptsMessage(isMainFrame: Bool, originProtocol: String, originHost: String, originPort: Int, localPorts: Set<Int>) -> Bool {
    isMainFrame && originProtocol.lowercased() == "http" && originHost == "127.0.0.1" && localPorts.contains(originPort)
  }
}

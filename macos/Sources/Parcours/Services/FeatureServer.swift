import Foundation

enum FeatureServerError: LocalizedError {
  case missingRuntime(String)
  case exited(String)
  case timedOut

  var errorDescription: String? {
    switch self {
    case .missingRuntime(let path):
      "Parcours 的本机服务缺少文件：\(path)"
    case .exited(let diagnostic):
      diagnostic.isEmpty
        ? "Parcours 的本机服务意外退出。"
        : "Parcours 的本机服务意外退出：\(diagnostic)"
    case .timedOut:
      "Parcours 的本机服务没有在 \(FeatureServer.HealthCheck.maximumWaitSeconds) 秒内启动。"
    }
  }
}

final class FeatureServer: @unchecked Sendable {
  static let preferredPort: UInt16 = AppPorts.production.feature

  /// How AppModel polls `/api/health` after launching Node; the timeout message is derived from it.
  enum HealthCheck {
    static let initialDelay: TimeInterval = 0.12
    static let attempts = 40
    static let requestTimeout: TimeInterval = 0.6
    static let interval: TimeInterval = 0.25

    /// Longest the poll can take, rounded up to whole seconds.
    static var maximumWaitSeconds: Int {
      Int((initialDelay + Double(attempts) * (requestTimeout + interval)).rounded(.up))
    }
  }

  let port: UInt16
  private let nodeURL: URL
  private let applicationRoot: URL
  private let entryURL: URL
  private let contentLibraryURL: URL?
  private let process = Process()
  private let errorPipe = Pipe()
  private let lock = NSLock()
  private var launched = false
  private var recentError = Data()

  init(resourceRoot: URL, port: UInt16 = FeatureServer.preferredPort) throws {
    self.port = port
    nodeURL = resourceRoot
      .deletingLastPathComponent()
      .appendingPathComponent("Helpers/ParcoursRuntime", isDirectory: false)
    applicationRoot = resourceRoot.appendingPathComponent("RuntimeApp", isDirectory: true)
    entryURL = applicationRoot.appendingPathComponent("server/index.mjs", isDirectory: false)
    contentLibraryURL = Self.bundledContentLibrary(resourceRoot: resourceRoot)

    guard FileManager.default.isExecutableFile(atPath: nodeURL.path) else {
      throw FeatureServerError.missingRuntime(nodeURL.path)
    }
    guard FileManager.default.fileExists(atPath: entryURL.path) else {
      throw FeatureServerError.missingRuntime(entryURL.path)
    }
    guard FileManager.default.fileExists(atPath: applicationRoot.appendingPathComponent("dist/index.html").path) else {
      throw FeatureServerError.missingRuntime(applicationRoot.appendingPathComponent("dist/index.html").path)
    }
    guard FileManager.default.fileExists(atPath: applicationRoot.appendingPathComponent("node_modules", isDirectory: true).path) else {
      throw FeatureServerError.missingRuntime(applicationRoot.appendingPathComponent("node_modules", isDirectory: true).path)
    }

    Self.readDiagnostics(from: errorPipe.fileHandleForReading) { [weak self] data in
      self?.appendDiagnostic(data)
    }
  }

  /// Forwards stderr chunks to `sink`. At EOF (Node exited and closed the pipe) `availableData`
  /// is empty on every call, so the handler removes itself; otherwise Foundation would keep
  /// invoking it in a tight loop and pin a CPU core.
  static func readDiagnostics(from handle: FileHandle, sink: @escaping (Data) -> Void) {
    handle.readabilityHandler = { handle in
      let data = handle.availableData
      guard !data.isEmpty else {
        handle.readabilityHandler = nil
        return
      }
      sink(data)
    }
  }

  /// The read-only content library a self-use build carries in `Resources/ContentLibrary`
  /// (see docs/macos-distribution.md), or nil. Node reads it before the local archive.
  static func bundledContentLibrary(resourceRoot: URL) -> URL? {
    let url = resourceRoot.appendingPathComponent("ContentLibrary", isDirectory: true)
    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), isDirectory.boolValue else {
      return nil
    }
    return url
  }

  deinit {
    stop()
    errorPipe.fileHandleForReading.readabilityHandler = nil
  }

  private var hasLaunched: Bool {
    lock.lock()
    defer { lock.unlock() }
    return launched
  }

  var isRunning: Bool {
    lock.lock()
    defer { lock.unlock() }
    return launched && process.isRunning
  }

  var diagnostic: String {
    lock.lock()
    defer { lock.unlock() }
    return String(data: recentError, encoding: .utf8)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  func start() throws {
    lock.lock()
    defer { lock.unlock() }
    guard !launched else { return }

    var environment = ProcessInfo.processInfo.environment
    let requiredPaths = [
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ]
    let inheritedPaths = environment["PATH"]?.split(separator: ":").map(String.init) ?? []
    var executablePaths = requiredPaths
    for path in inheritedPaths where !executablePaths.contains(path) {
      executablePaths.append(path)
    }
    environment["PATH"] = executablePaths.joined(separator: ":")
    environment["NODE_ENV"] = "production"
    environment["PARCOURS_MAC_APP"] = "1"
    environment["PARCOURS_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
    // Only a self-use build carries Resources/ContentLibrary; never inherit the variable from outside.
    environment["PARCOURS_BUNDLED_CONTENT"] = contentLibraryURL?.path

    process.executableURL = nodeURL
    process.arguments = [entryURL.path, "--host", "127.0.0.1", "--port", String(port)]
    process.currentDirectoryURL = applicationRoot
    process.environment = environment
    process.standardOutput = FileHandle.nullDevice
    process.standardError = errorPipe
    process.qualityOfService = .userInitiated
    try process.run()
    launched = true
  }

  func stop() {
    lock.lock()
    let shouldTerminate = launched && process.isRunning
    lock.unlock()
    if shouldTerminate { process.terminate() }
  }

  /// Sends SIGTERM and waits until Node has really exited (and released its port). The server's own
  /// shutdown deadline kills it after 3 s (server/shutdownDeadline.mjs); past `grace` we send SIGKILL.
  func stopAndWait(grace: TimeInterval = 5, killWait: TimeInterval = 2) async {
    guard hasLaunched else { return }
    _ = await Self.terminate(process, grace: grace, killWait: killWait)
  }

  /// Returns whether `process` has exited: SIGTERM first, SIGKILL after `grace` seconds.
  static func terminate(_ process: Process, grace: TimeInterval, killWait: TimeInterval) async -> Bool {
    guard process.isRunning else { return true }
    process.terminate()
    if await waitForExit(process, within: grace) { return true }
    guard !Task.isCancelled else { return !process.isRunning }
    if process.isRunning { kill(process.processIdentifier, SIGKILL) }
    return await waitForExit(process, within: killWait)
  }

  private static func waitForExit(_ process: Process, within seconds: TimeInterval) async -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while process.isRunning {
      if Date() >= deadline || Task.isCancelled { return false }
      try? await Task.sleep(nanoseconds: 50_000_000)
    }
    return true
  }

  private func appendDiagnostic(_ data: Data) {
    lock.lock()
    recentError.append(data)
    if recentError.count > 8_192 {
      recentError = recentError.suffix(8_192)
    }
    lock.unlock()
  }
}

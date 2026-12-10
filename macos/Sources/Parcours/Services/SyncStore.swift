import Foundation

enum SyncWriteOutcome {
  case written(Data)
  case conflict(Data?)
}

final class SyncStore: @unchecked Sendable {
  static let legacyCollections = [
    "settings", "tasks", "vocabulary", "vocabularyReviews", "grammar",
    "writingProjects", "writingVersions", "errors", "errorRetests", "portfolioSlots",
  ]
  static let currentCollections = legacyCollections + [
    "sessions", "exerciseSets", "exerciseAttempts", "listeningAttempts",
    "localTranscripts", "aiAnalyses", "preferences",
  ]
  static let version4Collections = currentCollections + [
    "evidenceEvents", "skillStates", "vocabularyRelations", "verbs", "verbAttempts",
    "writingCorrections", "listeningScaffolds",
  ]
  static let version5Collections = version4Collections + ["materialStudies"]
  static let version6Collections = version5Collections + ["lessonStudies"]

  private let lock = NSLock()
  private let fileManager: FileManager
  private let stateURL: URL
  private let historyURL: URL
  private let dashboardSummaryWriter: DashboardSummaryWriter?
  private var stateData: Data?

  init(
    baseDirectory: URL? = nil,
    fileManager: FileManager = .default,
    dashboardSummaryURL: URL? = nil,
    dashboardNow: @escaping () -> Date = Date.init
  ) throws {
    self.fileManager = fileManager
    if let dashboardSummaryURL {
      dashboardSummaryWriter = DashboardSummaryWriter(
        destinationURL: dashboardSummaryURL,
        fileManager: fileManager,
        now: dashboardNow
      )
    } else {
      // 没有明确给出位置就不写：正式版不往自己档案以外的文件夹写学习摘要（用户 2026-12-10 定）。
      dashboardSummaryWriter = nil
    }
    let directory: URL
    if let baseDirectory {
      directory = baseDirectory
    } else {
      directory = try fileManager.url(
        for: .applicationSupportDirectory,
        in: .userDomainMask,
        appropriateFor: nil,
        create: true
      ).appendingPathComponent("Parcours", isDirectory: true)
    }
    stateURL = directory.appendingPathComponent("sync-state.json")
    historyURL = directory.appendingPathComponent("History", isDirectory: true)
    try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
    try fileManager.createDirectory(at: historyURL, withIntermediateDirectories: true)
    if fileManager.fileExists(atPath: stateURL.path) {
      let existing = try Data(contentsOf: stateURL)
      guard Self.revision(in: existing) != nil else {
        throw ServerError.invalidSync("现有同步档案损坏，已停止写入：\(stateURL.path)")
      }
      stateData = existing
      writeDashboardSummary(from: existing)
    }
  }

  func read() -> Data? {
    lock.withLock { stateData }
  }

  func write(requestData: Data) throws -> SyncWriteOutcome {
    try lock.withLock {
      guard let request = try JSONSerialization.jsonObject(with: requestData) as? [String: Any] else {
        throw ServerError.invalidSync("同步请求不是 JSON 对象。")
      }
      let baseRevision: Int?
      if request["baseRevision"] is NSNull || request["baseRevision"] == nil {
        baseRevision = nil
      } else if let number = request["baseRevision"] as? NSNumber {
        baseRevision = number.intValue
      } else {
        throw ServerError.invalidSync("baseRevision 无效。")
      }
      guard let modifiedAt = request["modifiedAt"] as? String, Self.isTimestamp(modifiedAt) else {
        throw ServerError.invalidSync("modifiedAt 无效。")
      }
      guard let payload = request["payload"] as? [String: Any],
            let schemaVersion = (payload["schemaVersion"] as? NSNumber)?.intValue,
            (2...6).contains(schemaVersion),
            let collections = payload["data"] as? [String: Any] else {
        throw ServerError.invalidSync("学习档案结构无效。")
      }
      let requiredCollections = schemaVersion == 6
        ? Self.version6Collections
        : schemaVersion == 5 ? Self.version5Collections
        : schemaVersion == 4 ? Self.version4Collections
        : schemaVersion == 3 ? Self.currentCollections : Self.legacyCollections
      guard requiredCollections.allSatisfy({ collections[$0] is [Any] }) else {
        throw ServerError.invalidSync("学习档案缺少版本 \(schemaVersion) 所需的数据集合。")
      }

      let currentRevision = stateData.flatMap(Self.revision(in:))
      guard currentRevision == baseRevision else { return .conflict(stateData) }

      let nextRevision = (currentRevision ?? 0) + 1
      let envelope: [String: Any] = [
        "revision": nextRevision,
        "modifiedAt": modifiedAt,
        "payload": payload,
      ]
      let nextData = try JSONSerialization.data(withJSONObject: envelope, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])

      if let stateData, let revision = currentRevision {
        let archive = historyURL.appendingPathComponent(String(format: "revision-%06d.json", revision))
        if !fileManager.fileExists(atPath: archive.path) {
          try stateData.write(to: archive, options: .atomic)
        }
      }
      try nextData.write(to: stateURL, options: .atomic)
      stateData = nextData
      try trimHistory()
      writeDashboardSummary(from: nextData)
      return .written(nextData)
    }
  }

  private func writeDashboardSummary(from data: Data) {
    guard let dashboardSummaryWriter else { return }
    do {
      try dashboardSummaryWriter.write(syncEnvelopeData: data)
    } catch {
      NSLog("看板摘要写入失败，完整学习档案仍可正常使用：%@", error.localizedDescription)
    }
  }

  private func trimHistory(limit: Int = 30) throws {
    let files = try fileManager.contentsOfDirectory(
      at: historyURL,
      includingPropertiesForKeys: [.contentModificationDateKey],
      options: [.skipsHiddenFiles]
    ).sorted { left, right in
      let leftDate = try? left.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
      let rightDate = try? right.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
      return (leftDate ?? .distantPast) > (rightDate ?? .distantPast)
    }
    for url in files.dropFirst(limit) { try fileManager.removeItem(at: url) }
  }

  private static func revision(in data: Data) -> Int? {
    guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return (object["revision"] as? NSNumber)?.intValue
  }

  private static func isTimestamp(_ value: String) -> Bool {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if fractional.date(from: value) != nil { return true }
    return ISO8601DateFormatter().date(from: value) != nil
  }
}

private extension NSLock {
  func withLock<T>(_ body: () throws -> T) rethrows -> T {
    lock()
    defer { unlock() }
    return try body()
  }
}

import Foundation
import Testing
@testable import Parcours

@Suite("DashboardSummaryWriter")
struct DashboardSummaryWriterTests {
  @Test
  func testSharedFrontendLearningWeekContract() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let repositoryRoot = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent()
    let fixturesURL = repositoryRoot.appendingPathComponent("tests/fixtures/learning-week-contract.json")
    let fixtures = try #require(
      JSONSerialization.jsonObject(with: Data(contentsOf: fixturesURL)) as? [[String: Any]]
    )

    for (index, fixture) in fixtures.enumerated() {
      let today = try #require(fixture["today"] as? String)
      let expectedWeek = try #require(fixture["expectedWeek"] as? Int)
      let now = timestamp("\(today)T04:00:00Z")
      var collections = emptyCollections()
      collections["settings"] = [["startDate": fixture["startDate"]!]]
      collections["tasks"] = fixture["tasks"]
      let summaryURL = directory.appendingPathComponent("contract-\(index).json")
      let writer = DashboardSummaryWriter(destinationURL: summaryURL, now: { now })
      try writer.write(syncEnvelopeData: syncEnvelope(collections: collections))
      let summary = try #require(
        JSONSerialization.jsonObject(with: Data(contentsOf: summaryURL)) as? [String: Any]
      )
      #expect(summary["activeWeek"] as? Int == expectedWeek,
              "\(fixture["name"] as? String ?? "shared fixture")")
    }
  }

  @Test
  func testSyncStoreWritesSanitizedTaipeiSummary() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let stateDirectory = directory.appendingPathComponent("state", isDirectory: true)
    let summaryURL = directory.appendingPathComponent("vault/parcours-dashboard.json")
    let now = timestamp("2026-08-30T04:00:00Z")
    let store = try SyncStore(
      baseDirectory: stateDirectory,
      dashboardSummaryURL: summaryURL,
      dashboardNow: { now }
    )

    var collections = emptyCollections()
    collections["settings"] = [[
      "id": "primary", "startDate": "2026-08-17",
      "currentLevel": "A2", "targetLevel": "B2",
    ]]
    collections["tasks"] = [
      [
        "id": "required-complete", "weekId": 1, "category": "grammar", "required": true,
        "status": "completed", "actualMinutes": 20, "plannedMinutes": 30,
        "completedAt": "2026-08-29T16:10:00.000Z", "title": "SECRET TASK TITLE",
      ],
      [
        "id": "required-open", "weekId": 1, "category": "grammar", "required": true,
        "status": "planned", "actualMinutes": 5, "plannedMinutes": 30,
      ],
      [
        "id": "optional", "weekId": 1, "category": "vocabulary", "required": false,
        "status": "skipped", "actualMinutes": 2, "plannedMinutes": 10,
      ],
      [
        "id": "current-calendar-week", "weekId": 2, "category": "grammar", "required": true,
        "status": "planned", "actualMinutes": 99, "plannedMinutes": 99,
      ],
    ]
    collections["sessions"] = [
      [
        "id": "today", "activeSeconds": 1_800,
        "activeSecondsByDate": ["2026-08-30": 1_800],
        "lastActiveAt": "2026-08-30T01:30:00.000Z",
      ],
      [
        "id": "previous-day", "activeSeconds": 900,
        "activeSecondsByDate": ["2026-08-29": 900],
        "lastActiveAt": "2026-08-29T15:30:00.000Z",
      ],
    ]
    collections["evidenceEvents"] = [[
      "id": "event", "occurredAt": "2026-08-30T03:30:00.000Z",
      "summary": "SECRET EVIDENCE SUMMARY",
    ]]
    collections["exerciseAttempts"] = [[
      "id": "exercise", "attemptedAt": "2026-08-30T02:00:00.000Z",
      "answer": "SECRET ANSWER",
    ]]
    collections["writingVersions"] = [[
      "id": "writing", "createdAt": "2026-08-30T02:30:00.000Z",
      "body": "SECRET WRITING BODY",
    ]]
    collections["vocabulary"] = [
      ["id": "due", "status": "learning", "nextReviewDate": "2026-08-30", "term": "SECRET TERM"],
      ["id": "future", "status": "learning", "nextReviewDate": "2026-08-31"],
      ["id": "mature", "status": "mature", "nextReviewDate": "2026-08-01"],
    ]
    collections["errors"] = [
      ["id": "due-error", "status": "pending", "nextRetestDate": "2026-08-30", "original": "SECRET ERROR"],
      ["id": "future-error", "status": "pending", "nextRetestDate": "2026-08-31"],
      ["id": "passed-error", "status": "passed", "nextRetestDate": "2026-08-01"],
    ]

    guard case .written = try store.write(requestData: syncRequest(collections: collections)) else {
      Issue.record("同步档案应写入成功")
      return
    }

    let summaryData = try Data(contentsOf: summaryURL)
    let summaryObject = try JSONSerialization.jsonObject(with: summaryData)
    let summary = try #require(summaryObject as? [String: Any])
    #expect(Set(summary.keys) == Set([
      "version", "source", "date", "updatedAt", "hasActivity", "activeMinutes",
      "currentLevel", "targetLevel", "activeWeek", "totalWeeks",
      "requiredCompleted", "requiredTotal", "actualMinutes", "plannedMinutes",
      "dueVocabulary", "dueErrors", "lastActiveAt",
    ]))
    #expect(summary["version"] as? Int == 1)
    #expect(summary["source"] as? String == "com.xiu.parcours")
    #expect(summary["date"] as? String == "2026-08-30")
    #expect(summary["updatedAt"] as? String == "2026-08-30T04:00:00.000Z")
    #expect(summary["hasActivity"] as? Bool == true)
    #expect(summary["activeMinutes"] as? Int == 30)
    #expect(summary["currentLevel"] as? String == "A2")
    #expect(summary["targetLevel"] as? String == "B2")
    #expect(summary["activeWeek"] as? Int == 1)
    #expect(summary["totalWeeks"] as? Int == 64)
    #expect(summary["requiredCompleted"] as? Int == 1)
    #expect(summary["requiredTotal"] as? Int == 2)
    #expect(summary["actualMinutes"] as? Int == 27)
    #expect(summary["plannedMinutes"] as? Int == 70)
    #expect(summary["dueVocabulary"] as? Int == 1)
    #expect(summary["dueErrors"] as? Int == 1)
    #expect(summary["lastActiveAt"] as? String == "2026-08-30T03:30:00.000Z")
    #expect(String(decoding: summaryData, as: UTF8.self).contains("SECRET") == false)
  }

  @Test
  func testEveryContractActivitySourceMarksTodayActive() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let now = timestamp("2026-08-30T04:00:00Z")
    let activityAt = "2026-08-29T16:05:00.000Z"
    let activityRecords: [(collection: String, record: [String: Any])] = [
      ("sessions", ["activeSeconds": 1, "activeSecondsByDate": ["2026-08-30": 1], "lastActiveAt": activityAt]),
      ("evidenceEvents", ["occurredAt": activityAt]),
      ("exerciseAttempts", ["attemptedAt": activityAt]),
      ("vocabularyReviews", ["attemptedAt": activityAt]),
      ("errorRetests", ["attemptedAt": activityAt]),
      ("verbAttempts", ["attemptedAt": activityAt]),
      ("listeningAttempts", ["createdAt": activityAt]),
      ("writingVersions", ["createdAt": activityAt]),
      ("tasks", ["completedAt": activityAt]),
    ]

    for (index, activity) in activityRecords.enumerated() {
      var collections = emptyCollections()
      collections[activity.collection] = [activity.record]
      let summaryURL = directory.appendingPathComponent("summary-\(index).json")
      let writer = DashboardSummaryWriter(destinationURL: summaryURL, now: { now })
      try writer.write(syncEnvelopeData: syncEnvelope(collections: collections))
      let summaryObject = try JSONSerialization.jsonObject(with: Data(contentsOf: summaryURL))
      let summary = try #require(summaryObject as? [String: Any])
      #expect(summary["hasActivity"] as? Bool == true)
      #expect(summary["lastActiveAt"] as? String == activityAt)
    }
  }

  @Test
  func testDailySessionMapPreventsCrossDayCompletionFromMovingMinutes() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let summaryURL = directory.appendingPathComponent("summary.json")
    let now = timestamp("2026-08-30T04:00:00Z")
    var collections = emptyCollections()
    collections["sessions"] = [[
      "id": "cross-day", "activeSeconds": 600,
      "activeSecondsByDate": ["2026-08-29": 600],
      "startedAt": "2026-08-29T15:50:00.000Z",
      "lastActiveAt": "2026-08-29T16:05:00.000Z",
    ]]

    let writer = DashboardSummaryWriter(destinationURL: summaryURL, now: { now })
    try writer.write(syncEnvelopeData: syncEnvelope(collections: collections))
    let summaryObject = try JSONSerialization.jsonObject(with: Data(contentsOf: summaryURL))
    let summary = try #require(summaryObject as? [String: Any])
    #expect(summary["hasActivity"] as? Bool == false)
    #expect(summary["activeMinutes"] as? Int == 0)
    #expect(summary["lastActiveAt"] as? String == "2026-08-29T16:05:00.000Z")
  }

  @Test
  func testLegacyCrossDaySessionIsIgnoredConservatively() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let summaryURL = directory.appendingPathComponent("summary.json")
    let now = timestamp("2026-08-30T04:00:00Z")
    var collections = emptyCollections()
    collections["sessions"] = [[
      "id": "legacy-cross-day", "activeSeconds": 600,
      "startedAt": "2026-08-29T15:50:00.000Z",
      "lastActiveAt": "2026-08-29T16:05:00.000Z",
    ]]

    let writer = DashboardSummaryWriter(destinationURL: summaryURL, now: { now })
    try writer.write(syncEnvelopeData: syncEnvelope(collections: collections))
    let summaryObject = try JSONSerialization.jsonObject(with: Data(contentsOf: summaryURL))
    let summary = try #require(summaryObject as? [String: Any])
    #expect(summary["hasActivity"] as? Bool == false)
    #expect(summary["activeMinutes"] as? Int == 0)
    #expect(summary["lastActiveAt"] is NSNull)
  }

  @Test
  func testDailySessionMapCountsOnlyTodaySlice() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let summaryURL = directory.appendingPathComponent("summary.json")
    let now = timestamp("2026-08-30T04:00:00Z")
    var collections = emptyCollections()
    collections["sessions"] = [[
      "id": "split-days", "activeSeconds": 420,
      "activeSecondsByDate": ["2026-08-29": 300, "2026-08-30": 120],
      "startedAt": "2026-08-29T15:55:00.000Z",
      "lastActiveAt": "2026-08-29T16:02:00.000Z",
    ]]

    let writer = DashboardSummaryWriter(destinationURL: summaryURL, now: { now })
    try writer.write(syncEnvelopeData: syncEnvelope(collections: collections))
    let summaryObject = try JSONSerialization.jsonObject(with: Data(contentsOf: summaryURL))
    let summary = try #require(summaryObject as? [String: Any])
    #expect(summary["hasActivity"] as? Bool == true)
    #expect(summary["activeMinutes"] as? Int == 2)
  }

  @Test
  func testLegacySameDaySessionStillCounts() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let summaryURL = directory.appendingPathComponent("summary.json")
    let now = timestamp("2026-08-30T04:00:00Z")
    var collections = emptyCollections()
    collections["sessions"] = [[
      "id": "legacy-same-day", "activeSeconds": 600,
      "startedAt": "2026-08-29T16:00:00.000Z",
      "lastActiveAt": "2026-08-29T16:10:00.000Z",
    ]]

    let writer = DashboardSummaryWriter(destinationURL: summaryURL, now: { now })
    try writer.write(syncEnvelopeData: syncEnvelope(collections: collections))
    let summaryObject = try JSONSerialization.jsonObject(with: Data(contentsOf: summaryURL))
    let summary = try #require(summaryObject as? [String: Any])
    #expect(summary["hasActivity"] as? Bool == true)
    #expect(summary["activeMinutes"] as? Int == 10)
    #expect(summary["lastActiveAt"] as? String == "2026-08-29T16:10:00.000Z")
  }

  @Test
  func testSummaryFailureDoesNotFailFullMirrorWrite() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let stateDirectory = directory.appendingPathComponent("state", isDirectory: true)
    let blockedParent = directory.appendingPathComponent("not-a-directory")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try Data("blocked".utf8).write(to: blockedParent)
    let summaryURL = blockedParent.appendingPathComponent("parcours-dashboard.json")
    let store = try SyncStore(baseDirectory: stateDirectory, dashboardSummaryURL: summaryURL)

    guard case .written = try store.write(requestData: syncRequest(collections: emptyCollections())) else {
      Issue.record("摘要失败不应改变完整档案写入结果")
      return
    }
    #expect(FileManager.default.fileExists(atPath: stateDirectory.appendingPathComponent("sync-state.json").path))
    #expect(store.read() != nil)
    #expect(FileManager.default.fileExists(atPath: summaryURL.path) == false)
  }

  @Test
  func testExistingMirrorCreatesSummaryAtStartupWithoutNewWrite() throws {
    let directory = temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let stateDirectory = directory.appendingPathComponent("state", isDirectory: true)
    let summaryURL = directory.appendingPathComponent("vault/parcours-dashboard.json")
    try FileManager.default.createDirectory(at: stateDirectory, withIntermediateDirectories: true)
    try syncEnvelope(collections: emptyCollections()).write(
      to: stateDirectory.appendingPathComponent("sync-state.json"),
      options: .atomic
    )
    let now = timestamp("2026-08-30T04:00:00Z")

    let store = try SyncStore(
      baseDirectory: stateDirectory,
      dashboardSummaryURL: summaryURL,
      dashboardNow: { now }
    )

    #expect(store.read() != nil)
    let summaryObject = try JSONSerialization.jsonObject(with: Data(contentsOf: summaryURL))
    let summary = try #require(summaryObject as? [String: Any])
    #expect(summary["version"] as? Int == 1)
    #expect(summary["date"] as? String == "2026-08-30")
    #expect(summary["hasActivity"] as? Bool == false)
    #expect(summary["lastActiveAt"] is NSNull)
  }

  private func emptyCollections() -> [String: Any] {
    Dictionary(uniqueKeysWithValues: SyncStore.version4Collections.map { ($0, [Any]()) })
  }

  private func syncRequest(collections: [String: Any]) throws -> Data {
    let request: [String: Any] = [
      "baseRevision": NSNull(),
      "modifiedAt": "2026-08-30T04:00:00.000Z",
      "payload": [
        "schemaVersion": 4,
        "exportedAt": "2026-08-30T04:00:00.000Z",
        "data": collections,
      ],
    ]
    return try JSONSerialization.data(withJSONObject: request)
  }

  private func syncEnvelope(collections: [String: Any]) throws -> Data {
    try JSONSerialization.data(withJSONObject: [
      "revision": 1,
      "modifiedAt": "2026-08-30T04:00:00.000Z",
      "payload": [
        "schemaVersion": 4,
        "exportedAt": "2026-08-30T04:00:00.000Z",
        "data": collections,
      ],
    ])
  }

  private func temporaryDirectory() -> URL {
    FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
  }

  private func timestamp(_ value: String) -> Date {
    ISO8601DateFormatter().date(from: value)!
  }
}

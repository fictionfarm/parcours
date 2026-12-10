import Foundation
import Testing
@testable import Parcours

@Suite("SyncStore")
struct SyncStoreTests {
  @Test
  func testWritesStateAndRejectsStaleRevision() throws {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    defer { try? FileManager.default.removeItem(at: directory) }

    let store = try SyncStore(baseDirectory: directory)
    let first = try request(baseRevision: nil, modifiedAt: "2026-07-19T01:00:00.000Z")
    guard case .written(let firstState) = try store.write(requestData: first) else {
      Issue.record("首次写入应成功")
      return
    }
    #expect(revision(in: firstState) == 1)

    let stale = try request(baseRevision: nil, modifiedAt: "2026-07-19T02:00:00.000Z")
    guard case .conflict(let current) = try store.write(requestData: stale) else {
      Issue.record("过期写入应产生冲突")
      return
    }
    #expect(current.flatMap(revision(in:)) == 1)

    let second = try request(baseRevision: 1, modifiedAt: "2026-07-19T03:00:00.000Z")
    guard case .written(let secondState) = try store.write(requestData: second) else {
      Issue.record("正确修订应写入")
      return
    }
    #expect(revision(in: secondState) == 2)
    #expect(FileManager.default.fileExists(atPath: directory.appendingPathComponent("History/revision-000001.json").path))
  }

  @Test
  func testAcceptsLegacySchemaAndRequiresAllCurrentCollections() throws {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    defer { try? FileManager.default.removeItem(at: directory) }

    let store = try SyncStore(baseDirectory: directory)
    let legacy = try request(baseRevision: nil, modifiedAt: "2026-07-19T01:00:00.000Z", schemaVersion: 2)
    guard case .written = try store.write(requestData: legacy) else {
      Issue.record("旧版同步档案应继续可迁移")
      return
    }

    let incomplete: [String: Any] = [
      "baseRevision": 1,
      "modifiedAt": "2026-07-19T02:00:00.000Z",
      "payload": [
        "schemaVersion": 3,
        "exportedAt": "2026-07-19T02:00:00.000Z",
        "data": Dictionary(uniqueKeysWithValues: SyncStore.legacyCollections.map { ($0, [Any]()) }),
      ],
    ]
    #expect(throws: ServerError.self) {
      _ = try store.write(requestData: JSONSerialization.data(withJSONObject: incomplete))
    }
  }

  private func request(baseRevision: Int?, modifiedAt: String, schemaVersion: Int = 3) throws -> Data {
    let collections = schemaVersion == 3 ? SyncStore.currentCollections : SyncStore.legacyCollections
    let emptyData = Dictionary(uniqueKeysWithValues: collections.map { ($0, [Any]()) })
    let object: [String: Any] = [
      "baseRevision": baseRevision as Any? ?? NSNull(),
      "modifiedAt": modifiedAt,
      "payload": [
        "schemaVersion": schemaVersion,
        "exportedAt": modifiedAt,
        "data": emptyData,
      ],
    ]
    return try JSONSerialization.data(withJSONObject: object)
  }

  @Test
  func testPreservesMaterialStudyAcrossNativeRestartWithoutRejectingOldV4() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = try SyncStore(baseDirectory: directory)
    let now = "2026-09-05T12:00:00.000Z"
    var collections = Dictionary(uniqueKeysWithValues: SyncStore.version4Collections.map { ($0, [Any]()) })
    func writeRequest(version: Int, revision: Any) throws -> Data {
      try JSONSerialization.data(withJSONObject: [
        "baseRevision": revision, "modifiedAt": now,
        "payload": ["schemaVersion": version, "exportedAt": now, "data": collections],
      ])
    }
    guard case .written = try store.write(requestData: writeRequest(version: 4, revision: NSNull())) else {
      Issue.record("旧版四的档案不需要新集合")
      return
    }
    #expect(throws: ServerError.self) {
      _ = try store.write(requestData: writeRequest(version: 5, revision: 1))
    }
    collections["materialStudies"] = [["id": "fi-first-meeting-v1", "outputDraft": "Bonjour.\nJe m’appelle Alex.", "attempts": [["answer": "sommes", "correct": true, "assisted": false]]]]
    guard case .written(let saved) = try store.write(requestData: writeRequest(version: 5, revision: 1)) else {
      Issue.record("新版五应保存教材学习")
      return
    }
    let reopened = try SyncStore(baseDirectory: directory)
    #expect(reopened.read() == saved)
    let envelope = try #require(JSONSerialization.jsonObject(with: saved) as? [String: Any])
    let payload = try #require(envelope["payload"] as? [String: Any])
    let data = try #require(payload["data"] as? [String: Any])
    let studies = try #require(data["materialStudies"] as? [[String: Any]])
    #expect(studies.count == 1)
    #expect(studies[0]["outputDraft"] as? String == "Bonjour.\nJe m’appelle Alex.")
  }

  private func revision(in data: Data) -> Int? {
    guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return (object["revision"] as? NSNumber)?.intValue
  }

  @Test
  func testPreservesGuidedDraftsInV6AndKeepsV5Readable() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = try SyncStore(baseDirectory: directory)
    let now = "2026-09-10T16:00:00.000Z"
    var collections = Dictionary(uniqueKeysWithValues: SyncStore.version5Collections.map { ($0, [Any]()) })
    func request(_ version: Int, _ revision: Any) throws -> Data {
      try JSONSerialization.data(withJSONObject: ["baseRevision": revision, "modifiedAt": now,
        "payload": ["schemaVersion": version, "exportedAt": now, "data": collections]])
    }
    guard case .written(let old) = try store.write(requestData: request(5, NSNull())) else {
      Issue.record("旧版五仍应可读取")
      return
    }
    #expect(throws: ServerError.self) { _ = try store.write(requestData: request(6, 1)) }
    #expect(store.read() == old)
    collections["lessonStudies"] = [["id": "guided-test", "unitId": "grammar-week-22", "phase": 2, "activityIndex": 1,
      "answers": ["w22-transform-core": "J’avais oublié l’horaire."], "checked": ["w22-transform-core": true]]]
    guard case .written(let saved) = try store.write(requestData: request(6, 1)) else {
      Issue.record("第六版应保留引导草稿")
      return
    }
    let reopened = try SyncStore(baseDirectory: directory)
    #expect(reopened.read() == saved)
    let envelope = try #require(JSONSerialization.jsonObject(with: saved) as? [String: Any])
    let payload = try #require(envelope["payload"] as? [String: Any])
    let data = try #require(payload["data"] as? [String: Any])
    let studies = try #require(data["lessonStudies"] as? [[String: Any]])
    #expect(studies[0]["answers"] as? [String: String] == ["w22-transform-core": "J’avais oublié l’horaire."])
    #expect(studies[0]["checked"] as? [String: Bool] == ["w22-transform-core": true])
  }
}

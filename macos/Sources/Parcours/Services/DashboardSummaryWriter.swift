import Foundation

struct ParcoursDashboardSummary: Encodable {
  let version: Int
  let source: String
  let date: String
  let updatedAt: String
  let hasActivity: Bool
  let activeMinutes: Int
  let currentLevel: String
  let targetLevel: String
  let activeWeek: Int
  let totalWeeks: Int
  let requiredCompleted: Int
  let requiredTotal: Int
  let actualMinutes: Int
  let plannedMinutes: Int
  let dueVocabulary: Int
  let dueErrors: Int
  let lastActiveAt: String?

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(version, forKey: .version)
    try container.encode(source, forKey: .source)
    try container.encode(date, forKey: .date)
    try container.encode(updatedAt, forKey: .updatedAt)
    try container.encode(hasActivity, forKey: .hasActivity)
    try container.encode(activeMinutes, forKey: .activeMinutes)
    try container.encode(currentLevel, forKey: .currentLevel)
    try container.encode(targetLevel, forKey: .targetLevel)
    try container.encode(activeWeek, forKey: .activeWeek)
    try container.encode(totalWeeks, forKey: .totalWeeks)
    try container.encode(requiredCompleted, forKey: .requiredCompleted)
    try container.encode(requiredTotal, forKey: .requiredTotal)
    try container.encode(actualMinutes, forKey: .actualMinutes)
    try container.encode(plannedMinutes, forKey: .plannedMinutes)
    try container.encode(dueVocabulary, forKey: .dueVocabulary)
    try container.encode(dueErrors, forKey: .dueErrors)
    if let lastActiveAt {
      try container.encode(lastActiveAt, forKey: .lastActiveAt)
    } else {
      try container.encodeNil(forKey: .lastActiveAt)
    }
  }

  private enum CodingKeys: String, CodingKey {
    case version, source, date, updatedAt, hasActivity, activeMinutes
    case currentLevel, targetLevel, activeWeek, totalWeeks
    case requiredCompleted, requiredTotal, actualMinutes, plannedMinutes
    case dueVocabulary, dueErrors, lastActiveAt
  }
}

struct DashboardSummaryWriter {
  private static let totalWeeks = 64
  private static let taipeiTimeZone = TimeZone(identifier: "Asia/Taipei")!

  private let destinationURL: URL
  private let fileManager: FileManager
  private let now: () -> Date

  init(
    destinationURL: URL,
    fileManager: FileManager = .default,
    now: @escaping () -> Date = Date.init
  ) {
    self.destinationURL = destinationURL
    self.fileManager = fileManager
    self.now = now
  }

  func write(syncEnvelopeData: Data) throws {
    let summary = try makeSummary(syncEnvelopeData: syncEnvelopeData)
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    let data = try encoder.encode(summary)
    try fileManager.createDirectory(
      at: destinationURL.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )
    try data.write(to: destinationURL, options: .atomic)
  }

  private func makeSummary(syncEnvelopeData: Data) throws -> ParcoursDashboardSummary {
    guard
      let envelope = try JSONSerialization.jsonObject(with: syncEnvelopeData) as? [String: Any],
      let payload = envelope["payload"] as? [String: Any],
      let collections = payload["data"] as? [String: Any]
    else {
      throw DashboardSummaryError.invalidSyncEnvelope
    }

    let generatedAt = now()
    let today = localDate(for: generatedAt)
    let timestampParser = DashboardTimestampParser()
    var taipeiCalendar = Calendar(identifier: .gregorian)
    taipeiCalendar.timeZone = Self.taipeiTimeZone
    let settings = records(named: "settings", in: collections).first
    let tasks = records(named: "tasks", in: collections)
    let activeWeek = activeWeekID(
      tasks: tasks,
      startDate: settings?["startDate"] as? String,
      today: today
    )
    let activeTasks = tasks.filter { integer($0["weekId"]) == activeWeek }
    let requiredTasks = activeTasks.filter { boolean($0["required"]) == true }

    let sessions = records(named: "sessions", in: collections)
    let sessionActivities = sessions.map {
      sessionActivity(
        $0,
        today: today,
        generatedAt: generatedAt,
        calendar: taipeiCalendar,
        timestampParser: timestampParser
      )
    }
    var otherActivityTimestamps: [String] = []
    for (collection, field) in [
      ("evidenceEvents", "occurredAt"),
      ("exerciseAttempts", "attemptedAt"),
      ("vocabularyReviews", "attemptedAt"),
      ("errorRetests", "attemptedAt"),
      ("verbAttempts", "attemptedAt"),
      ("listeningAttempts", "createdAt"),
      ("writingVersions", "createdAt"),
      ("tasks", "completedAt"),
    ] {
      otherActivityTimestamps.append(contentsOf: records(named: collection, in: collections).compactMap { $0[field] as? String })
    }

    let parsedSessionActivities = sessionActivities.compactMap { activity -> (String, Date)? in
      guard
        let timestamp = activity.lastActiveAt,
        let date = timestampParser.date(from: timestamp)
      else { return nil }
      return (timestamp, date)
    }
    let parsedOtherActivities = otherActivityTimestamps.compactMap { timestamp -> (String, Date)? in
      guard let date = timestampParser.date(from: timestamp) else { return nil }
      return (timestamp, date)
    }
    let parsedActivities = parsedSessionActivities + parsedOtherActivities
    let latestActivity = parsedActivities.max { $0.1 < $1.1 }?.0
    let hasActivity = sessionActivities.contains { $0.todaySeconds > 0 }
      || parsedOtherActivities.contains { taipeiCalendar.isDate($0.1, inSameDayAs: generatedAt) }
    let activeSeconds = sessionActivities.reduce(0) { $0 + $1.todaySeconds }

    let dueVocabulary = records(named: "vocabulary", in: collections).filter { entry in
      entry["status"] as? String == "learning" && isDue(entry["nextReviewDate"] as? String, today: today)
    }.count
    let dueErrors = records(named: "errors", in: collections).filter { entry in
      entry["status"] as? String == "pending" && isDue(entry["nextRetestDate"] as? String, today: today)
    }.count

    return ParcoursDashboardSummary(
      version: 1,
      source: "com.xiu.parcours",
      date: today,
      updatedAt: formatTimestamp(generatedAt),
      hasActivity: hasActivity,
      activeMinutes: Int((Double(activeSeconds) / 60).rounded()),
      currentLevel: currentLevel(from: settings),
      targetLevel: targetLevel(from: settings),
      activeWeek: activeWeek,
      totalWeeks: Self.totalWeeks,
      requiredCompleted: requiredTasks.filter { $0["status"] as? String == "completed" }.count,
      requiredTotal: requiredTasks.count,
      actualMinutes: activeTasks.reduce(0) { $0 + max(0, integer($1["actualMinutes"])) },
      plannedMinutes: activeTasks.reduce(0) { $0 + max(0, integer($1["plannedMinutes"])) },
      dueVocabulary: dueVocabulary,
      dueErrors: dueErrors,
      lastActiveAt: latestActivity
    )
  }

  private func activeWeekID(
    tasks: [[String: Any]],
    startDate: String?,
    today: String
  ) -> Int {
    let calendarWeek: Int
    if let startDate, let start = parseLocalDate(startDate), let current = parseLocalDate(today) {
      var calendar = Calendar(identifier: .gregorian)
      calendar.timeZone = Self.taipeiTimeZone
      let elapsedDays = calendar.dateComponents([.day], from: start, to: current).day ?? 0
      calendarWeek = min(Self.totalWeeks, max(1, elapsedDays / 7 + 1))
    } else {
      calendarWeek = 1
    }

    // Match taskQueue.activeLearningWeekId and learningPath.isCoreLearningTask:
    // activity completion, rather than elapsed calendar time, advances a course.
    return tasks.compactMap { task -> Int? in
      let weekID = integer(task["weekId"])
      let category = task["category"] as? String
      let isCore = weekID <= 2
        ? weekID == 1 && category == "grammar"
        : category != "review"
      guard
        boolean(task["required"]) == true,
        weekID >= 1,
        weekID <= Self.totalWeeks,
        isCore,
        task["status"] as? String != "completed",
        task["status"] as? String != "skipped"
      else { return nil }
      return weekID
    }.min() ?? calendarWeek
  }

  private func sessionActivity(
    _ session: [String: Any],
    today: String,
    generatedAt: Date,
    calendar: Calendar,
    timestampParser: DashboardTimestampParser
  ) -> DashboardSessionActivity {
    if let activeSecondsByDate = session["activeSecondsByDate"] as? [String: Any] {
      let totalSeconds = max(0, integer(session["activeSeconds"]))
      let dailyTotal = activeSecondsByDate.values.reduce(0) { $0 + max(0, integer($1)) }
      guard dailyTotal == totalSeconds else {
        return DashboardSessionActivity(todaySeconds: 0, lastActiveAt: nil)
      }
      return DashboardSessionActivity(
        todaySeconds: max(0, integer(activeSecondsByDate[today])),
        lastActiveAt: dailyTotal > 0 ? session["lastActiveAt"] as? String : nil
      )
    }

    let totalSeconds = max(0, integer(session["activeSeconds"]))
    guard
      totalSeconds > 0,
      let startedAt = session["startedAt"] as? String,
      let lastActiveAt = session["lastActiveAt"] as? String,
      let started = timestampParser.date(from: startedAt),
      let lastActive = timestampParser.date(from: lastActiveAt),
      calendar.isDate(started, inSameDayAs: lastActive)
    else { return DashboardSessionActivity(todaySeconds: 0, lastActiveAt: nil) }

    return DashboardSessionActivity(
      todaySeconds: calendar.isDate(started, inSameDayAs: generatedAt) ? totalSeconds : 0,
      lastActiveAt: lastActiveAt
    )
  }

  private func records(named name: String, in collections: [String: Any]) -> [[String: Any]] {
    guard let values = collections[name] as? [Any] else { return [] }
    return values.compactMap { $0 as? [String: Any] }
  }

  private func integer(_ value: Any?) -> Int {
    (value as? NSNumber)?.intValue ?? 0
  }

  private func boolean(_ value: Any?) -> Bool? {
    value as? Bool
  }

  private func isDue(_ value: String?, today: String) -> Bool {
    guard
      let value,
      value.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
    else { return false }
    return value <= today
  }

  private func currentLevel(from settings: [String: Any]?) -> String {
    guard
      let value = settings?["currentLevel"] as? String,
      ["diagnostic", "A1", "A2", "B1", "B2"].contains(value)
    else { return "diagnostic" }
    return value
  }

  private func targetLevel(from settings: [String: Any]?) -> String {
    guard
      let value = settings?["targetLevel"] as? String,
      ["A1", "A2", "B1", "B2"].contains(value)
    else { return "B2" }
    return value
  }

  private func localDate(for date: Date) -> String {
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = Self.taipeiTimeZone
    formatter.dateFormat = "yyyy-MM-dd"
    return formatter.string(from: date)
  }

  private func parseLocalDate(_ value: String) -> Date? {
    guard value.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil else { return nil }
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = Self.taipeiTimeZone
    formatter.dateFormat = "yyyy-MM-dd"
    formatter.isLenient = false
    guard let date = formatter.date(from: value), localDate(for: date) == value else { return nil }
    return date
  }

  private func formatTimestamp(_ date: Date) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.string(from: date)
  }
}

private struct DashboardTimestampParser {
  private let fractional: ISO8601DateFormatter
  private let standard: ISO8601DateFormatter

  init() {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    self.fractional = fractional
    self.standard = ISO8601DateFormatter()
  }

  func date(from value: String) -> Date? {
    fractional.date(from: value) ?? standard.date(from: value)
  }
}

private struct DashboardSessionActivity {
  let todaySeconds: Int
  let lastActiveAt: String?
}

private enum DashboardSummaryError: Error {
  case invalidSyncEnvelope
}

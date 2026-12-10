import Foundation

enum QuitSaveResult: Equatable {
  case saved
  /// The native host never started a learning page in this process.
  case notNeeded
  case failed(Failure)

  enum Failure: Equatable {
    case unavailable, draft, mirror, timedOut

    var message: String {
      switch self {
      case .unavailable: return "学习页面未能确认保存。"
      case .draft: return "当前练习草稿未能写入本地档案。"
      case .mirror: return "本地草稿已写入，但本机耐久镜像未能确认同步。"
      case .timedOut: return "等待保存超过 15 秒，尚未确认最新学习内容已保存。"
      }
    }
  }

  static func fromJavaScript(_ raw: Any?) -> QuitSaveResult {
    guard let value = raw as? [String: String] else { return .failed(.unavailable) }
    if value["status"] == "saved" { return .saved }
    guard value["status"] == "failed" else { return .failed(.unavailable) }
    switch value["stage"] {
    case "draft": return .failed(.draft)
    case "mirror": return .failed(.mirror)
    default: return .failed(.unavailable)
    }
  }
}

/// Completes once, even when WebKit replies after the bounded quit deadline.
@MainActor
final class QuitSaveRequest {
  private var completion: ((QuitSaveResult) -> Void)?
  private var timeout: DispatchWorkItem?

  static func run(timeout seconds: TimeInterval = 15,
                  operation: (@escaping (QuitSaveResult) -> Void) -> Void) async -> QuitSaveResult {
    await withCheckedContinuation { continuation in
      let request = QuitSaveRequest()
      request.completion = { continuation.resume(returning: $0) }
      let timeout = DispatchWorkItem { request.finish(.failed(.timedOut)) }
      request.timeout = timeout
      DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: timeout)
      operation { request.finish($0) }
    }
  }

  private func finish(_ result: QuitSaveResult) {
    guard let completion else { return }
    self.completion = nil
    timeout?.cancel()
    timeout = nil
    completion(result)
  }
}

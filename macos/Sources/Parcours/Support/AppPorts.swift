import Foundation

/// 每个 Parcours 副本固定使用的两个本机端口：页面与功能服务（Node，FeatureServer）和同步服务（LocalHTTPServer）。
///
/// 页面 origin 是 `http://127.0.0.1:<feature>`，WebKit 的 IndexedDB 与 localStorage 都按 origin 存放，
/// 所以同一个副本每次都必须用同一个端口；端口被占用时报错让用户重试，而不是改用下一个端口。
///
/// 规则（全部在这里，按优先级）：
/// 1. 环境变量 `PARCOURS_PORT`（功能端口）与可选的 `PARCOURS_SYNC_PORT`；
/// 2. Info.plist 的 `ParcoursPort` 与可选的 `ParcoursSyncPort`；
///    只给功能端口时，同步端口取功能端口减 1；
/// 3. 按 bundle id 的固定表：正式版 43782/43781（真实档案所在 origin，不得改动）、
///    QA 副本 43802/43801；
/// 4. 其他 bundle id（以及没有 bundle id 的测试进程）：由 bundle id 稳定散列到 44000–45998 的偶数功能端口，
///    同步端口为其减 1，与上表互不相同，且每次启动不变。
struct AppPorts: Equatable, Sendable {
  let feature: UInt16
  let sync: UInt16

  static let production = AppPorts(feature: 43_782, sync: 43_781)

  static let fixed: [String: AppPorts] = [
    "com.xiu.parcours": production,
    "com.xiu.parcours.qa": AppPorts(feature: 43_802, sync: 43_801),
  ]

  static let featureEnvironmentKey = "PARCOURS_PORT"
  static let syncEnvironmentKey = "PARCOURS_SYNC_PORT"
  static let featureInfoKey = "ParcoursPort"
  static let syncInfoKey = "ParcoursSyncPort"

  static var current: AppPorts {
    get throws {
      try resolve(
        bundleIdentifier: Bundle.main.bundleIdentifier,
        environment: ProcessInfo.processInfo.environment,
        info: Bundle.main.infoDictionary ?? [:]
      )
    }
  }

  static func resolve(
    bundleIdentifier: String?,
    environment: [String: String],
    info: [String: Any]
  ) throws -> AppPorts {
    if let raw = environment[featureEnvironmentKey], !raw.isEmpty {
      return try explicit(feature: raw, sync: environment[syncEnvironmentKey], source: featureEnvironmentKey)
    }
    if let raw = info[featureInfoKey] {
      return try explicit(feature: "\(raw)", sync: info[syncInfoKey].map { "\($0)" }, source: featureInfoKey)
    }
    let identifier = bundleIdentifier ?? ""
    if let ports = fixed[identifier] { return ports }
    return hashed(identifier)
  }

  static func hashed(_ identifier: String) -> AppPorts {
    // FNV-1a：跨启动、跨进程稳定（Swift 的 hashValue 每次启动随机，不能用）。
    var hash: UInt32 = 2_166_136_261
    for byte in identifier.utf8 {
      hash ^= UInt32(byte)
      hash = hash &* 16_777_619
    }
    let feature = UInt16(44_000 + Int(hash % 1_000) * 2)
    return AppPorts(feature: feature, sync: feature - 1)
  }

  private static func explicit(feature rawFeature: String, sync rawSync: String?, source: String) throws -> AppPorts {
    guard let feature = port(rawFeature) else { throw AppPortsError.invalid(source, rawFeature) }
    let sync: UInt16
    if let rawSync, !rawSync.isEmpty {
      guard let value = port(rawSync) else { throw AppPortsError.invalid(source == featureEnvironmentKey ? syncEnvironmentKey : syncInfoKey, rawSync) }
      sync = value
    } else {
      sync = feature - 1
    }
    guard sync != feature, sync >= 1_024 else { throw AppPortsError.invalid(source, rawFeature) }
    return AppPorts(feature: feature, sync: sync)
  }

  private static func port(_ raw: String) -> UInt16? {
    guard let value = UInt16(raw.trimmingCharacters(in: .whitespaces)), value >= 1_025 else { return nil }
    return value
  }
}

enum AppPortsError: LocalizedError, Equatable {
  case invalid(String, String)

  var errorDescription: String? {
    switch self {
    case .invalid(let key, let value):
      "端口设置 \(key)=\(value) 无效：需要 1025–65535 之间的整数，且功能端口与同步端口不同。"
    }
  }
}

import Darwin
import Foundation
import Testing
@testable import Parcours

@Suite("AppPorts")
struct AppPortsTests {
  @Test
  func productionKeepsItsOriginalPorts() throws {
    let ports = try AppPorts.resolve(bundleIdentifier: "com.xiu.parcours", environment: [:], info: [:])
    #expect(ports == AppPorts(feature: 43_782, sync: 43_781))
    #expect(FeatureServer.preferredPort == 43_782)
    #expect(LocalHTTPServer.preferredPort == 43_781)
  }

  @Test
  func everyKnownBundleHasDistinctFixedPorts() throws {
    let resolved = try ["com.xiu.parcours", "com.xiu.parcours.qa"].map {
      try AppPorts.resolve(bundleIdentifier: $0, environment: [:], info: [:])
    }
    #expect(resolved[1] == AppPorts(feature: 43_802, sync: 43_801))
    let all = resolved.flatMap { [$0.feature, $0.sync] }
    #expect(Set(all).count == all.count)
    // Resolving again gives the same ports: the page origin never changes between launches.
    #expect(try AppPorts.resolve(bundleIdentifier: "com.xiu.parcours.qa", environment: [:], info: [:]) == resolved[1])
  }

  @Test
  func unknownBundlesGetAStablePortOutsideTheFixedTable() throws {
    let first = try AppPorts.resolve(bundleIdentifier: "com.example.copy", environment: [:], info: [:])
    #expect(first == AppPorts.hashed("com.example.copy"))
    #expect(first.feature >= 44_000 && first.feature <= 45_998)
    #expect(first.sync == first.feature - 1)
    let fixed = AppPorts.fixed.values.flatMap { [$0.feature, $0.sync] }
    #expect(!fixed.contains(first.feature) && !fixed.contains(first.sync))
    #expect(try AppPorts.resolve(bundleIdentifier: nil, environment: [:], info: [:]) == AppPorts.hashed(""))
  }

  @Test
  func environmentOverridesInfoPlistWhichOverridesTheTable() throws {
    let info: [String: Any] = ["ParcoursPort": 47_000]
    #expect(try AppPorts.resolve(bundleIdentifier: "com.xiu.parcours.qa", environment: [:], info: info)
      == AppPorts(feature: 47_000, sync: 46_999))
    #expect(try AppPorts.resolve(bundleIdentifier: "com.xiu.parcours.qa", environment: ["PARCOURS_PORT": "48000"], info: info)
      == AppPorts(feature: 48_000, sync: 47_999))
    #expect(try AppPorts.resolve(
      bundleIdentifier: "com.xiu.parcours.qa",
      environment: ["PARCOURS_PORT": "48000", "PARCOURS_SYNC_PORT": "48100"],
      info: [:]
    ) == AppPorts(feature: 48_000, sync: 48_100))
    #expect(try AppPorts.resolve(bundleIdentifier: nil, environment: [:], info: ["ParcoursPort": "47010", "ParcoursSyncPort": "47011"])
      == AppPorts(feature: 47_010, sync: 47_011))
  }

  @Test
  func invalidOverridesAreRefusedInsteadOfIgnored() {
    for environment in [["PARCOURS_PORT": "abc"], ["PARCOURS_PORT": "80"], ["PARCOURS_PORT": "70000"],
                        ["PARCOURS_PORT": "48000", "PARCOURS_SYNC_PORT": "48000"]] {
      #expect(throws: AppPortsError.self) {
        try AppPorts.resolve(bundleIdentifier: "com.xiu.parcours", environment: environment, info: [:])
      }
    }
  }

  @Test
  func occupiedFixedPortIsReportedNotSkipped() throws {
    let descriptor = Darwin.socket(AF_INET, SOCK_STREAM, 0)
    #expect(descriptor >= 0)
    var reuse: Int32 = 1
    _ = setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_port = 0
    address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
    let bound = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    #expect(bound == 0)
    #expect(Darwin.listen(descriptor, 4) == 0)
    var length = socklen_t(MemoryLayout<sockaddr_in>.size)
    _ = withUnsafeMutablePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.getsockname(descriptor, $0, &length) }
    }
    let port = UInt16(bigEndian: address.sin_port)

    #expect(throws: LoopbackPortError.occupied(port)) { try LoopbackPort.requireAvailable(port) }
    let message = LoopbackPortError.occupied(port).errorDescription ?? ""
    #expect(message.contains("端口 \(port) 被占用"))
    #expect(message.contains("重试"))

    Darwin.close(descriptor)
    // Once the other copy quits, the same port is available again (retry works).
    try LoopbackPort.requireAvailable(port)
  }
}

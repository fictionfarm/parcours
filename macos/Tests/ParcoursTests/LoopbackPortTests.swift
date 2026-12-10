import Darwin
import Foundation
import Testing
@testable import Parcours

@Suite("LoopbackPort")
struct LoopbackPortTests {
  @Test
  func reusesPreferredPortLeftInServerSideTimeWait() throws {
    let listener = try makeListener()
    let port = try boundPort(of: listener)

    let client = Darwin.socket(AF_INET, SOCK_STREAM, 0)
    #expect(client >= 0)
    var address = loopbackAddress(port: port)
    let connected = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.connect(client, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    #expect(connected == 0)

    let accepted = Darwin.accept(listener, nil, nil)
    #expect(accepted >= 0)

    // 服务端先关闭已接受的连接，TIME_WAIT 留在服务端端口上（与 App 退出时 Node 服务的情形一致）。
    Darwin.close(accepted)
    var buffer = [UInt8](repeating: 0, count: 1)
    _ = Darwin.read(client, &buffer, 1)
    Darwin.close(client)
    Darwin.close(listener)

    let chosen = try LoopbackPort.firstAvailable(preferred: port)
    #expect(chosen == port)
  }

  @Test
  func skipsPortWithActiveListener() throws {
    let listener = try makeListener()
    defer { Darwin.close(listener) }
    let port = try boundPort(of: listener)

    let chosen = try LoopbackPort.firstAvailable(preferred: port)
    #expect(chosen != port)
    #expect(chosen > port)
  }
}

private struct SocketFailure: Error {
  let step: String
  let code: Int32
}

private func loopbackAddress(port: UInt16) -> sockaddr_in {
  var address = sockaddr_in()
  address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
  address.sin_family = sa_family_t(AF_INET)
  address.sin_port = in_port_t(port).bigEndian
  address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
  return address
}

/// 在 127.0.0.1 的系统分配端口上监听，带 SO_REUSEADDR（与 LocalHTTPServer、Node 的 listen 一致）。
private func makeListener() throws -> Int32 {
  let descriptor = Darwin.socket(AF_INET, SOCK_STREAM, 0)
  guard descriptor >= 0 else { throw SocketFailure(step: "socket", code: errno) }
  var reuse: Int32 = 1
  guard setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size)) == 0 else {
    Darwin.close(descriptor)
    throw SocketFailure(step: "setsockopt", code: errno)
  }
  var address = loopbackAddress(port: 0)
  let bound = withUnsafePointer(to: &address) { pointer in
    pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
      Darwin.bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
    }
  }
  guard bound == 0, Darwin.listen(descriptor, 4) == 0 else {
    Darwin.close(descriptor)
    throw SocketFailure(step: "bind/listen", code: errno)
  }
  return descriptor
}

private func boundPort(of descriptor: Int32) throws -> UInt16 {
  var address = sockaddr_in()
  var length = socklen_t(MemoryLayout<sockaddr_in>.size)
  let result = withUnsafeMutablePointer(to: &address) { pointer in
    pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
      Darwin.getsockname(descriptor, $0, &length)
    }
  }
  guard result == 0 else { throw SocketFailure(step: "getsockname", code: errno) }
  return UInt16(bigEndian: address.sin_port)
}

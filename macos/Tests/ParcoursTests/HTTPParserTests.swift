import Darwin
import XCTest
@testable import Parcours

final class HTTPParserTests: XCTestCase {
  private func request(_ contentLength: String, body: String = "") -> Data {
    Data("PUT /api/sync/state HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: \(contentLength)\r\n\r\n\(body)".utf8)
  }

  func testHugeContentLengthIsRefusedInsteadOfOverflowing() {
    XCTAssertThrowsError(try HTTPParser.expectedLength(in: request("9223372036854775807")))
    XCTAssertThrowsError(try HTTPParser.expectedLength(in: request("99999999999999999999999")))
    XCTAssertThrowsError(try HTTPParser.parse(request("9223372036854775807")))
    XCTAssertThrowsError(try HTTPParser.expectedLength(in: request(String(HTTPParser.maxBodySize + 1))))
  }

  func testNegativeOrMalformedContentLengthIsRefused() {
    XCTAssertThrowsError(try HTTPParser.expectedLength(in: request("-5")))
    XCTAssertThrowsError(try HTTPParser.expectedLength(in: request("+5")))
    XCTAssertThrowsError(try HTTPParser.expectedLength(in: request("5x")))
    XCTAssertThrowsError(try HTTPParser.parse(request("-1")))
  }

  func testOrdinaryRequestsStillParse() throws {
    let data = request("7", body: "{\"a\":1}")
    let headerEnd = try XCTUnwrap(data.range(of: HTTPParser.headerTerminator)).upperBound
    XCTAssertEqual(try HTTPParser.expectedLength(in: data), headerEnd + 7)
    let parsed = try HTTPParser.parse(data)
    XCTAssertEqual(parsed.method, "PUT")
    XCTAssertEqual(String(decoding: parsed.body, as: UTF8.self), "{\"a\":1}")
    XCTAssertEqual(try HTTPParser.expectedLength(in: Data("GET / HTTP/1.1\r\n\r\n".utf8)), 18)
    XCTAssertNil(try HTTPParser.expectedLength(in: Data("GET / HTTP/1.1\r\nHost: x".utf8)))
  }

  func testEndlessHeadersAreRefused() {
    let data = Data(("GET / HTTP/1.1\r\nX: " + String(repeating: "a", count: HTTPParser.maxHeaderSize + 1)).utf8)
    XCTAssertThrowsError(try HTTPParser.expectedLength(in: data))
  }

  func testClientSocketsTimeOutInsteadOfBlockingForever() {
    var pair: [Int32] = [-1, -1]
    XCTAssertEqual(socketpair(AF_UNIX, SOCK_STREAM, 0, &pair), 0)
    defer { close(pair[0]); close(pair[1]) }
    XCTAssertTrue(LocalHTTPServer.applyTimeouts(to: pair[0], seconds: 0.2))
    var buffer = [UInt8](repeating: 0, count: 16)
    let started = Date()
    let count = recv(pair[0], &buffer, buffer.count, 0)
    let failure = errno
    XCTAssertEqual(count, -1)
    XCTAssertTrue(failure == EAGAIN || failure == EWOULDBLOCK)
    XCTAssertLessThan(Date().timeIntervalSince(started), 5)
  }
}

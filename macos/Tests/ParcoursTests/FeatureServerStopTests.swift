import XCTest
@testable import Parcours

/// XCTest (run on its own, not in parallel with the Swift Testing suites): a child process spawned
/// while another test opens a socket can briefly inherit it and make AppPorts' port check flaky.
final class FeatureServerStopTests: XCTestCase {
  func testTerminateWaitsForExitAfterSIGTERM() async throws {
    let polite = Process()
    polite.executableURL = URL(fileURLWithPath: "/bin/sleep")
    polite.arguments = ["30"]
    try polite.run()
    let exited = await FeatureServer.terminate(polite, grace: 5, killWait: 2)
    XCTAssertTrue(exited)
    XCTAssertFalse(polite.isRunning)
  }

  func testTerminateEscalatesToSIGKILLWhenSIGTERMIsIgnored() async throws {
    // Ignores SIGTERM, like a Node process stuck in its shutdown: only SIGKILL stops it.
    let stubborn = Process()
    stubborn.executableURL = URL(fileURLWithPath: "/bin/sh")
    stubborn.arguments = ["-c", "trap '' TERM; while :; do /bin/sleep 1; done"]
    try stubborn.run()
    try await Task.sleep(nanoseconds: 200_000_000)
    let started = Date()
    let exited = await FeatureServer.terminate(stubborn, grace: 0.5, killWait: 3)
    XCTAssertTrue(exited)
    XCTAssertFalse(stubborn.isRunning)
    XCTAssertEqual(stubborn.terminationReason, .uncaughtSignal)
    XCTAssertEqual(stubborn.terminationStatus, SIGKILL)
    XCTAssertGreaterThanOrEqual(Date().timeIntervalSince(started), 0.5)
  }
}

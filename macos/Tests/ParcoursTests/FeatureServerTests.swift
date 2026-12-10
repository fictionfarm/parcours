import Foundation
import Testing
@testable import Parcours

@Suite("FeatureServer")
struct FeatureServerTests {
  @Test
  func acceptsRuntimeFromStandardHelpersDirectory() throws {
    let contents = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
      .appendingPathComponent("Contents", isDirectory: true)
    let resources = contents.appendingPathComponent("Resources", isDirectory: true)
    let helper = contents.appendingPathComponent("Helpers/ParcoursRuntime", isDirectory: false)
    let applicationRoot = resources.appendingPathComponent("RuntimeApp", isDirectory: true)
    let requiredDirectories = [
      helper.deletingLastPathComponent(),
      applicationRoot.appendingPathComponent("server", isDirectory: true),
      applicationRoot.appendingPathComponent("dist", isDirectory: true),
      applicationRoot.appendingPathComponent("node_modules", isDirectory: true),
    ]
    defer { try? FileManager.default.removeItem(at: contents.deletingLastPathComponent()) }

    for directory in requiredDirectories {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }
    #expect(FileManager.default.createFile(atPath: helper.path, contents: Data("#!/bin/sh\n".utf8)))
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: helper.path)
    #expect(FileManager.default.createFile(
      atPath: applicationRoot.appendingPathComponent("server/index.mjs").path,
      contents: Data()
    ))
    #expect(FileManager.default.createFile(
      atPath: applicationRoot.appendingPathComponent("dist/index.html").path,
      contents: Data()
    ))

    _ = try FeatureServer(resourceRoot: resources)
  }

  @Test
  func passesBundledContentLibraryOnlyWhenPresent() throws {
    let resources = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
      .appendingPathComponent("Resources", isDirectory: true)
    try FileManager.default.createDirectory(at: resources, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: resources.deletingLastPathComponent()) }

    #expect(FeatureServer.bundledContentLibrary(resourceRoot: resources) == nil)

    let file = resources.appendingPathComponent("ContentLibrary", isDirectory: false)
    #expect(FileManager.default.createFile(atPath: file.path, contents: Data()))
    #expect(FeatureServer.bundledContentLibrary(resourceRoot: resources) == nil)
    try FileManager.default.removeItem(at: file)

    let library = resources.appendingPathComponent("ContentLibrary", isDirectory: true)
    try FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
    #expect(FeatureServer.bundledContentLibrary(resourceRoot: resources)?.path == library.path)
  }

  @Test
  func rejectsIncompleteBundledRuntime() throws {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }

    #expect(throws: FeatureServerError.self) {
      _ = try FeatureServer(resourceRoot: directory)
    }
  }

  @Test
  func diagnosticReaderRemovesItselfAtEndOfFile() async throws {
    let pipe = Pipe()
    let received = LockedData()
    FeatureServer.readDiagnostics(from: pipe.fileHandleForReading) { received.append($0) }
    pipe.fileHandleForWriting.write(Data("erreur inventée\n".utf8))
    try pipe.fileHandleForWriting.close()

    let deadline = Date().addingTimeInterval(5)
    while pipe.fileHandleForReading.readabilityHandler != nil, Date() < deadline {
      try await Task.sleep(nanoseconds: 20_000_000)
    }
    #expect(pipe.fileHandleForReading.readabilityHandler == nil)
    #expect(received.text == "erreur inventée\n")
  }
}

private final class LockedData: @unchecked Sendable {
  private let lock = NSLock()
  private var data = Data()

  func append(_ chunk: Data) {
    lock.lock()
    data.append(chunk)
    lock.unlock()
  }

  var text: String {
    lock.lock()
    defer { lock.unlock() }
    return String(decoding: data, as: UTF8.self)
  }
}

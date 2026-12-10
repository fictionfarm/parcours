import Compression
import Foundation
import UniformTypeIdentifiers
import XCTest
@testable import Parcours

/// A made-up Apple Books style EPUB folder, packed and read back.
final class EpubFolderArchiveTests: XCTestCase {
  private var scratch: URL!

  override func setUpWithError() throws {
    scratch = FileManager.default.temporaryDirectory.appendingPathComponent("EpubFolderArchiveTests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: scratch)
  }

  private func makePackage() throws -> URL {
    let book = scratch.appendingPathComponent("Conte inventé.epub", isDirectory: true)
    let files: [String: String] = [
      "mimetype": "application/epub+zip",
      "META-INF/container.xml": #"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#,
      "OEBPS/content.opf": #"<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Conte inventé</dc:title></metadata><manifest><item id="c1" href="chapitre.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>"#,
      "OEBPS/chapitre.xhtml": "<html><body><p>" + String(repeating: "Nina dessine un toit bleu au bord de la mer. ", count: 40) + "</p></body></html>",
      "OEBPS/style.css": "p { margin: 0 }",
      "OEBPS/images/cover.png": "not really a picture",
      "iTunesMetadata.plist": "<plist/>",
    ]
    for (name, text) in files {
      let url = book.appendingPathComponent(name)
      try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      try Data(text.utf8).write(to: url)
    }
    let outside = scratch.appendingPathComponent("secret.xhtml")
    try Data("<p>hors du livre</p>".utf8).write(to: outside)
    try FileManager.default.createSymbolicLink(at: book.appendingPathComponent("OEBPS/lien.xhtml"), withDestinationURL: outside)
    return book
  }

  func testOpenPanelAcceptsTheFolderPackage() throws {
    let book = try makePackage()
    let type = try XCTUnwrap(book.resourceValues(forKeys: [.contentTypeKey]).contentType)
    XCTAssertTrue(ParcoursOpenPanel.allowedContentTypes.contains { type.conforms(to: $0) }, "\(type.identifier) is not selectable")
    XCTAssertTrue(EpubFolderArchive.isFolderPackage(book))
    XCTAssertFalse(EpubFolderArchive.isFolderPackage(scratch))
  }

  func testPacksMimetypeFirstThenOnlyTheTextAndSkipsLinks() throws {
    let book = try makePackage()
    let file = try EpubFolderArchive.export(book, temporaryDirectory: scratch)
    XCTAssertEqual(file.lastPathComponent, "Conte inventé.epub")
    let zip = try Data(contentsOf: file)

    // EPUB OCF: the first entry is `mimetype`, stored, so its bytes sit at offset 38.
    XCTAssertEqual(zip.subdata(in: 30..<38), Data("mimetype".utf8))
    XCTAssertEqual(zip.subdata(in: 38..<58), Data("application/epub+zip".utf8))
    XCTAssertEqual(zip.readUInt16(8), 0)

    let entries = try readZip(zip)
    XCTAssertEqual(entries.map(\.name), ["mimetype", "META-INF/container.xml", "OEBPS/chapitre.xhtml", "OEBPS/content.opf"])
    let chapter = try XCTUnwrap(entries.first { $0.name == "OEBPS/chapitre.xhtml" })
    XCTAssertEqual(chapter.method, 8)
    XCTAssertEqual(String(decoding: chapter.data, as: UTF8.self), try String(contentsOf: book.appendingPathComponent("OEBPS/chapitre.xhtml"), encoding: .utf8))
    XCTAssertEqual(CRC32.checksum(chapter.data), chapter.crc)
  }

  func testMimetypeThatIsASymbolicLinkIsNotReadThrough() throws {
    let book = try makePackage()
    let mimetype = book.appendingPathComponent("mimetype")
    let secret = scratch.appendingPathComponent("clé-inventée.txt")
    try Data("SECRET-INVENTE".utf8).write(to: secret)
    try FileManager.default.removeItem(at: mimetype)
    try FileManager.default.createSymbolicLink(at: mimetype, withDestinationURL: secret)

    XCTAssertNil(EpubFolderArchive.packageMimetype(in: book))
    let zip = try EpubFolderArchive.archive(book)
    XCTAssertEqual(zip.subdata(in: 38..<58), Data("application/epub+zip".utf8))
    XCTAssertNil(zip.range(of: Data("SECRET-INVENTE".utf8)))
  }

  func testOversizedOrNonRegularMimetypeFallsBackToTheStandardValue() throws {
    let book = try makePackage()
    let mimetype = book.appendingPathComponent("mimetype")
    try Data(repeating: 0x61, count: EpubFolderArchive.mimetypeSizeLimit + 1).write(to: mimetype)
    XCTAssertNil(EpubFolderArchive.packageMimetype(in: book))
    XCTAssertEqual(try EpubFolderArchive.archive(book).subdata(in: 38..<58), Data("application/epub+zip".utf8))

    try Data(repeating: 0x61, count: EpubFolderArchive.mimetypeSizeLimit).write(to: mimetype)
    XCTAssertEqual(EpubFolderArchive.packageMimetype(in: book)?.count, EpubFolderArchive.mimetypeSizeLimit)

    try FileManager.default.removeItem(at: mimetype)
    try FileManager.default.createDirectory(at: mimetype, withIntermediateDirectories: false)
    XCTAssertNil(EpubFolderArchive.packageMimetype(in: book))
  }

  func testRefusesAFolderWithoutText() throws {
    let empty = scratch.appendingPathComponent("Vide.epub", isDirectory: true)
    try FileManager.default.createDirectory(at: empty.appendingPathComponent("images"), withIntermediateDirectories: true)
    try Data("png".utf8).write(to: empty.appendingPathComponent("images/a.png"))
    XCTAssertThrowsError(try EpubFolderArchive.archive(empty))
  }

  func testRemovesOnlyOldExports() throws {
    let exports = scratch.appendingPathComponent(EpubFolderArchive.exportFolderName, isDirectory: true)
    let old = exports.appendingPathComponent("old", isDirectory: true)
    let recent = exports.appendingPathComponent("recent", isDirectory: true)
    try FileManager.default.createDirectory(at: old, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: recent, withIntermediateDirectories: true)
    try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -3 * 24 * 60 * 60)], ofItemAtPath: old.path)
    EpubFolderArchive.removeOldExports(in: exports)
    XCTAssertFalse(FileManager.default.fileExists(atPath: old.path))
    XCTAssertTrue(FileManager.default.fileExists(atPath: recent.path))
  }

  func testCRC32MatchesTheStandardCheckValue() {
    XCTAssertEqual(CRC32.checksum(Data("123456789".utf8)), 0xCBF4_3926)
  }

  // MARK: - A small zip reader for the test

  private struct Entry { let name: String; let method: UInt16; let crc: UInt32; let data: Data }

  private func readZip(_ zip: Data) throws -> [Entry] {
    var entries: [Entry] = []
    var offset = 0
    while offset + 30 <= zip.count, zip.readUInt32(offset) == 0x0403_4b50 {
      let method = zip.readUInt16(offset + 8)
      let crc = zip.readUInt32(offset + 14)
      let packed = Int(zip.readUInt32(offset + 18))
      let size = Int(zip.readUInt32(offset + 22))
      let nameLength = Int(zip.readUInt16(offset + 26))
      let extra = Int(zip.readUInt16(offset + 28))
      let name = String(decoding: zip.subdata(in: offset + 30..<offset + 30 + nameLength), as: UTF8.self)
      let start = offset + 30 + nameLength + extra
      let stored = zip.subdata(in: start..<start + packed)
      let data = method == 8 ? try inflate(stored, size: size) : stored
      entries.append(Entry(name: name, method: method, crc: crc, data: data))
      offset = start + packed
    }
    return entries
  }

  private func inflate(_ data: Data, size: Int) throws -> Data {
    var output = Data(count: size)
    let written = output.withUnsafeMutableBytes { out in
      data.withUnsafeBytes { input in
        compression_decode_buffer(out.bindMemory(to: UInt8.self).baseAddress!, size, input.bindMemory(to: UInt8.self).baseAddress!, data.count, nil, COMPRESSION_ZLIB)
      }
    }
    XCTAssertEqual(written, size)
    return output
  }
}

private extension Data {
  func readUInt16(_ at: Int) -> UInt16 { UInt16(self[startIndex + at]) | UInt16(self[startIndex + at + 1]) << 8 }
  func readUInt32(_ at: Int) -> UInt32 { UInt32(readUInt16(at)) | UInt32(readUInt16(at + 2)) << 16 }
}

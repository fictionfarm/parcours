import Compression
import Darwin
import Foundation

/// Apple Books exports an EPUB as a folder package (`Livre.epub/` with `mimetype`, `META-INF/`
/// and the XHTML inside) instead of one zip file. A web page can only upload files, so before the
/// open panel hands such a folder to the page, it is packed here, on this Mac, into a standard EPUB:
/// `mimetype` first and stored, then the text the importer reads (container, OPF, NCX, XHTML),
/// deflated. Pictures, fonts and style sheets are left out: the importer reads only the text, and
/// leaving them out keeps the file under the import size limit. Symbolic links are skipped.
enum EpubFolderArchive {
  enum Failure: LocalizedError {
    case notAPackage
    case noText
    case tooLarge

    var errorDescription: String? {
      switch self {
      case .notAPackage: "这个文件夹不是 EPUB。"
      case .noText: "这个 EPUB 文件夹里没有找到正文。"
      case .tooLarge: "这个 EPUB 文件夹的正文太大，没法打包导入。"
      }
    }
  }

  /// Text entries larger than this are not packed (the importer refuses books over 50 MB anyway).
  static let sizeLimit = 50 * 1024 * 1024
  static let exportFolderName = "ParcoursEpubExports"
  private static let textExtensions: Set<String> = ["opf", "ncx", "xhtml", "html", "htm", "xml"]

  static func isFolderPackage(_ url: URL) -> Bool {
    guard url.pathExtension.lowercased() == "epub" else { return false }
    var isDirectory: ObjCBool = false
    return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) && isDirectory.boolValue
  }

  /// Packs `folder` into `<temporary>/ParcoursEpubExports/<uuid>/<same name>.epub` and returns that file.
  static func export(_ folder: URL, temporaryDirectory: URL = FileManager.default.temporaryDirectory) throws -> URL {
    let exports = temporaryDirectory.appendingPathComponent(exportFolderName, isDirectory: true)
    removeOldExports(in: exports)
    let target = exports
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
      .appendingPathComponent(folder.lastPathComponent, isDirectory: false)
    try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
    try archive(folder).write(to: target, options: .atomic)
    return target
  }

  /// Exports from earlier panels are kept for a day so an upload still in flight can finish.
  static func removeOldExports(in exports: URL, olderThan age: TimeInterval = 24 * 60 * 60, now: Date = Date()) {
    let manager = FileManager.default
    guard let entries = try? manager.contentsOfDirectory(at: exports, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
    for entry in entries {
      let modified = (try? entry.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? now
      if now.timeIntervalSince(modified) > age { try? manager.removeItem(at: entry) }
    }
  }

  static func archive(_ folder: URL) throws -> Data {
    guard isFolderPackage(folder) else { throw Failure.notAPackage }
    let entries = try textEntries(in: folder)
    guard entries.contains(where: { $0.hasSuffix(".opf") }) || entries.contains("META-INF/container.xml") else { throw Failure.noText }
    var zip = ZipWriter()
    let mimetype = packageMimetype(in: folder) ?? Data("application/epub+zip".utf8)
    zip.add(name: "mimetype", data: mimetype, compress: false)
    var total = mimetype.count
    for name in entries {
      let data = try Data(contentsOf: folder.appendingPathComponent(name))
      total += data.count
      if total > sizeLimit { throw Failure.tooLarge }
      zip.add(name: name, data: data, compress: true)
    }
    return zip.finish()
  }

  /// `mimetype` holds one short line ("application/epub+zip"); anything bigger is not a real one.
  static let mimetypeSizeLimit = 1_024

  /// The folder's own `mimetype`, only when it is a regular file (not a symbolic link to somewhere
  /// else on this Mac), non-empty and at most `mimetypeSizeLimit` bytes; otherwise nil (the
  /// standard value is used instead).
  static func packageMimetype(in folder: URL) -> Data? {
    let path = folder.appendingPathComponent("mimetype", isDirectory: false).path
    // O_NOFOLLOW: a symbolic link fails to open (ELOOP) instead of being read through;
    // O_NONBLOCK: a FIFO named mimetype cannot block the open. fstat then checks the opened file.
    let descriptor = Darwin.open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    guard descriptor >= 0 else { return nil }
    let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    var info = stat()
    guard fstat(descriptor, &info) == 0,
          (info.st_mode & S_IFMT) == S_IFREG,
          info.st_size > 0, info.st_size <= off_t(mimetypeSizeLimit) else { return nil }
    // Read at most one byte past the limit, in case the file grew after the size check.
    guard let data = try? handle.read(upToCount: mimetypeSizeLimit + 1),
          !data.isEmpty, data.count <= mimetypeSizeLimit else { return nil }
    return data
  }

  /// Relative paths (with `/`) of the regular files to pack, sorted, `mimetype` excluded.
  static func textEntries(in folder: URL) throws -> [String] {
    let root = folder.standardizedFileURL.pathComponents
    let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey]
    guard let walker = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: keys) else { throw Failure.notAPackage }
    var names: [String] = []
    for case let url as URL in walker {
      let values = try url.resourceValues(forKeys: Set(keys))
      if values.isSymbolicLink == true {
        walker.skipDescendants()
        continue
      }
      guard values.isRegularFile == true else { continue }
      let parts = Array(url.standardizedFileURL.pathComponents.dropFirst(root.count))
      guard !parts.isEmpty, !parts.contains(where: { $0 == ".." || $0.hasPrefix(".") }) else { continue }
      let name = parts.joined(separator: "/")
      let inMetaInf = parts.first == "META-INF"
      if name == "mimetype" || !(inMetaInf || textExtensions.contains(url.pathExtension.lowercased())) { continue }
      names.append(name)
    }
    return names.sorted()
  }
}

/// A minimal zip writer (no zip64, UTF-8 names), enough for an EPUB of text.
struct ZipWriter {
  private var body = Data()
  private var directory = Data()
  private var count: UInt16 = 0
  // 1980-01-01 00:00, the zip epoch: a fixed stamp keeps the archive reproducible.
  private let time: UInt16 = 0
  private let date: UInt16 = (0 << 9) | (1 << 5) | 1

  mutating func add(name: String, data: Data, compress: Bool) {
    let nameBytes = Data(name.utf8)
    let crc = CRC32.checksum(data)
    let deflated = compress ? Deflate.raw(data) : nil
    let (method, stored): (UInt16, Data) = if let deflated, deflated.count < data.count { (8, deflated) } else { (0, data) }
    let offset = UInt32(body.count)

    body.append(le32: 0x0403_4b50)
    body.append(le16: 20)
    body.append(le16: 0x0800)
    body.append(le16: method)
    body.append(le16: time)
    body.append(le16: date)
    body.append(le32: crc)
    body.append(le32: UInt32(stored.count))
    body.append(le32: UInt32(data.count))
    body.append(le16: UInt16(nameBytes.count))
    body.append(le16: 0)
    body.append(nameBytes)
    body.append(stored)

    directory.append(le32: 0x0201_4b50)
    directory.append(le16: 20)
    directory.append(le16: 20)
    directory.append(le16: 0x0800)
    directory.append(le16: method)
    directory.append(le16: time)
    directory.append(le16: date)
    directory.append(le32: crc)
    directory.append(le32: UInt32(stored.count))
    directory.append(le32: UInt32(data.count))
    directory.append(le16: UInt16(nameBytes.count))
    directory.append(le16: 0)
    directory.append(le16: 0)
    directory.append(le16: 0)
    directory.append(le16: 0)
    directory.append(le32: 0)
    directory.append(le32: offset)
    directory.append(nameBytes)
    count += 1
  }

  func finish() -> Data {
    var out = body
    let start = UInt32(out.count)
    out.append(directory)
    out.append(le32: 0x0605_4b50)
    out.append(le16: 0)
    out.append(le16: 0)
    out.append(le16: count)
    out.append(le16: count)
    out.append(le32: UInt32(directory.count))
    out.append(le32: start)
    out.append(le16: 0)
    return out
  }
}

enum CRC32 {
  private static let table: [UInt32] = (0..<256).map { index in
    var value = UInt32(index)
    for _ in 0..<8 { value = value & 1 == 1 ? 0xEDB8_8320 ^ (value >> 1) : value >> 1 }
    return value
  }

  static func checksum(_ data: Data) -> UInt32 {
    var crc: UInt32 = 0xFFFF_FFFF
    for byte in data { crc = table[Int((crc ^ UInt32(byte)) & 0xFF)] ^ (crc >> 8) }
    return crc ^ 0xFFFF_FFFF
  }
}

enum Deflate {
  /// Raw DEFLATE (RFC 1951), which is what `COMPRESSION_ZLIB` produces; nil if it did not fit.
  static func raw(_ data: Data) -> Data? {
    guard !data.isEmpty else { return nil }
    let capacity = data.count + data.count / 10 + 64
    var output = Data(count: capacity)
    let written = output.withUnsafeMutableBytes { (out: UnsafeMutableRawBufferPointer) -> Int in
      data.withUnsafeBytes { (input: UnsafeRawBufferPointer) -> Int in
        compression_encode_buffer(
          out.bindMemory(to: UInt8.self).baseAddress!, capacity,
          input.bindMemory(to: UInt8.self).baseAddress!, data.count,
          nil, COMPRESSION_ZLIB)
      }
    }
    guard written > 0 else { return nil }
    output.count = written
    return output
  }
}

private extension Data {
  mutating func append(le16 value: UInt16) {
    Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
  }

  mutating func append(le32 value: UInt32) {
    Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
  }
}

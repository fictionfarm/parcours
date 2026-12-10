import UniformTypeIdentifiers

/// The file types the web page's `<input type="file">` fields accept: old backups (JSON),
/// learning-record backups (ZIP), the word list (CSV) and imported books (EPUB, TXT, PDF). WKOpenPanelParameters exposes
/// no `accept` list, so one panel serves every field; each page still rejects a wrong
/// file with its own message. Apple Books keeps an EPUB as a folder package; those are allowed too
/// and packed into a standard EPUB before the page gets them (see `EpubFolderArchive`).
enum ParcoursOpenPanel {
  static let epubFolderTypes: [UTType] = ["com.apple.ibooks.epub", "org.idpf.epub-folder"].compactMap { UTType($0) }
  static let allowedContentTypes: [UTType] = [.json, .zip, .commaSeparatedText, .epub, .plainText, .pdf] + epubFolderTypes
  static let message = "Apple 图书里的 EPUB 是文件夹形式，选中后会先在本机打包成标准 EPUB 再导入。"
}

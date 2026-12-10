import UniformTypeIdentifiers
import XCTest
@testable import Parcours

final class ParcoursOpenPanelTests: XCTestCase {
  func testOpenPanelAllowsEveryTypeThePageAccepts() {
    let allowed = ParcoursOpenPanel.allowedContentTypes
    for type in [UTType.json, .zip, .commaSeparatedText, .epub, .plainText, .pdf] {
      XCTAssertTrue(allowed.contains(type), "missing \(type.identifier)")
    }
  }

  func testEachAcceptedExtensionConformsToAnAllowedType() {
    let allowed = ParcoursOpenPanel.allowedContentTypes
    for ext in ["txt", "epub", "pdf", "csv", "json", "zip"] {
      guard let type = UTType(filenameExtension: ext) else {
        XCTFail("no UTType for .\(ext)")
        continue
      }
      XCTAssertTrue(allowed.contains { type.conforms(to: $0) }, ".\(ext) (\(type.identifier)) is not selectable")
    }
  }
}

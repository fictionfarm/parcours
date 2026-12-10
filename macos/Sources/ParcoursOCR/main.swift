import Foundation
import Vision

// Recognises French text in page images on this Mac (Vision, no network).
// Usage: ParcoursOCR <image> [<image> ...]
// Prints one JSON object per image on its own line:
// {"file": ..., "lines": [{"text", "x", "y", "w", "h", "confidence"}]}
// Coordinates are normalised to 0–1 with the origin at the top left.

struct Line: Encodable {
  let text: String
  let x: Double
  let y: Double
  let w: Double
  let h: Double
  let confidence: Double
}

struct PageResult: Encodable {
  let file: String
  let lines: [Line]
  let error: String?
}

func textRequest(_ region: CGRect? = nil) -> VNRecognizeTextRequest {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["fr-FR"]
  request.usesLanguageCorrection = true
  if #available(macOS 13.0, *) { request.automaticallyDetectsLanguage = false }
  if let region { request.regionOfInterest = region }
  return request
}

func median(_ values: [Double]) -> Double {
  let sorted = values.sorted()
  return sorted.isEmpty ? 0 : sorted[sorted.count / 2]
}

func recognise(_ path: String) -> PageResult {
  let handler = VNImageRequestHandler(url: URL(fileURLWithPath: path), options: [:])
  let request = textRequest()
  do {
    try handler.perform([request])
  } catch {
    return PageResult(file: path, lines: [], error: error.localizedDescription)
  }
  // Vision coordinates: normalised, origin at the bottom left.
  let found = (request.results ?? []).compactMap { observation -> (String, CGRect, Double)? in
    guard let candidate = observation.topCandidates(1).first else { return nil }
    return (candidate.string, observation.boundingBox, Double(candidate.confidence))
  }
  // PARCOURS_OCR_NO_SPLIT: plain recognition only, used to retry a page that did not finish.
  let split = ProcessInfo.processInfo.environment["PARCOURS_OCR_NO_SPLIT"] == nil ? splitMergedColumns(found, URL(fileURLWithPath: path)) : found
  let lines = split.map { text, box, confidence in
    Line(text: text, x: box.minX, y: 1 - box.maxY, w: box.width, h: box.height, confidence: confidence)
  }
  return PageResult(file: path, lines: lines, error: nil)
}

/// Vision sometimes reads the last lines of two columns as one line when they sit at
/// the same height. Such a line has body-text height but spans more than one column;
/// it is read again one column at a time.
func splitMergedColumns(_ found: [(String, CGRect, Double)], _ url: URL) -> [(String, CGRect, Double)] {
  let bodyHeight = median(found.map { Double($0.1.height) })
  let body = found.filter { abs(Double($0.1.height) - bodyHeight) <= bodyHeight * 0.35 && $0.1.width > 0.12 }
  let columnWidth = median(body.map { Double($0.1.width) })
  guard body.count >= 12, columnWidth > 0.12, columnWidth < 0.45 else { return found }
  // Column starts: left edges shared by several body lines.
  var counts: [Int: Int] = [:]
  for line in body { counts[Int((Double(line.1.minX) * 100).rounded()), default: 0] += 1 }
  var starts: [Double] = []
  for key in counts.keys.sorted() where counts[key]! >= 4 {
    let x = Double(key) / 100
    if let last = starts.last, x - last < columnWidth * 0.6 { continue }
    starts.append(x)
  }
  guard starts.count >= 2 else { return found }
  return found.flatMap { line -> [(String, CGRect, Double)] in
    let box = line.1
    guard abs(Double(box.height) - bodyHeight) <= bodyHeight * 0.35, Double(box.width) > columnWidth * 1.45 else { return [line] }
    var pieces: [(String, CGRect, Double)] = []
    for (index, start) in starts.enumerated() {
      let end = index + 1 < starts.count ? starts[index + 1] - 0.004 : 1
      let left = max(start - 0.006, Double(box.minX) - 0.004)
      let right = min(end, Double(box.maxX) + 0.004)
      guard right - left > 0.03 else { continue }
      let pad = Double(box.height) * 0.35
      let bottom = max(0, Double(box.minY) - pad)
      let region = CGRect(x: left, y: bottom, width: min(right, 1) - left, height: min(1 - bottom, Double(box.height) + 2 * pad))
      guard region.width > 0.01, region.height > 0.002 else { continue }
      // A fresh handler per region: re-running requests on the page's handler has hung inside Vision.
      let request = textRequest(region)
      guard (try? VNImageRequestHandler(url: url, options: [:]).perform([request])) != nil else { continue }
      for observation in request.results ?? [] {
        guard let candidate = observation.topCandidates(1).first else { continue }
        let local = observation.boundingBox
        let mapped = CGRect(x: region.minX + local.minX * region.width, y: region.minY + local.minY * region.height,
                            width: local.width * region.width, height: local.height * region.height)
        pieces.append((candidate.string, mapped, Double(candidate.confidence)))
      }
    }
    return pieces.isEmpty ? [line] : pieces
  }
}

let encoder = JSONEncoder()
for path in CommandLine.arguments.dropFirst() {
  let data = (try? encoder.encode(recognise(path))) ?? Data("{\"file\":\"\",\"lines\":[],\"error\":\"encode\"}".utf8)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
}

// Optional, targeted local Vision pass. Run outside the sandbox.
import Foundation
import Vision
import ImageIO

do {
    guard CommandLine.arguments.count == 2,
          let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        throw NSError(domain: "BookGeometry", code: 1, userInfo: [NSLocalizedDescriptionKey: "Expected one page PNG"])
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["fr-FR"]
    request.usesLanguageCorrection = true
    request.automaticallyDetectsLanguage = false
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    let width = Double(image.width), height = Double(image.height)
    func pixels(_ rect: CGRect) -> [String: Double] {
        ["x": rect.minX * width, "y": (1 - rect.maxY) * height, "width": rect.width * width, "height": rect.height * height]
    }
    let pattern = try NSRegularExpression(pattern: "\\S+")
    var lines: [[String: Any]] = []
    for observation in request.results ?? [] {
        guard let candidate = observation.topCandidates(1).first else { continue }
        let text = candidate.string
        var tokens: [[String: Any]] = []
        for match in pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let range = Range(match.range, in: text), let box = try candidate.boundingBox(for: range) else { continue }
            tokens.append(["start": match.range.location, "end": match.range.location + match.range.length,
                           "text": String(text[range]), "bbox": pixels(box.boundingBox)])
        }
        lines.append(["text": text, "bbox": pixels(observation.boundingBox), "tokens": tokens])
    }
    let output: [String: Any] = ["width": image.width, "height": image.height, "lines": lines]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: output, options: [.sortedKeys]))
} catch {
    FileHandle.standardError.write(Data("Book geometry failed: \(error)\n".utf8))
    exit(1)
}

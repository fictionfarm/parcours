import Foundation
import PDFKit
import Vision
import ImageIO
import UniformTypeIdentifiers

enum ImportError: Error, CustomStringConvertible {
    case invalid(String)
    var description: String { switch self { case .invalid(let message): return message } }
}

func emit(_ value: Any) throws {
    let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

let args = Array(CommandLine.arguments.dropFirst())
func option(_ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    return args[i + 1]
}
func required(_ name: String) throws -> String {
    guard let value = option(name), !value.isEmpty else { throw ImportError.invalid("Missing \(name)") }
    return value
}

do {
    let command = args.first ?? ""
    let input = URL(fileURLWithPath: try required("--input"))
    if command == "info" || command == "render" {
        guard let document = PDFDocument(url: input), !document.isLocked else { throw ImportError.invalid("Cannot open PDF") }
        if command == "info" {
            try emit(["pageCount": document.pageCount])
        } else {
            guard let number = Int(try required("--page")), number > 0,
                  let page = document.page(at: number - 1) else { throw ImportError.invalid("PDF page out of range") }
            let dpi = Double(option("--dpi") ?? "180") ?? 0
            guard dpi >= 36, dpi <= 600 else { throw ImportError.invalid("dpi must be 36...600") }
            let half = option("--half") ?? "full"
            guard ["full", "left", "right"].contains(half) else { throw ImportError.invalid("half must be full, left or right") }
            let bounds = page.bounds(for: .cropBox)
            let rotated = page.rotation % 180 != 0
            let pageWidth = rotated ? bounds.height : bounds.width
            let pageHeight = rotated ? bounds.width : bounds.height
            let scale = dpi / 72
            let fullWidth = Int(ceil(pageWidth * scale)), height = Int(ceil(pageHeight * scale))
            let width = half == "full" ? fullWidth : fullWidth / 2
            guard width > 0, height > 0, width * height <= 100_000_000,
                  let context = CGContext(data: nil, width: fullWidth, height: height, bitsPerComponent: 8,
                                          bytesPerRow: fullWidth * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw ImportError.invalid("Cannot allocate page image") }
            context.setFillColor(CGColor(gray: 1, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: fullWidth, height: height))
            guard let cgPage = page.pageRef else { throw ImportError.invalid("Cannot access PDF page") }
            // getDrawingTransform does not upscale a page to a larger destination.
            // Apply the requested raster resolution explicitly, then fit in points.
            context.scaleBy(x: scale, y: scale)
            context.concatenate(cgPage.getDrawingTransform(.cropBox, rect: CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight), rotate: 0, preserveAspectRatio: true))
            context.drawPDFPage(cgPage)
            guard let full = context.makeImage() else { throw ImportError.invalid("Cannot render PDF") }
            let cropX = half == "right" ? fullWidth / 2 : 0
            let cropWidth = half == "right" ? fullWidth - cropX : width
            guard let image = full.cropping(to: CGRect(x: cropX, y: 0, width: cropWidth, height: height)) else { throw ImportError.invalid("Cannot crop PDF") }
            let output = URL(fileURLWithPath: try required("--output"))
            guard let destination = CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil) else { throw ImportError.invalid("Cannot create PNG") }
            CGImageDestinationAddImage(destination, image, nil)
            guard CGImageDestinationFinalize(destination) else { throw ImportError.invalid("Cannot save PNG") }
            try emit(["width": image.width, "height": image.height, "pdfPage": number, "pageCount": document.pageCount,
                      "dpi": dpi, "half": half, "coordinateSystem": "top-left-pixels", "path": output.path])
        }
    } else if command == "recognize" {
        guard let source = CGImageSourceCreateWithURL(input as CFURL, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw ImportError.invalid("Cannot read image") }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["fr-FR"]
        request.usesLanguageCorrection = true
        request.automaticallyDetectsLanguage = false
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        try handler.perform([request])
        let width = Double(image.width), height = Double(image.height)
        let lines: [[String: Any]] = (request.results ?? []).compactMap { observation in
            guard let candidate = observation.topCandidates(1).first else { return nil }
            let box = observation.boundingBox
            return ["text": candidate.string, "confidence": Double(candidate.confidence), "accuracy": "ocr",
                    "bbox": ["x": box.minX * width, "y": (1 - box.maxY) * height, "width": box.width * width, "height": box.height * height]]
        }
        try emit(["width": image.width, "height": image.height, "coordinateSystem": "top-left-pixels", "language": "fr-FR", "lines": lines])
    } else {
        throw ImportError.invalid("Usage: swift vision.swift info|render|recognize --input PATH [--page N --output PNG --dpi 180 --half full|left|right]")
    }
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}

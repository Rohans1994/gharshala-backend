// OCR a scanned PDF with macOS built-in frameworks (PDFKit renders, Vision recognises text).
// No third-party tools needed; runs offline. macOS only — used for one-off NIOS SLM extraction.
//
// Usage: swift scripts/ocrPdf.swift <input.pdf> <output.txt> [firstPage] [lastPage] [languages]
//   languages: comma-separated Vision codes, default "en-US" (e.g. "hi-IN,en-US" for Hindi books).
// Output: one block per page, "=== PAGE n ===" followed by the recognised lines top-to-bottom.
// Pages already in <output.txt> are kept, so an interrupted run can be resumed.

import Foundation
import PDFKit
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count >= 3, let doc = PDFDocument(url: URL(fileURLWithPath: args[1])) else {
    FileHandle.standardError.write("usage: swift ocrPdf.swift <input.pdf> <output.txt> [first] [last]\n".data(using: .utf8)!)
    exit(1)
}
let outURL = URL(fileURLWithPath: args[2])
let first = args.count > 3 ? max(1, Int(args[3]) ?? 1) : 1
let last = args.count > 4 ? min(doc.pageCount, Int(args[4]) ?? doc.pageCount) : doc.pageCount
let languages = args.count > 5 ? args[5].split(separator: ",").map { String($0) } : ["en-US"]

// Resume: collect pages already written.
var done = [Int: String]()
if let existing = try? String(contentsOf: outURL, encoding: .utf8) {
    let parts = existing.components(separatedBy: "=== PAGE ")
    for part in parts.dropFirst() {
        guard let nl = part.firstIndex(of: "\n") else { continue }
        let header = part[..<nl].replacingOccurrences(of: " ===", with: "")
        if let n = Int(header) { done[n] = String(part[part.index(after: nl)...]) }
    }
}

func render(_ page: PDFPage, scale: CGFloat = 2.5) -> CGImage? {
    let box = page.bounds(for: .mediaBox)
    let w = Int(box.width * scale), h = Int(box.height * scale)
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                              space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    ctx.setFillColor(NSColor.white.cgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: ctx)
    return ctx.makeImage()
}

func ocr(_ image: CGImage) -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = languages
    try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    let obs = (request.results ?? [])
    // Vision's origin is bottom-left: sort top-to-bottom, then left-to-right.
    let sorted = obs.sorted {
        let a = $0.boundingBox, b = $1.boundingBox
        if abs(a.midY - b.midY) > 0.01 { return a.midY > b.midY }
        return a.minX < b.minX
    }
    return sorted.compactMap { $0.topCandidates(1).first?.string }
}

for n in first...last where done[n] == nil {
    autoreleasepool {
        guard let page = doc.page(at: n - 1), let img = render(page) else { done[n] = "\n"; return }
        done[n] = ocr(img).joined(separator: "\n") + "\n"
    }
    if n % 10 == 0 || n == last {
        let text = done.keys.sorted().map { "=== PAGE \($0) ===\n\(done[$0]!)" }.joined()
        try? text.write(to: outURL, atomically: true, encoding: .utf8)
        FileHandle.standardError.write("  OCR page \(n)/\(doc.pageCount)\n".data(using: .utf8)!)
    }
}
let text = done.keys.sorted().map { "=== PAGE \($0) ===\n\(done[$0]!)" }.joined()
try text.write(to: outURL, atomically: true, encoding: .utf8)

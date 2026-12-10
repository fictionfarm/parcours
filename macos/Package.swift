// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "ParcoursMac",
  platforms: [.macOS(.v13)],
  products: [
    .executable(name: "Parcours", targets: ["Parcours"]),
    .executable(name: "ParcoursOCR", targets: ["ParcoursOCR"]),
  ],
  targets: [
    .executableTarget(
      name: "Parcours",
      path: "Sources/Parcours"
    ),
    .executableTarget(
      name: "ParcoursOCR",
      path: "Sources/ParcoursOCR"
    ),
    .testTarget(
      name: "ParcoursTests",
      dependencies: ["Parcours"],
      path: "Tests/ParcoursTests"
    ),
  ],
  swiftLanguageModes: [.v5]
)

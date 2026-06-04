// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Otto",
    platforms: [.macOS("26.0")],
    targets: [
        .executableTarget(name: "Otto", path: "Sources/Otto")
    ]
)

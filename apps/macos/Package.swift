// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Wotann",
    platforms: [.macOS("26.0")],
    targets: [
        .executableTarget(
            name: "Wotann",
            path: "Sources/Wotann",
            // Embed an Info.plist into the executable's __TEXT,__info_plist section so the dev build
            // has a real bundle identity (CFBundleIdentifier, name, version) instead of running as a
            // bare executable. This is the identity distribution (signing/notarizing, #51) will need,
            // and it clears the stray dev-run window-title artifact.
            linkerSettings: [
                .unsafeFlags([
                    "-Xlinker", "-sectcreate",
                    "-Xlinker", "__TEXT",
                    "-Xlinker", "__info_plist",
                    "-Xlinker", "Resources/Info.plist"
                ])
            ]
        )
    ]
)

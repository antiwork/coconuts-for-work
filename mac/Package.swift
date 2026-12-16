// swift-tools-version:5.9
// The `coconuts` command of a Mac: CoconutKit and the tool. scripts/mac_command.py builds it and makes the folder that
// a release ships. There is no Mac app: a member uses the web app (docs/app.md).
import PackageDescription

let package = Package(
    name: "CoconutMac",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "CoconutKit", targets: ["CoconutKit"]),
        // The folder of the command renames this to Contents/Helpers/coconut.
        .executable(name: "CoconutTool", targets: ["CoconutTool"]),
    ],
    targets: [
        .target(name: "CoconutKit"),
        .executableTarget(name: "CoconutTool", dependencies: ["CoconutKit"]),
    ]
)

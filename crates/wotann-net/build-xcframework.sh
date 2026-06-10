#!/usr/bin/env bash
# Build WotannNet.xcframework: the wotann-net P2P transport packaged for the iOS app, for both the
# iPhone (aarch64-apple-ios) and the Apple-silicon Simulator (aarch64-apple-ios-sim), with its
# UniFFI Swift binding regenerated. The generated wotann_net.swift is SOURCE the app compiles; the
# xcframework is the binary + C headers it links against.
#
# Run from the crate root:  bash build-xcframework.sh
# Outputs (gitignored, regenerable):
#   bindings/WotannNet.xcframework   the binaryTarget the iOS app's Package.swift links
#   bindings/swift/wotann_net.swift  the Swift source the iOS app adds
set -euo pipefail
cd "$(dirname "$0")"

DEVICE=aarch64-apple-ios
SIM=aarch64-apple-ios-sim
OUT=bindings

echo "==> staticlib for $DEVICE (iPhone)"
cargo rustc --locked --lib --crate-type staticlib --target "$DEVICE" --release
echo "==> staticlib for $SIM (Simulator)"
cargo rustc --locked --lib --crate-type staticlib --target "$SIM" --release

echo "==> Swift bindings from the host dylib"
cargo build --locked --release
cargo run --locked --quiet --bin uniffi-bindgen -- generate \
  --library target/release/libwotann_net.dylib --language swift --out-dir "$OUT/swift"

echo "==> assemble headers (the FFI header + a module.modulemap)"
HDR="$OUT/headers"
mkdir -p "$HDR"
cp "$OUT/swift/wotann_netFFI.h" "$HDR/"
cp "$OUT/swift/wotann_netFFI.modulemap" "$HDR/module.modulemap"

echo "==> create the xcframework"
XCF="$OUT/WotannNet.xcframework"
find "$XCF" -delete 2>/dev/null || true # clear any previous build (no rm -rf)
xcodebuild -create-xcframework \
  -library "target/$DEVICE/release/libwotann_net.a" -headers "$HDR" \
  -library "target/$SIM/release/libwotann_net.a" -headers "$HDR" \
  -output "$XCF"

echo ""
echo "Done."
echo "  $XCF"
echo "  $OUT/swift/wotann_net.swift"

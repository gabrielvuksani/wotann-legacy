#!/usr/bin/env bash
# Assemble a self-contained, runnable Wotann.app: the native Swift app plus a bundled, ad-hoc-signed
# standalone daemon binary. The result runs with no bun and no codebase on disk - it finds the bundled
# daemon in Contents/Resources and keeps per-user state in ~/Library/Application Support/Wotann.
#
# This produces an UNSIGNED local build for dogfooding (open it once via right-click Open, or run the
# inner binary directly). Real distribution - Developer-ID signing + notarization + a .dmg - is task #51,
# gated on the Apple Developer account; the layout assembled here is exactly what that step signs.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
MACOS="$REPO/apps/macos"
DIST="$MACOS/dist"
APP="$DIST/Wotann.app"

mkdir -p "$DIST"

echo "[1/4] Compiling the standalone daemon binary..."
# Bun 1.3.12 writes a truncated code signature during --compile (oven-sh/bun#29361), so macOS arm64
# SIGKILLs the binary at launch. Disable Bun's self-sign and ad-hoc sign it ourselves instead.
BUN_NO_CODESIGN_MACHO_BINARY=1 bun build "$REPO/src/daemon/standalone.ts" --compile --outfile "$DIST/wotann-daemon"
codesign --force --sign - "$DIST/wotann-daemon"

echo "[2/4] Building the macOS app (release)..."
( cd "$MACOS" && swift build -c release )

echo "[3/4] Assembling Wotann.app..."
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$MACOS/.build/release/Wotann" "$APP/Contents/MacOS/Wotann"
cp "$DIST/wotann-daemon" "$APP/Contents/Resources/wotann-daemon"
cp "$MACOS/Resources/Info.plist" "$APP/Contents/Info.plist"

echo "[4/4] Ad-hoc signing the app bundle..."
codesign --force --deep --sign - "$APP"

echo ""
echo "Done: $APP"
echo "Run it:  open '$APP'   (first time: right-click -> Open to clear Gatekeeper, it is unsigned)"

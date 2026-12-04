#!/usr/bin/env bash
# Wraps a `dotnet publish` folder into a macOS .app bundle with an icon and an ad-hoc signature.
# usage: packaging/macos/make-app.sh <publish-dir> <output.app> <version>
set -euo pipefail
PUB="$1"; APP="$2"; VER="$3"
HERE="$(cd "$(dirname "$0")" && pwd)"
ICONS="$HERE/../icon"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp -R "$PUB"/. "$APP/Contents/MacOS/"
chmod +x "$APP/Contents/MacOS/InterviewPrep"
sed "s/__VERSION__/$VER/g" "$HERE/Info.plist" > "$APP/Contents/Info.plist"

SET="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$SET"
cp "$ICONS/icon_16.png"   "$SET/icon_16x16.png"
cp "$ICONS/icon_32.png"   "$SET/icon_16x16@2x.png"
cp "$ICONS/icon_32.png"   "$SET/icon_32x32.png"
cp "$ICONS/icon_64.png"   "$SET/icon_32x32@2x.png"
cp "$ICONS/icon_128.png"  "$SET/icon_128x128.png"
cp "$ICONS/icon_256.png"  "$SET/icon_128x128@2x.png"
cp "$ICONS/icon_256.png"  "$SET/icon_256x256.png"
cp "$ICONS/icon_512.png"  "$SET/icon_256x256@2x.png"
cp "$ICONS/icon_512.png"  "$SET/icon_512x512.png"
cp "$ICONS/icon_1024.png" "$SET/icon_512x512@2x.png"
iconutil -c icns "$SET" -o "$APP/Contents/Resources/AppIcon.icns"

# Ad-hoc signature: required for arm64 binaries to run; it is not a Developer ID signature (see README).
codesign --force --deep --sign - "$APP"
echo "built $APP"

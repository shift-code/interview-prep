#!/usr/bin/env bash
# usage: packaging/linux/make-tarball.sh <publish-dir> <output.tar.gz> <version> <rid>
set -euo pipefail
PUB="$1"; OUT="$2"; VER="$3"; RID="$4"
HERE="$(cd "$(dirname "$0")" && pwd)"
NAME="InterviewPrep-$VER-$RID"
STAGE="$(mktemp -d)/$NAME"
mkdir -p "$STAGE/app"
cp -R "$PUB"/. "$STAGE/app/"
chmod +x "$STAGE/app/InterviewPrep"
cp "$HERE/install.sh" "$HERE/interview-prep.desktop" "$STAGE/"
chmod +x "$STAGE/install.sh"
cp "$HERE/../icon/icon_256.png" "$STAGE/interview-prep.png"
cat > "$STAGE/README.txt" <<TXT
Interview Prep $VER ($RID)

Run directly:   ./app/InterviewPrep
Install (user): ./install.sh

Requires GTK 3 and WebKitGTK 4.1 (Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0 libnotify4;
Fedora: sudo dnf install webkit2gtk4.1 gtk3 libnotify; Arch: sudo pacman -S webkit2gtk-4.1 gtk3 libnotify).
.NET is not needed. Your progress and API key are stored in ~/.local/share/InterviewPrep.
TXT
tar -C "$(dirname "$STAGE")" -czf "$OUT" "$NAME"
echo "built $OUT"

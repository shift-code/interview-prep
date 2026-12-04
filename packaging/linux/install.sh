#!/usr/bin/env sh
# Installs Interview Prep for the current user (no root needed): ~/.local/opt/interview-prep plus a menu entry.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="${HOME}/.local/opt/interview-prep"
APPS="${HOME}/.local/share/applications"
ICONS="${HOME}/.local/share/icons/hicolor/256x256/apps"

mkdir -p "$DEST" "$APPS" "$ICONS" "${HOME}/.local/bin"
cp -R "$HERE/app/." "$DEST/"
chmod +x "$DEST/InterviewPrep"
cp "$HERE/interview-prep.png" "$ICONS/interview-prep.png"
sed "s|__EXEC__|$DEST/InterviewPrep|" "$HERE/interview-prep.desktop" > "$APPS/interview-prep.desktop"
ln -sf "$DEST/InterviewPrep" "${HOME}/.local/bin/interview-prep"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" || true
echo "Installed. Start it from the application menu or run: interview-prep"

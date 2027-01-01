#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAURI_DIR="$PROJECT_DIR/src-tauri"
DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$DESKTOP_DIR/material-ide.desktop"
ICON_PATH="$TAURI_DIR/icons/128x128@2x.png"

cd "$PROJECT_DIR"

echo "==> Building offline frontend bundles..."
npm run build

echo "==> Compiling Tauri release binary (--no-bundle)..."
npx tauri build --no-bundle

# Detect binary name: prefer mainBinaryName from tauri.conf.json, else [package] name from Cargo.toml
BIN_NAME="$(node -e '
  const fs = require("fs");
  const conf = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (conf.mainBinaryName && typeof conf.mainBinaryName === "string") {
    console.log(conf.mainBinaryName);
    process.exit(0);
  }
  const cargo = fs.readFileSync(process.argv[2], "utf8");
  const pkgSection = cargo.split(/^\[/m).find(s => s.startsWith("package]")) || cargo;
  const match = pkgSection.match(/^\s*name\s*=\s*"([^"]+)"/m);
  if (match) {
    console.log(match[1]);
    process.exit(0);
  }
  process.exit(1);
' "$TAURI_DIR/tauri.conf.json" "$TAURI_DIR/Cargo.toml")"

BIN_PATH="$TAURI_DIR/target/release/$BIN_NAME"

if [[ ! -x "$BIN_PATH" ]]; then
  echo "Error: Expected release binary not found or not executable at: $BIN_PATH" >&2
  exit 1
fi

if [[ ! -f "$ICON_PATH" ]]; then
  echo "Error: Expected icon not found at: $ICON_PATH" >&2
  exit 1
fi

echo "==> Writing desktop entry to $DESKTOP_FILE..."
mkdir -p "$DESKTOP_DIR"

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Name=Material IDE
Comment=Material 3 Expressive Code Editor
Exec=env GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 $BIN_PATH %U
Icon=$ICON_PATH
Type=Application
Terminal=false
Categories=Development;IDE;TextEditor;
StartupWMClass=$BIN_NAME
EOF

chmod 644 "$DESKTOP_FILE"

if command -v update-desktop-database >/dev/null 2>&1; then
  echo "==> Updating desktop database..."
  update-desktop-database "$DESKTOP_DIR"
fi

if command -v kbuildsycoca6 >/dev/null 2>&1; then
  echo "==> Refreshing KDE Plasma / KRunner cache (kbuildsycoca6)..."
  kbuildsycoca6 >/dev/null 2>&1 || true
fi

echo "==> Installed Material IDE successfully!"
echo "    Binary:  $BIN_PATH"
echo "    Icon:    $ICON_PATH"
echo "    Desktop: $DESKTOP_FILE"

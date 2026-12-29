#!/bin/zsh
set -eu
PROJECT_DIR="${0:A:h:h}"
source "$PROJECT_DIR/scripts/workbench-path.sh"
INSTALL_DIR="$HOME/Applications/Margin.app"
[[ -d "$APP_DIR" ]] || "$PROJECT_DIR/scripts/build-workbench.sh"
if [[ -d "$INSTALL_DIR" ]]; then
  INSTALLED_ID="$(plutil -extract CFBundleIdentifier raw "$INSTALL_DIR/Contents/Info.plist")"
  [[ "$INSTALLED_ID" == 'com.margin.workbench' ]] || { echo 'A different Margin application already exists. Use the DMG to choose an install location.' >&2; exit 1; }
fi
if margin_bundle_running "$INSTALL_DIR"; then
  echo 'Save your work and quit the installed copy of Margin before replacing it. The new build is available at:' >&2
  echo "$APP_DIR" >&2; exit 1
fi
mkdir -p "$HOME/Applications"
rsync -ac --delete "$APP_DIR/" "$INSTALL_DIR/"
"$PROJECT_DIR/.toolchain/node-v24.18.0-darwin-arm64/bin/node" "$PROJECT_DIR/scripts/verify-workbench.mjs" "$INSTALL_DIR"
codesign --verify --deep --strict "$INSTALL_DIR"
open "$INSTALL_DIR"
echo "Installed: $INSTALL_DIR"

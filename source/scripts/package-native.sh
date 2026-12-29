#!/bin/zsh
set -eu
PROJECT_DIR="${0:A:h:h}"
cd "$PROJECT_DIR"
./scripts/build-native.sh
STAGING_DIR="$(mktemp -d "$PROJECT_DIR/release/native-dmg.XXXXXX")"
trap 'rm -rf "$STAGING_DIR"' EXIT
ditto release/native/Margin.app "$STAGING_DIR/Margin.app"
ln -s /Applications "$STAGING_DIR/Applications"
hdiutil create -volname "Margin" -srcfolder "$STAGING_DIR" -ov -format UDZO "$PROJECT_DIR/release/Margin-2.0.0-arm64.dmg"
hdiutil verify "$PROJECT_DIR/release/Margin-2.0.0-arm64.dmg"
echo "Installer built: $PROJECT_DIR/release/Margin-2.0.0-arm64.dmg"

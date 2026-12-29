#!/bin/zsh
set -eu
PROJECT_DIR="${0:A:h:h}"
cd "$PROJECT_DIR"
source "$PROJECT_DIR/scripts/workbench-path.sh"
[[ -d "$APP_DIR" ]] || ./scripts/build-workbench.sh
# Keep named test builds separate from the default installer and staging area.
LABEL="${1:-}"
if [[ -n "$LABEL" && "$LABEL" == *[^A-Za-z0-9_-]* ]]; then
  echo 'Use a short label containing letters, digits, underscores or hyphens.' >&2
  exit 1
fi
SUFFIX="${LABEL:+-$LABEL}"
VERSION="$("$PROJECT_DIR/.toolchain/node-v24.18.0-darwin-arm64/bin/node" -p "require('./package.json').version")"
[[ "$(plutil -extract CFBundleShortVersionString raw "$APP_DIR/Contents/Info.plist")" == "$VERSION" ]] || { echo 'Build the current version before packaging.' >&2; exit 1; }
DMG="Margin-${VERSION}${SUFFIX}-arm64.dmg"
STAGE="$PROJECT_DIR/artifacts/dmg-workbench${SUFFIX}"
mkdir -p "$STAGE"
rsync -ac --delete "$APP_DIR/" "$STAGE/Margin.app/"
"$PROJECT_DIR/.toolchain/node-v24.18.0-darwin-arm64/bin/node" "$PROJECT_DIR/scripts/verify-workbench.mjs" "$STAGE/Margin.app"
[[ -L "$STAGE/Applications" ]] || ln -s /Applications "$STAGE/Applications"
cp margin/INSTALL.txt "$STAGE/Read me.txt"
codesign --verify --deep --strict "$STAGE/Margin.app"
hdiutil create -volname 'Margin' -srcfolder "$STAGE" -ov -format UDZO "$PROJECT_DIR/release/$DMG"
hdiutil verify "$PROJECT_DIR/release/$DMG"
(cd release && shasum -a 256 "$DMG" > "$DMG.sha256" && shasum -a 256 -c "$DMG.sha256")

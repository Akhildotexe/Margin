#!/bin/zsh
# Adds the signed local harness and language tools to an upstream Code-OSS build.
set -eu
PROJECT_DIR="${0:A:h:h}"
cd "$PROJECT_DIR"
NODE_HOME="$PROJECT_DIR/.toolchain/node-v24.18.0-darwin-arm64"
export PATH="$NODE_HOME/bin:$PATH"
TUTOR=code-oss/extensions/margin-tutor
if [[ ! -d "$TUTOR/node_modules/smol-toml" || ! -d "$TUTOR/node_modules/jsonc-parser" ]]; then
  npm ci --prefix "$TUTOR" --include=dev --ignore-scripts --no-fund --no-audit
fi
source "$PROJECT_DIR/scripts/workbench-path.sh"
SOURCE_APP="$PROJECT_DIR/VSCode-darwin-arm64/Margin.app"
[[ -d "$SOURCE_APP" ]] || { echo 'Build Code-OSS first with npm run build.' >&2; exit 1; }
# Rebuild into a fresh bundle. Publishing in place breaks another window the next time it opens a folder.
mkdir -p "$WORKBENCH_ROOT" artifacts
STAGING="$(mktemp -d "$WORKBENCH_ROOT/.building-XXXXXXXX")"
trap 'rm -rf "$STAGING"' EXIT
PUBLISH="$APP_DIR"
APP_DIR="$STAGING/Margin.app"
mkdir -p "$APP_DIR"
rsync -ac --delete "$SOURCE_APP/" "$APP_DIR/"
# Desktop incremental builds reuse cached non-native extensions. Always ship the
# current file associations and matching assets, including both license files.
ICON_DIR="$APP_DIR/Contents/Resources/app/extensions/theme-defaults/fileicons"
rsync -ac code-oss/extensions/theme-defaults/fileicons/margin-icon-theme.json code-oss/extensions/theme-defaults/fileicons/margin "$ICON_DIR/"
rsync -ac code-oss/extensions/theme-defaults/themes/margin-{day,night}.json "$ICON_DIR/../themes/"
EXTENSION_DIR="$APP_DIR/Contents/Resources/app/extensions/margin-tutor"
mkdir -p "$EXTENSION_DIR"
# Rebuild the tutor separately so a small extension change does not need a core rebuild.
(cd code-oss && node extensions/margin-tutor/esbuild.mts)
cp code-oss/extensions/margin-tutor/package.json code-oss/extensions/margin-tutor/package.nls.json "$EXTENSION_DIR/"
rsync -ac --delete code-oss/extensions/margin-tutor/dist/ "$EXTENSION_DIR/dist/"
rsync -ac --delete code-oss/extensions/margin-tutor/media/ "$EXTENSION_DIR/media/"
# A unique internal Electron name prevents Keychain collisions with earlier prototypes.
# Visible macOS branding still comes from product.json and Info.plist.
node --input-type=module - "$APP_DIR/Contents/Resources/app/package.json" <<'JS'
import fs from 'node:fs';
const file = process.argv[2]; const packageJson = JSON.parse(fs.readFileSync(file));
packageJson.name = 'margin-code'; fs.writeFileSync(file, JSON.stringify(packageJson, null, '\t') + '\n');
JS
RESOURCE_DIR="$EXTENSION_DIR/resources"
mkdir -p "$RESOURCE_DIR/Runtime" "$RESOURCE_DIR/Harness"
# Use the pinned Code-OSS dependency for the documented account/rateLimits/read API.
# Never resolve an executable from a project's PATH or use another app's account.
cp code-oss/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex "$RESOURCE_DIR/Runtime/codex"
cp "$NODE_HOME/bin/node" "$RESOURCE_DIR/Runtime/node"
cp "$NODE_HOME/LICENSE" "$RESOURCE_DIR/Runtime/LICENSE"
rsync -ac --delete --exclude=/claude.mjs margin/harness/ "$RESOURCE_DIR/Harness/"
for ESBUILD_DIR in "$RESOURCE_DIR"/Harness/node_modules/**/@esbuild(/N); do
  for PLATFORM_DIR in "$ESBUILD_DIR"/*(/N); do
    if [[ "${PLATFORM_DIR:t}" != "darwin-arm64" ]]; then rm -rf "$PLATFORM_DIR"; fi
  done
done
rsync -ac --delete margin/samples/ "$RESOURCE_DIR/Samples/"
swiftc -swift-version 6 -O -target arm64-apple-macos14.0 margin/macOS/MarginVoice.swift -o "$RESOURCE_DIR/MarginVoice"
swiftc -swift-version 6 -O -target arm64-apple-macos14.0 "$TUTOR/macOS/MarginSignIn.swift" -o "$RESOURCE_DIR/Runtime/MarginSignIn"
# Margin handles its own tutor providers. Keep Code-OSS's extension host and language tooling.
rm -rf "$APP_DIR/Contents/Resources/app/extensions/copilot"
if [[ ! -f artifacts/basedpyright-1.40.1.vsix ]]; then
  curl -fL 'https://open-vsx.org/api/detachhead/basedpyright/1.40.1/file/detachhead.basedpyright-1.40.1.vsix' -o artifacts/basedpyright-1.40.1.vsix
fi
EXPECTED='d6fb62728d1eda5549e3764461c4295edf27943e7ef0a5b17b6a35abc7f4c995'
ACTUAL="$(shasum -a 256 artifacts/basedpyright-1.40.1.vsix | cut -d ' ' -f 1)"
[[ "$ACTUAL" == "$EXPECTED" ]] || { echo 'BasedPyright checksum mismatch.' >&2; exit 1; }
mkdir -p artifacts/basedpyright
unzip -q -o artifacts/basedpyright-1.40.1.vsix -d artifacts/basedpyright
rsync -ac --delete artifacts/basedpyright/extension/ "$APP_DIR/Contents/Resources/app/extensions/basedpyright/"
cp margin/THIRD_PARTY_NOTICES.md "$APP_DIR/Contents/Resources/THIRD_PARTY_NOTICES.md"
VERSION="$(node -p "require('./package.json').version")"
[[ "$VERSION" == "$(node -p "require('./$TUTOR/package.json').version")" ]] || { echo 'Margin and Tutor versions differ.' >&2; exit 1; }
plutil -replace CFBundleDisplayName -string Margin "$APP_DIR/Contents/Info.plist"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$APP_DIR/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$VERSION" "$APP_DIR/Contents/Info.plist"
plutil -replace LSMinimumSystemVersion -string 14.0 "$APP_DIR/Contents/Info.plist"
node scripts/verify-workbench.mjs "$APP_DIR"
# A personal signing identity is opt-in.
SIGNING_IDENTITY="${MARGIN_SIGNING_IDENTITY:--}"
codesign --force --sign "$SIGNING_IDENTITY" --timestamp=none "$RESOURCE_DIR/MarginVoice"
codesign --force --sign "$SIGNING_IDENTITY" --timestamp=none "$RESOURCE_DIR/Runtime/MarginSignIn"
codesign --force --sign "$SIGNING_IDENTITY" --timestamp=none "$RESOURCE_DIR/Runtime/codex"
codesign --force --deep --sign "$SIGNING_IDENTITY" --timestamp=none "$APP_DIR"
# Preserve Node Foundation's Developer ID signature and runtime entitlements.
# Atomic replacement also avoids macOS caching a code signature for an old inode.
cp "$NODE_HOME/bin/node" "$RESOURCE_DIR/Runtime/node.new"
mv -f "$RESOURCE_DIR/Runtime/node.new" "$RESOURCE_DIR/Runtime/node"
codesign --force --sign "$SIGNING_IDENTITY" --timestamp=none "$APP_DIR"
codesign --verify --deep --strict --verbose=2 "$APP_DIR"
if margin_bundle_running "$PUBLISH"; then
  BUILD_LABEL="Preview-$(date +%Y%m%d-%H%M%S)"
  PUBLISH="$WORKBENCH_ROOT/$BUILD_LABEL/Margin.app"
fi
mkdir -p "${PUBLISH:h}"
if [[ -e "$PUBLISH" ]]; then
  [[ ! -L "$PUBLISH" && "$(plutil -extract CFBundleIdentifier raw "$PUBLISH/Contents/Info.plist")" == 'com.margin.workbench' ]] || { echo 'Unexpected build destination.' >&2; exit 1; }
  mv "$PUBLISH" "$STAGING/previous.app"
fi
if ! mv "$APP_DIR" "$PUBLISH"; then
  if [[ -d "$STAGING/previous.app" ]] && ! mv "$STAGING/previous.app" "$PUBLISH"; then
    trap - EXIT
    echo "Cannot restore the last build. It is safe at $STAGING/previous.app" >&2
  fi
  exit 1
fi
print -r -- "$BUILD_LABEL" > "$STAGING/current"
mv -f "$STAGING/current" "$WORKBENCH_ROOT/.current"
echo "Built: $PUBLISH"

#!/bin/zsh
set -eu
PROJECT_DIR="${0:A:h:h}"
cd "$PROJECT_DIR"
if [[ ! -d native/Harness/node_modules ]]; then
  npm ci --prefix native/Harness --ignore-scripts
fi
swift build --package-path native -c release
APP_DIR="$PROJECT_DIR/release/native/Margin.app"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources/Runtime"
cp native/.build/release/Margin "$APP_DIR/Contents/MacOS/Margin"
cp build/icon.icns "$APP_DIR/Contents/Resources/Margin.icns"
cp public/ch08_textFile.txt "$APP_DIR/Contents/Resources/ch08_textFile.txt"
mkdir -p "$APP_DIR/Contents/Resources/Notices"
cp native/Notices/* "$APP_DIR/Contents/Resources/Notices/"
# Bundle Node solely to run the Pi harness and JS/TS. The app UI is Swift/AppKit.
NODE_EXECUTABLE="${MARGIN_NODE:-$(command -v node)}"
NODE_ARCHITECTURES="$(lipo -archs "$NODE_EXECUTABLE")"
if [[ "$NODE_ARCHITECTURES" == "arm64" ]]; then
  cp "$NODE_EXECUTABLE" "$APP_DIR/Contents/Resources/Runtime/node"
elif [[ "$NODE_ARCHITECTURES" == *arm64* ]]; then
  lipo "$NODE_EXECUTABLE" -thin arm64 -output "$APP_DIR/Contents/Resources/Runtime/node"
else
  echo "An arm64 or universal Node.js installation is required." >&2
  exit 1
fi
chmod +x "$APP_DIR/Contents/Resources/Runtime/node"
rsync -a --delete --exclude 'smoke.mjs' native/Harness/ "$APP_DIR/Contents/Resources/Harness/"
# Pi's shrinkwrap includes esbuild binaries for every OS. This build is arm64 macOS.
for ESBUILD_DIR in "$APP_DIR"/Contents/Resources/Harness/node_modules/**/@esbuild(/N); do
  for PLATFORM_DIR in "$ESBUILD_DIR"/*(/N); do
    if [[ "${PLATFORM_DIR:t}" != "darwin-arm64" ]]; then rm -rf "$PLATFORM_DIR"; fi
  done
done
cat > "$APP_DIR/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Margin</string>
<key>CFBundleIdentifier</key><string>com.margin.native</string>
<key>CFBundleName</key><string>Margin</string>
<key>CFBundleDisplayName</key><string>Margin</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>2.0.0</string>
<key>CFBundleVersion</key><string>2</string>
<key>CFBundleIconFile</key><string>Margin</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
<key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
PLIST
codesign --force --sign - "$APP_DIR/Contents/Resources/Runtime/node"
codesign --force --deep --sign - "$APP_DIR"
echo "Native app built: $APP_DIR"

#!/bin/zsh
set -eu
PROJECT_DIR="${0:A:h:h}"
cd "$PROJECT_DIR"
if [[ ! -x release/native/Margin.app/Contents/Resources/Runtime/node ]]; then
  ./scripts/build-native.sh
fi
swift build --package-path native
export MARGIN_RESOURCES="$PROJECT_DIR/release/native/Margin.app/Contents/Resources"
exec native/.build/debug/Margin

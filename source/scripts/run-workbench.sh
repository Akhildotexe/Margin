#!/bin/zsh
set -eu
PROJECT_DIR="${0:A:h:h}"
source "$PROJECT_DIR/scripts/workbench-path.sh"
if [[ ! -d "$APP_DIR" && -z "${MARGIN_BUILD_NAME:-}" && -d "$HOME/Applications/Margin.app" && "$(plutil -extract CFBundleIdentifier raw "$HOME/Applications/Margin.app/Contents/Info.plist")" == 'com.margin.workbench' ]]; then
  APP_DIR="$HOME/Applications/Margin.app"
fi
[[ -d "$APP_DIR" ]] || "$PROJECT_DIR/scripts/build-workbench.sh"
unset ELECTRON_RUN_AS_NODE
open "$APP_DIR"

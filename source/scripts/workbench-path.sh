#!/bin/zsh
# Source after setting PROJECT_DIR. Never write to a path supplied by a workspace.
WORKBENCH_ROOT="$PROJECT_DIR/release/workbench"
BUILD_LABEL="${MARGIN_BUILD_NAME:-}"
if [[ -z "$BUILD_LABEL" && -s "$WORKBENCH_ROOT/.current" ]]; then
  BUILD_LABEL="$(<"$WORKBENCH_ROOT/.current")"
fi
[[ "$BUILD_LABEL" != *[^a-zA-Z0-9_-]* ]] || { echo 'Invalid build label.' >&2; exit 1; }
APP_DIR="$WORKBENCH_ROOT/${BUILD_LABEL:+$BUILD_LABEL/}Margin.app"
margin_bundle_running() {
  ps -A -o comm= | grep -Fqx -- "$1/Contents/MacOS/Margin"
}

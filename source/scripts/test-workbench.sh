#!/bin/zsh
set -eu
unset ELECTRON_RUN_AS_NODE
PROJECT_DIR="${0:A:h:h}"
cd "$PROJECT_DIR"
source "$PROJECT_DIR/scripts/workbench-path.sh"
APP_DIR="${MARGIN_TEST_APP:-$APP_DIR}"
[[ -d "$APP_DIR" ]] || { echo 'Build the app before running its integration tests.' >&2; exit 1; }
TEST_PROFILE="$PROJECT_DIR/artifacts/integration-profile"
LAB_DIR="$TEST_PROFILE/User/globalStorage/margin.margin-tutor/Lab 8-2"
mkdir -p "$LAB_DIR"
rsync -a 'margin/samples/Lab 8-2/' "$LAB_DIR/"
PI_CODING_AGENT_DIR="$TEST_PROFILE/test-pi" MARGIN_TEST_OUTPUT="$PROJECT_DIR/artifacts" "$APP_DIR/Contents/MacOS/Margin" \
  --user-data-dir "$TEST_PROFILE" \
  --extensions-dir "$PROJECT_DIR/artifacts/integration-extensions" \
  --extensionDevelopmentPath="$APP_DIR/Contents/Resources/app/extensions/margin-tutor" \
  --extensionTestsPath="$PROJECT_DIR/margin/tests/workbench.cjs" \
  --disable-workspace-trust --skip-welcome --skip-release-notes "$LAB_DIR"

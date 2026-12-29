#!/bin/zsh
set -eu
PROJECT_DIR="${0:A:h:h}"
source "$PROJECT_DIR/scripts/workbench-path.sh"
[[ -d "$APP_DIR" ]] || "$PROJECT_DIR/scripts/build-workbench.sh"
open "$APP_DIR"

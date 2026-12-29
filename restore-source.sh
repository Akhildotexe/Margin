#!/bin/bash
# Restore the complete Margin 3.5.0 Margo working tree in a new directory.
set -euo pipefail
if [[ $# -ne 1 || -z "$1" ]]; then
    echo "Usage: ./restore-source.sh ../Margin-source" >&2
    exit 2
fi
archive="$(cd "$(dirname "$0")" && pwd -P)"
if [[ ! -f "$archive/source/code-oss/extensions/margin-tutor/src/extension.ts" ]]; then
    echo "Run this script from an intact Margin archive." >&2
    exit 1
fi
for command in git rsync; do
    command -v "$command" >/dev/null || { echo "Install $command and try again." >&2; exit 1; }
done
# mkdir is deliberately non-recursive. Never merge with a preexisting folder.
if ! mkdir -- "$1"; then
    echo "Choose a new folder inside an existing directory." >&2
    exit 1
fi
target="$(cd -- "$1" && pwd -P)"
pin=645f29cc3176500b4b5762ba887cf2a7f0ffdf2c
echo "Fetching Code-OSS 1.137.0..."
GIT_TERMINAL_PROMPT=0 git -c advice.detachedHead=false clone --quiet --depth 1 --branch 1.137.0 --single-branch \
    https://github.com/microsoft/vscode.git "$target/code-oss"
if [[ "$(git -C "$target/code-oss" rev-parse HEAD)" != "$pin" ]]; then
    echo "The Code-OSS revision changed. Stopping before applying Margin files." >&2
    exit 1
fi
rsync -a --exclude '.git' "$archive/source/" "$target/"
echo "Restored Margin at $target"
echo "In that folder, use Node.js 24.18.0 to install the two tutor parser dependencies and run the tests."
echo "npm ci --prefix code-oss/extensions/margin-tutor --include=dev --ignore-scripts"
echo "npm test"

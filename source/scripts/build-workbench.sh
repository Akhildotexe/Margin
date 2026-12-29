#!/bin/zsh
set -eu
PROJECT_DIR="${0:A:h:h}"
cd "$PROJECT_DIR"
NODE_VERSION=24.18.0
NODE_HOME="$PROJECT_DIR/.toolchain/node-v${NODE_VERSION}-darwin-arm64"
if [[ ! -x "$NODE_HOME/bin/node" ]]; then
  mkdir -p .toolchain
  curl -fL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-darwin-arm64.tar.gz" -o ".toolchain/node-v${NODE_VERSION}-darwin-arm64.tar.gz"
  curl -fL "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" -o .toolchain/SHASUMS256.txt
  (cd .toolchain && rg " node-v${NODE_VERSION}-darwin-arm64.tar.gz$" SHASUMS256.txt | shasum -a 256 -c -)
  tar -xzf ".toolchain/node-v${NODE_VERSION}-darwin-arm64.tar.gz" -C .toolchain
fi
export PATH="$NODE_HOME/bin:$PATH"
TUTOR=code-oss/extensions/margin-tutor
if [[ ! -d "$TUTOR/node_modules/smol-toml" || ! -d "$TUTOR/node_modules/jsonc-parser" ]]; then
  npm ci --prefix "$TUTOR" --include=dev --ignore-scripts --no-fund --no-audit
fi
export NODE_OPTIONS='--max-old-space-size=8192'
if [[ ! -d code-oss/node_modules ]]; then (cd code-oss && npm ci); fi
if [[ ! -d margin/harness/node_modules ]]; then npm ci --prefix margin/harness --ignore-scripts; fi
node code-oss/node_modules/@typescript/native/bin/tsc -p code-oss/extensions/margin-tutor --noEmit
node code-oss/node_modules/@typescript/native/bin/tsc -p code-oss/src/tsconfig.json --noEmit --skipLibCheck
npm test
(cd code-oss && npm run gulp -- vscode-darwin-arm64-min)
./scripts/assemble-workbench.sh

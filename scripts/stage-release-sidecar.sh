#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../caret-agent-sdk"
# Install from the SDK lockfile in a fresh directory so dev dependencies and
# local configuration never become release resources.
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp package.json bun.lock "$stage/"
(
  cd "$stage"
  bun install --production --frozen-lockfile
)
mkdir -p runtime/dist
cp dist/sidecar.cjs runtime/dist/
cp package.json runtime/
rm -rf runtime/node_modules
mv "$stage/node_modules" runtime/

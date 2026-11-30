#!/usr/bin/env bash
# Copy the release-built Caret.app to Applications so it appears in the Dock, Launchpad, and /Applications.
# Tauri does not install the bundle; run this after `bun run build:release` (or use `bun run install:caret`).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILT_APP="${ROOT}/src-tauri/target/release/bundle/macos/Caret.app"

if [[ ! -d "$BUILT_APP" ]]; then
  echo "error: ${BUILT_APP} not found." >&2
  echo "  Run: bun run build:release" >&2
  exit 1
fi

set +e
rm -rf "/Applications/Caret.app"
ditto "$BUILT_APP" "/Applications/Caret.app"
DITTO_RC=$?
set -e

if [[ "$DITTO_RC" -eq 0 ]]; then
  echo "Installed: /Applications/Caret.app"
  open -R "/Applications/Caret.app"
  exit 0
fi

echo "warning: could not copy to /Applications (exit $DITTO_RC); using ${HOME}/Applications" >&2
USER_APPS="${HOME}/Applications"
mkdir -p "$USER_APPS"
rm -rf "${USER_APPS}/Caret.app"
ditto "$BUILT_APP" "${USER_APPS}/Caret.app"
echo "Installed: ${USER_APPS}/Caret.app (Launchpad and Spotlight pick this up after a short delay.)"
open -R "${USER_APPS}/Caret.app"

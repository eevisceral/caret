#!/usr/bin/env bash
set -euo pipefail

fail() {
  echo "Caret installation failed. $1" >&2
  exit 1
}

[[ "$(uname -s)" == Darwin ]] || fail "This installer requires macOS."

launch=true
if [[ "${1:-}" == --no-launch ]]; then
  launch=false
  shift
fi

root="$(cd "$(dirname "$0")/.." && pwd)"
built_app="${1:-}"
if [[ -z "$built_app" ]]; then
  target_dir=$(
    cargo metadata --manifest-path "$root/src-tauri/Cargo.toml" --no-deps --format-version 1 |
      node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).target_directory'
  )
  built_app="$target_dir/release/bundle/macos/Caret.app"
fi
[[ -d "$built_app" ]] || fail "Build Caret first with bun run build:release."
bash "$root/scripts/verify-release-bundle.sh" "$built_app"

user_apps="$HOME/Applications"
apps=/Applications
if [[ -e "$user_apps/Caret.app" || ! -w "$apps" ]]; then
  apps="$user_apps"
fi
app="$apps/Caret.app"

open_app() {
  if [[ "$launch" == true ]]; then
    open "$app" || fail "Open $app from Finder."
  fi
}

# Reopen an identical, intact copy without replacing it or interrupting a run.
bundle_hash() {
  codesign -d --verbose=4 "$1" 2>&1 | awk -F= '$1 == "CDHash" { print $2 }'
}
if [[ -d "$app" ]]; then
  installed_hash=$(bundle_hash "$app" || true)
  if [[ -n "$installed_hash" && "$installed_hash" == "$(bundle_hash "$built_app")" ]] &&
    codesign --verify --deep --strict "$app" 2>/dev/null; then
    echo "Caret is already installed at $app"
    open_app
    exit 0
  fi
fi

if pgrep -x Caret >/dev/null; then
  fail "Quit Caret with Command-Q, then run bun run install:caret again."
fi

mkdir -p "$apps"
# Copy alongside the destination so a failed copy leaves the installed app intact.
stage="$(mktemp -d "$apps/.caret-install.XXXXXXXX")"
trap 'rmdir "$stage" 2>/dev/null || true' EXIT
if ! ditto "$built_app" "$stage/Caret.app"; then
  rm -rf "$stage/Caret.app"
  fail "Could not copy the bundle into $apps."
fi

if [[ -e "$app" || -L "$app" ]]; then
  mv "$app" "$stage/previous.app" || fail "Could not move the installed app. New bundle at $stage."
fi
if ! mv "$stage/Caret.app" "$app"; then
  if [[ -e "$stage/previous.app" || -L "$stage/previous.app" ]]; then
    mv "$stage/previous.app" "$app" || fail "Restore the previous app from $stage/previous.app."
  fi
  fail "Could not move Caret into $apps. New bundle at $stage."
fi
rm -rf "$stage/previous.app"
echo "Installed Caret at $app"
open_app

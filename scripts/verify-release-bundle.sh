#!/usr/bin/env bash
# Verifies a packaged Caret macOS .app bundle before it is shipped:
# bundle layout, Info.plist identity, the compiled sidecar bundle, and the
# presence of both frontend assets. Exits non-zero on the first missing piece.
set -euo pipefail

APP_PATH="${1:-}"
if [[ -z "$APP_PATH" || ! -d "$APP_PATH" ]]; then
  echo "usage: verify-release-bundle.sh <path-to-Caret.app>" >&2
  exit 2
fi

fail() {
  echo "FAIL: $1" >&2
  exit 1
}

CONTENTS="$APP_PATH/Contents"
[[ -f "$CONTENTS/Info.plist" ]] || fail "Info.plist missing"
IDENTIFIER=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$CONTENTS/Info.plist") ||
  fail "CFBundleIdentifier missing"
[[ "$IDENTIFIER" == "io.github.eevisceral.caret" ]] || fail "unexpected app bundle identifier $IDENTIFIER"
EXECUTABLE=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$CONTENTS/Info.plist") ||
  fail "CFBundleExecutable missing"
MAIN_BIN="$CONTENTS/MacOS/$EXECUTABLE"
[[ -f "$MAIN_BIN" && -x "$MAIN_BIN" ]] || fail "main binary missing or not executable"

# A release must load on machines without the build host's Homebrew libraries.
LINKS=$(otool -L "$MAIN_BIN")
EXTERNAL_LIBRARIES=$(awk '/^[[:space:]]/ && $1 !~ /^\/(System\/Library|usr\/lib)\// { print $1 }' <<< "$LINKS")
[[ -z "$EXTERNAL_LIBRARIES" ]] || fail "app links to external libraries:
$EXTERNAL_LIBRARIES"

# Run the same entry point the installed app uses. Ping is local and needs no API key.
SDK_ROOT="$CONTENTS/Resources/caret-agent-sdk"
SIDECAR="$SDK_ROOT/dist/sidecar.cjs"
[[ -f "$SIDECAR" ]] || fail "sidecar.cjs missing at $SIDECAR"
[[ -f "$SDK_ROOT/node_modules/@cursor/sdk/package.json" ]] || fail "bundled @cursor/sdk missing"
[[ -f "$SDK_ROOT/node_modules/zod/package.json" ]] || fail "bundled zod missing"
[[ -f "$SDK_ROOT/node_modules/@statsig/js-client/package.json" ]] || fail "bundled Statsig dependency missing"
ARCHITECTURES=$(lipo -archs "$MAIN_BIN")
for arch in $ARCHITECTURES; do
  case "$arch" in
    arm64) sdk_arch=arm64 ;;
    x86_64) sdk_arch=x64 ;;
    *) fail "unsupported app architecture $arch" ;;
  esac
  for helper in rg cursorsandbox; do
    [[ -x "$SDK_ROOT/node_modules/@cursor/sdk-darwin-$sdk_arch/bin/$helper" ]] ||
      fail "SDK helper $helper missing for $arch"
  done
done
node --input-type=module - "$SIDECAR" <<'JS' || fail "bundled sidecar did not respond to ping"
import { spawnSync } from "node:child_process";
const env = { ...process.env };
delete env.CURSOR_API_KEY;
delete env.NODE_PATH;
delete env.NODE_OPTIONS;
const result = spawnSync(process.execPath, ["--no-global-search-paths", process.argv[2]], {
  input: '{"op":"ping","id":"release-smoke"}\n',
  encoding: "utf8",
  timeout: 10000,
  env,
});
const expected = '{"reply":{"id":"release-smoke","payload":{"ok":true}}}';
if (result.status !== 0 || !result.stdout?.split("\n").includes(expected)) {
  console.error(result.error ?? (result.stderr || result.stdout));
  process.exit(1);
}
JS

# Tauri 2 embeds the frontend assets in the main binary; check the marker.
# `grep -c` (not `-q`) so pipefail does not turn an early exit into a failure.
if [ "$(strings "$MAIN_BIN" | grep -c "<!DOCTYPE html>" || true)" -eq 0 ]; then
  fail "frontend assets are not embedded in the main binary"
fi

# Codesign identity (ad-hoc allowed; release signing is verified in the release workflow).
if command -v codesign >/dev/null 2>&1; then
  codesign --verify --deep --strict "$APP_PATH" || fail "invalid bundle signature"
fi

echo "OK: bundle layout verified at $APP_PATH"

#!/usr/bin/env bash
# Signs and notarizes a packaged Caret.app.
#
# Required environment (set as GitHub secrets or locally):
#   MACOS_CERTIFICATE              base64 of a Developer ID Application .p12
#   MACOS_CERTIFICATE_PASSWORD     the .p12 password
#   APPLE_ID / APPLE_TEAM_ID /
#   APPLE_APP_SPECIFIC_PASSWORD    notarytool credentials (App Store Connect)
set -euo pipefail

APP_PATH="${1:?usage: sign-and-notarize.sh <path-to-Caret.app>}"
: "${MACOS_CERTIFICATE:?MACOS_CERTIFICATE missing}"
: "${MACOS_CERTIFICATE_PASSWORD:?MACOS_CERTIFICATE_PASSWORD missing}"
: "${APPLE_ID:?APPLE_ID missing}"
: "${APPLE_TEAM_ID:?APPLE_TEAM_ID missing}"
: "${APPLE_APP_SPECIFIC_PASSWORD:?APPLE_APP_SPECIFIC_PASSWORD missing}"

[[ -d "$APP_PATH/Contents" ]] || { echo "App bundle missing at $APP_PATH" >&2; exit 1; }
scratch=$(mktemp -d)
KEYCHAIN_PATH="$scratch/signing.keychain-db"
KEYCHAIN_PASSWORD="${KEYCHAIN_PASSWORD:-$(openssl rand -hex 12)}"

cleanup() {
  security delete-keychain "$KEYCHAIN_PATH" >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap cleanup EXIT

# Import the signing identity into a fresh temporary keychain.
printf '%s' "$MACOS_CERTIFICATE" | base64 --decode > "$scratch/certificate.p12"
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN_PATH"
security set-keychain-settings -lut 21600 "$KEYCHAIN_PATH"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN_PATH"
security import "$scratch/certificate.p12" -k "$KEYCHAIN_PATH" \
  -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
rm -f "$scratch/certificate.p12"
security set-key-partition-list -S apple-tool:,apple-signing: -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN_PATH" >/dev/null

IDENTITY=$(security find-identity -v -p codesigning "$KEYCHAIN_PATH" \
  | grep -m1 "Developer ID Application" \
  | sed -E 's/.*"([^"]+)"$/\1/')
[[ -n "$IDENTITY" ]] || { echo "No Developer ID Application identity found in the provided certificate." >&2; exit 1; }
echo "Signing with: $IDENTITY"

# Sign the SDK executables inside Resources before sealing the app.
sign=(codesign --force --options runtime --timestamp --keychain "$KEYCHAIN_PATH" --sign "$IDENTITY")
for helper in "$APP_PATH"/Contents/Resources/caret-agent-sdk/node_modules/@cursor/sdk-darwin-*/bin/*; do
  [[ -f "$helper" && -x "$helper" ]] || continue
  "${sign[@]}" "$helper"
done
"${sign[@]}" --preserve-metadata=entitlements "$APP_PATH"
codesign --verify --deep --strict "$APP_PATH"

# Submit an archive, then staple the approved ticket to the original app.
archive="$scratch/Caret.zip"
ditto -c -k --keepParent "$APP_PATH" "$archive"
result="$scratch/notarization.json"
if ! xcrun notarytool submit "$archive" \
  --apple-id "$APPLE_ID" \
  --team-id "$APPLE_TEAM_ID" \
  --password "$APPLE_APP_SPECIFIC_PASSWORD" \
  --wait --output-format json > "$result"; then
  cat "$result" >&2
  exit 1
fi
node --input-type=module - "$result" <<'JS'
import { readFileSync } from "node:fs";
const { id, status, message } = JSON.parse(readFileSync(process.argv[2], "utf8"));
console.log(`Notarization ${id}: ${status}`);
if (status !== "Accepted") {
  console.error(message ?? "Use the submission ID to retrieve the notarization log.");
  process.exit(1);
}
JS

xcrun stapler staple "$APP_PATH"

# Gate check: everything must verify.
codesign --verify --deep --strict "$APP_PATH"
spctl -a -t run "$APP_PATH"

echo "OK: signed and notarized $APP_PATH"

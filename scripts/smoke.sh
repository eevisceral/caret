#!/usr/bin/env bash
# CI/local smoke: frontend + Rust static checks + release binary (no notarization).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== typecheck =="
bun run typecheck

echo "== ipc:inventory =="
bun run ipc:inventory || true

echo "== vite build =="
bun run build

echo "== clippy (deny warnings) =="
( cd src-tauri && cargo clippy -- -D warnings )

echo "== cargo build (release) =="
( cd src-tauri && cargo build --release )

echo "== tauri build (macOS .app only; omit dmg for CI/smoke reliability) =="
bun x tauri build --bundles app

echo "== smoke OK =="

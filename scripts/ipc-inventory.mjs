#!/usr/bin/env node
/**
 * Compare Tauri IPC surface: Rust `generate_handler![...]` vs `invoke("...",` in
 * `src/services/tauri/**` (and legacy `tauri.ts` if no split). No dependencies — stdlib only.
 * Parses `invoke<…>(` with **balanced** `<`/`>` so nested generics (e.g. `invoke<Record<…>>(` for `get_git_log`) are not dropped.
 *
 * Usage: node scripts/ipc-inventory.mjs [--json]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(__dirname, "..");

function extractRustCommandIds(libSource) {
  const marker = "generate_handler![";
  const idx = libSource.indexOf(marker);
  if (idx === -1) {
    throw new Error(
      `Could not find ${marker} in src-tauri/src/lib.rs (Tauri handler list).`,
    );
  }
  let depth = 1;
  let i = idx + marker.length;
  const start = i;
  for (; i < libSource.length && depth > 0; i++) {
    const ch = libSource[i];
    if (ch === "[") depth++;
    else if (ch === "]") depth--;
  }
  if (depth !== 0) {
    throw new Error("Unbalanced brackets in generate_handler! block.");
  }
  const inner = libSource.slice(start, i - 1);
  return inner
    .split(",")
    .map((s) => {
      let token = s.trim().split(/\s+/)[0] ?? "";
      if (token.includes("::")) {
        token = token.split("::").pop() ?? token;
      }
      return token;
    })
    .filter((id) => id.length > 0 && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(id));
}

/**
 * Skip a balanced TypeScript generic starting at `j` if `s[j] === "<"`.
 * The old `[^>]*` pattern broke on `invoke<Record<string, unknown> & { … }>(...)`.
 */
function skipBalancedTypeArgs(s, j) {
  if (j >= s.length || s[j] !== "<") {
    return j;
  }
  let depth = 1;
  j++;
  while (j < s.length && depth > 0) {
    const c = s[j];
    if (c === "<") {
      depth++;
    } else if (c === ">") {
      depth--;
    }
    j++;
  }
  return j;
}

function extractJsInvokeNames(tauriTsSource) {
  const names = new Set();
  const src = tauriTsSource;
  let i = 0;
  while (i < src.length) {
    const hit = src.indexOf("invoke", i);
    if (hit === -1) {
      break;
    }
    const before = hit > 0 ? src[hit - 1] : "";
    if (/[A-Za-z0-9_.]/.test(before)) {
      i = hit + 6;
      continue;
    }
    let j = hit + 6;
    while (j < src.length && /\s/.test(src[j])) {
      j++;
    }
    j = skipBalancedTypeArgs(src, j);
    while (j < src.length && /\s/.test(src[j])) {
      j++;
    }
    if (j < src.length && src[j] === "(") {
      j++;
      while (j < src.length && /\s/.test(src[j])) {
        j++;
      }
      if (j < src.length && src[j] === '"') {
        j++;
        const start = j;
        while (j < src.length && src[j] !== '"') {
          if (src[j] === "\\") {
            j++;
          }
          j++;
        }
        if (j > start) {
          names.add(src.slice(start, j));
        }
      }
    }
    i = hit + 6;
  }
  return [...names].sort();
}

function main() {
  const jsonOut = process.argv.includes("--json");
  const libPath = path.join(REPO_ROOT, "src-tauri", "src", "lib.rs");
  const tauriBarrel = path.join(REPO_ROOT, "src", "services", "tauri.ts");
  const tauriDir = path.join(REPO_ROOT, "src", "services", "tauri");

  const libSource = fs.readFileSync(libPath, "utf8");
  let tauriSource = "";
  if (fs.existsSync(tauriDir) && fs.statSync(tauriDir).isDirectory()) {
    for (const name of fs.readdirSync(tauriDir).sort()) {
      if (name.endsWith(".ts")) {
        tauriSource += fs.readFileSync(path.join(tauriDir, name), "utf8");
      }
    }
  }
  tauriSource += fs.readFileSync(tauriBarrel, "utf8");

  const rustList = extractRustCommandIds(libSource);
  const rustSet = new Set(rustList);
  const jsList = extractJsInvokeNames(tauriSource);
  const jsSet = new Set(jsList);

  const inBoth = rustList.filter((id) => jsSet.has(id)).sort();
  const jsNotRust = jsList.filter((id) => !rustSet.has(id));
  const rustNotJs = rustList.filter((id) => !jsSet.has(id));

  const payload = {
    rustCount: rustList.length,
    jsInvokeCount: jsList.length,
    inBothCount: inBoth.length,
    jsNotRustCount: jsNotRust.length,
    rustNotJsCount: rustNotJs.length,
    registeredInRust: [...rustList].sort(),
    invokeInJs: jsList,
    inBoth,
    inJsNotInRust: jsNotRust,
    inRustNotInJs: rustNotJs,
  };

  if (process.argv.includes("--check") && jsNotRust.length > 0) {
    console.error(`Unregistered Tauri commands: ${jsNotRust.join(", ")}`);
    process.exitCode = 1;
  }

  if (jsonOut) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log("IPC inventory (Rust generate_handler vs JS invoke first-arg strings)\n");
  console.log(`  Registered in Rust:     ${payload.rustCount}`);
  console.log(`  Distinct invoke names in tauri service: ${payload.jsInvokeCount}`);
  console.log(`  In both:                ${payload.inBothCount}`);
  console.log(`  In JS, not in Rust:     ${payload.jsNotRustCount}`);
  console.log(`  In Rust, not in JS:     ${payload.rustNotJsCount}`);
  console.log("\n--- In both ---");
  console.log(inBoth.join(", ") || "(none)");
  console.log("\n--- In JS, not in Rust (sample) ---");
  if (jsNotRust.length <= 40) {
    console.log(jsNotRust.join(", ") || "(none)");
  } else {
    console.log(jsNotRust.slice(0, 40).join(", "));
    console.log(`... and ${jsNotRust.length - 40} more`);
  }
  console.log("\n--- In Rust, not in JS ---");
  console.log(rustNotJs.join(", ") || "(none)");
  console.log("\nTip: --json for machine-readable output.");
}

main();

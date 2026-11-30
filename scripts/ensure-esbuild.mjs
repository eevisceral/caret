/**
 * Vite pre-bundles `vite.config.*` with esbuild; the esbuild native binary must
 * be present. Bun and some installers skip dependency postinstall unless
 * the package is trusted (see `trustedDependencies` in package.json).
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(join(root, "package.json"));

let installPath;
try {
  installPath = join(
    dirname(require.resolve("esbuild/package.json")),
    "install.js",
  );
} catch {
  process.exit(0);
}

if (!existsSync(installPath)) {
  process.exit(0);
}

const result = spawnSync(process.execPath, [installPath], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});

process.exit(result.status ?? 1);

/**
 * `@cursor/sdk` depends on `sqlite3`, which compiles with node-gyp.
 * Python 3.12+ has no stdlib `distutils` (removed entirely in 3.13+), so
 * node-gyp's configure step fails unless setuptools is installed.
 * Prints a python executable that can import distutils.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const venvDir = path.join(tmpdir(), "caret-node-gyp-python");
const venvPython = path.join(venvDir, "bin", "python");

function canImportDistutils(python) {
  const probe = spawnSync(python, ["-c", "import distutils"], { stdio: "ignore" });
  return probe.status === 0;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (canImportDistutils("python3")) {
  process.stdout.write("python3\n");
  process.exit(0);
}

if (!existsSync(venvPython)) {
  const created = spawnSync("python3", ["-m", "venv", venvDir], { stdio: "inherit" });
  if (created.status !== 0) {
    fail("python3 -m venv failed; sqlite3 cannot build for the agent sidecar.");
  }
}

if (!canImportDistutils(venvPython)) {
  const installed = spawnSync(venvPython, ["-m", "pip", "install", "-q", "setuptools"], {
    stdio: "inherit",
  });
  if (installed.status !== 0 || !canImportDistutils(venvPython)) {
    fail("Could not install setuptools for node-gyp. The agent sidecar needs sqlite3.");
  }
}

process.stdout.write(`${venvPython}\n`);

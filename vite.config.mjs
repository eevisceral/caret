import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };

const appVersion = pkg.version;
const host = process.env.TAURI_DEV_HOST;
const appBuildDate = process.env.APP_BUILD_DATE ?? "";
const appGitBranch = process.env.APP_GIT_BRANCH ?? "dev";
const appCommitHash = process.env.APP_COMMIT_HASH ?? "local";

// https://vite.dev/config/ — if you see "write EPIPE" from esbuild, run
// `bun run postinstall` (or `node scripts/ensure-esbuild.mjs`) after install.
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_BUILD_DATE__: JSON.stringify(appBuildDate),
    __APP_GIT_BRANCH__: JSON.stringify(appGitBranch),
    __APP_COMMIT_HASH__: JSON.stringify(appCommitHash),
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@services": fileURLToPath(new URL("./src/services", import.meta.url)),
      "@utils": fileURLToPath(new URL("./src/utils", import.meta.url)),
      "@cursorSdk": fileURLToPath(new URL("./caret-agent-sdk/src", import.meta.url)),
    },
  },
  plugins: [react()],

  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom/client"],
          map: ["@xyflow/react", "dagre"],
          markdown: ["react-markdown", "remark-gfm", "prismjs"],
        },
      },
    },
  },

  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.{test,spec}.{ts,tsx}", "src/**/*.vitest.ts"],
    exclude: ["**/*.bun.test.ts"],
  },
});

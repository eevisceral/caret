# caret-agent-sdk

The Node sidecar that Caret's Rust shell spawns to run [`@cursor/sdk`](https://docs.grok.com/build/agents-window/sdk/typescript).

- `src/sidecar.ts` reads one JSON request per line on stdin (`attachAgent`, `sendPrompt`, `cancelRun`, `respondPermission`, `listAgents`, `listModels`, `checkApiKey`, …) and writes one JSON response or event per line on stdout.
- `src/sdkEventMirror.ts` maps SDK stream deltas to the `method` + `params` events the UI consumes.

It is built automatically by the root `predev` / `prebuild` scripts (`bun run build:sidecar`) into `dist/sidecar.cjs`.

```bash
bun install
bun run build
```

// The toolchain, through Vite+ (`vp`):
//   vp check   format (Oxfmt), lint (Oxlint) and type-check (TypeScript 7) — at commit (.vite-hooks/pre-commit)
//   vp lint    lint and type-check, no formatting: while editing
//   vp test    the tests (Vitest), tests/*.test.ts
//   vp pack    the desktop app's main process and the commands it runs, one file each → dist/app/, every
//              dependency bundled in (the package has no node_modules; Electron is the runtime). Not needed to
//              run from source: `node app/sync.ts`, `pnpm serve`.

import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    printWidth: 110,
    ignorePatterns: ["dist/**", "data/**", "pnpm-lock.yaml", "*.md"],
  },
  lint: {
    ignorePatterns: ["dist/**"],
    options: { typeAware: true, typeCheck: true },
  },
  staged: { "*": "vp check --fix" },
  test: {
    root: fileURLToPath(new URL(".", import.meta.url)), // not .pathname: "/C:/…" on Windows
    include: ["tests/*.test.ts"],
  },
  pack: {
    entry: {
      electron: "shell/electron/main.ts",
      // run by the app as their own processes, with Electron's Node (src/place.ts command())
      sync: "app/sync.ts",
      daily: "app/daily.ts",
      "chat-tools": "app/chat-tools.ts",
      // the command line (`digest show …`, shell/electron/main.ts), and digest's skill's way in
      cli: "app/cli.ts",
      // the ACP adapters, run on Electron's Node over the user's own Claude Code and Codex (src/agents.ts)
      "claude-agent-acp": "node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js",
      "codex-acp": "node_modules/@agentclientprotocol/codex-acp/dist/index.js",
      // acp-chat's local agent, for a model served on this computer
      "local-agent": "node_modules/@sigmasd/acp-chat/dist/local-agent.mjs",
    },
    outDir: "dist/app",
    format: "esm",
    platform: "node",
    target: "node24",
    clean: true,
    dts: false,
    deps: { alwaysBundle: [/.*/], neverBundle: ["electron"], onlyBundle: false },
  },
});

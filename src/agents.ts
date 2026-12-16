// Who digest's agents are, for the chat (src/app-server.ts) and the digest writer (src/summarise.ts), wherever
// digest runs:
//
// - From the checkout, with Node (`pnpm serve`, `pnpm digest`…): acp-chat's own, the adapters from
//   node_modules (they're digest's dependencies).
// - With Electron (the desktop app, and the commands it runs with Electron's Node: the morning run, the
//   sync): the ACP adapters bundled with digest (dist/app/claude-agent-acp.mjs, codex-acp.mjs: a few MB) run
//   on Electron's own Node, over the user's own Claude Code and Codex (not shipped: some 800 MB, signed in to
//   their subscription), which acp-chat finds where they were installed. opencode speaks ACP itself. acp-chat's
//   local agent (dist/app/local-agent.mjs) runs there too, over a model served on this computer (llamatop,
//   llama-server, Ollama, LM Studio).
//
// The local agent also finds llamatop on the user's other computers over Tailscale (`devices`: a laptop
// without a GPU uses the PC's runs, nothing to type); the computers that ran it are remembered in the data
// folder's devices.json, so the model list can say "pc is off".
//
// A program not found: acp-chat offers its agent as not installed, and says where to get it.

import { AGENTS, type AgentSpec } from "@sigmasd/acp-chat";
import { join } from "node:path";
import { APP_DIR, dataDir } from "./place.ts";

/** The adapters packed into dist/app/ (vite.config.ts), by agent. */
const ADAPTERS: Record<string, string> = {
  claude: "claude-agent-acp.mjs",
  codex: "codex-acp.mjs",
  local: "local-agent.mjs",
};

/** One agent by its id (claude, codex, opencode, local). */
export function agentSpec(id: string): AgentSpec {
  const make = AGENTS[id];
  if (!make) throw new Error(`no agent "${id}" (${Object.keys(AGENTS).join(", ")})`);
  const adapter = ADAPTERS[id];
  const devices = id === "local" ? { devices: true, seen: join(dataDir(), "devices.json") } : {};
  if (process.versions.electron && adapter) {
    return make({ adapter: join(APP_DIR, "dist/app", adapter), node: process.execPath, ...devices });
  }
  return make({ root: APP_DIR, ...devices });
}

/** The four, for the chat. */
export function agentSpecs(): AgentSpec[] {
  return ["claude", "codex", "opencode", "local"].map(agentSpec);
}

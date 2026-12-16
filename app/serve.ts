// `node app/serve.ts` (or `pnpm serve`): the digest in your browser, with the chat. A local server on
// 127.0.0.1 (src/app-server.ts) that serves the day pages and the chat's routes; each page then shows a
// "Chat" button and an "Ask" on each card, answered by Claude, Codex or opencode through acp-chat, with the
// same three read-only archive tools as the terminal chat, and saved as they go. The calendar also offers the
// days the archive has but no digest yet: "Make" runs the digest for that day here, its progress shown on the
// page; today can be made so far (synced first, then marked partial on its page). The "Daily" button turns
// the morning run (src/timer.ts) on and off and says how its last one went. Who may use it: src/site.ts.
// The desktop app (shell/electron/) runs the same server in its window.
//
//   --port 8730
//   --agent codex          who makes missing days (also $DIGEST_AGENT), as in `pnpm digest`
//   --model gpt-6.2-sol    its model (also $DIGEST_MODEL)
//   --effort high          its effort (also $DIGEST_EFFORT)
//   --data PATH            the data folder (also $DIGEST_DATA; default: data/ here, src/place.ts)
//
// It prints the address to open once per browser (it carries a token, kept in <data>/serve-token so the
// address stays the same from one start to the next); after that, http://127.0.0.1:8730/ is enough.

import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENTS } from "@sigmasd/acp-chat";
import { startDigest } from "../src/app-server.ts";
import { dataDir } from "../src/place.ts";
import type { Writer } from "../src/summarise.ts";

const options = { port: 8730, data: dataDir() };
const asked: Partial<Writer> = {};
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index++) {
  const [flag, inline] = argv[index]!.split("=", 2);
  const value = inline ?? argv[++index];
  if (flag === "--port" && value) options.port = Number(value);
  else if (flag === "--agent" && value && value in AGENTS) asked.agent = value;
  else if (flag === "--model" && value) asked.model = value;
  else if (flag === "--effort" && value) asked.effort = value;
  else if (flag === "--data" && value) options.data = value;
  else {
    console.error(
      "usage: node app/serve.ts [--port 8730] [--agent claude|codex|opencode|local] [--model NAME] [--effort LEVEL]\n" +
        "                         [--data PATH]",
    );
    process.exit(1);
  }
}

mkdirSync(options.data, { recursive: true });
const token = loadToken(join(options.data, "serve-token"));
let server;
try {
  server = await startDigest({ port: options.port, token, data: options.data, asked });
} catch (error) {
  console.error(`Can't listen on 127.0.0.1:${options.port}: ${(error as Error).message} (another --port?)`);
  process.exit(1);
}
console.log(`Digest: ${server.origin}/?token=${token}`);
console.log("(open it once per browser; Ctrl+C stops the server and the agents)");
const devices = server.devices();
if (devices.on) console.log(`From your other devices: ${devices.url ?? `not yet (${devices.error})`}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close();
    process.exit(0);
  });
}

/** The token from the last start, or a new one (readable by you only). */
function loadToken(file: string): string {
  try {
    const saved = readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{32}$/.test(saved)) return saved;
  } catch {
    // first start
  }
  const fresh = randomBytes(16).toString("hex");
  writeFileSync(file, `${fresh}\n`, { mode: 0o600 });
  return fresh;
}

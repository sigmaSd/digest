// Where digest is and where it keeps its data, the same from the checkout (`node app/serve.ts`, the tests)
// and from the installed app (Electron, shell/electron/main.ts, its code packed into dist/app/ inside
// app.asar):
//
// - APP_DIR: digest's own files (the prompt, the packed commands): the folder with its package.json.
// - dataDir(): the archive, the digests, the chats. $DIGEST_DATA if set; else data/ in the checkout, as
//   always; else, installed, ~/.local/share/digest ($XDG_DATA_HOME) on Linux, %LOCALAPPDATA%\digest on
//   Windows, ~/Library/Application Support/digest on macOS.
// - command(name): one of digest's commands (sync, daily, chat-tools, cli) as its own process: `node
//   app/<name>.ts` from the checkout, else Electron's own Node on the packed dist/app/<name>.mjs (an
//   installed app has no other Node to count on).
//
// And from the copy of the command line an installed app keeps in its data folder (src/command-copy.ts), run by the
// user's own Node: its data is the folder it's in, and its commands are beside it.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** digest's folder: the nearest one up from this code with a package.json (the checkout, or app.asar). */
export const APP_DIR = (() => {
  let folder = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(folder, "package.json"))) {
    const up = dirname(folder);
    if (up === folder) throw new Error("digest's package.json not found");
    folder = up;
  }
  return folder;
})();

/** Running from an installed package (Electron's app.asar), not the checkout. */
export const INSTALLED = /\.asar([\\/]|$)/.test(APP_DIR);

/** The command line's copy in the data folder (src/command-copy.ts): neither the checkout nor the package. */
const COPY = !INSTALLED && !existsSync(join(APP_DIR, "src"));

/** Where the data lives (see the top): installed, the system's place for an app's data. */
export function dataDir(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  installed = INSTALLED,
): string {
  if (env.DIGEST_DATA) return env.DIGEST_DATA;
  if (COPY) return dirname(APP_DIR);
  if (!installed) return join(APP_DIR, "data");
  if (platform === "win32") return join(env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "digest");
  if (platform === "darwin") return join(homedir(), "Library", "Application Support", "digest");
  return join(env.XDG_DATA_HOME || join(homedir(), ".local/share"), "digest");
}

/** The archive, the day pages, the saved chats, the agents' working folders, all in dataDir(). */
export function dataPaths(data = dataDir()) {
  return {
    data,
    db: join(data, "digest.db"),
    digests: join(data, "digests"),
    chats: join(data, "chats"),
    /** The chat agents' working folder: empty, nothing there for them to read. */
    chatWork: join(data, "chat"),
    /** The digest writers' working folder. */
    agentWork: join(data, "agent-work"),
    /** The app's settings: "Open from your other devices" (src/devices.ts). */
    settings: join(data, "settings.json"),
    /** The command line's copy (src/command-copy.ts): cli.mjs, for the user's own Node. */
    command: join(data, "command"),
  };
}

/** The command line's commands (app/cli.ts): `digest <one of these>` runs it instead of the window. */
export const CLI_COMMANDS = ["days", "show", "thread", "day", "sql", "status", "sync", "skill", "help"];

export type Command = { command: string; args: string[]; env: Record<string, string> };

/** One of digest's commands as a process of its own (see the top). */
export function command(name: "sync" | "daily" | "chat-tools" | "cli", args: string[] = []): Command {
  if (process.versions.electron) {
    return {
      command: process.execPath,
      args: [join(APP_DIR, "dist/app", `${name}.mjs`), ...args],
      env: { ELECTRON_RUN_AS_NODE: "1" },
    };
  }
  const file = COPY ? join(APP_DIR, `${name}.mjs`) : join(APP_DIR, "app", `${name}.ts`);
  return { command: process.execPath, args: [file, ...args], env: {} };
}

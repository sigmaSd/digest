// Running whichever agent CLI writes the summary: the app calls no model API itself, so changing model is a
// different command line. The prompt goes in on stdin (`claude -p`), or, when the command contains
// `{file}`, as a file path (`opencode run -f {file} "…"`). The answer is whatever the command prints.

import { spawn } from "node:child_process";

/** The default: Claude Code, non-interactive. */
export const DEFAULT_AGENT = "claude -p";

/** Runs `command` through the shell with the prompt; resolves with its standard output. */
export function runAgent(
  command: string,
  prompt: string,
  promptFile: string,
  timeoutMs = 15 * 60_000,
): Promise<string> {
  const usesFile = command.includes("{file}");
  const line = usesFile ? command.replaceAll("{file}", quote(promptFile)) : command;
  return new Promise((resolve, reject) => {
    const child = spawn("sh", ["-c", line], { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => (out += chunk));
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`"${line}" ${signal ? `was stopped (${signal})` : `exited with ${code}`}`));
    });
    child.stdin.on("error", () => {
      // A command that doesn't read stdin (the {file} form) may close it early: not worth failing for.
    });
    child.stdin.end(usesFile ? "" : prompt);
  });
}

function quote(path: string): string {
  return `'${path.replaceAll("'", "'\\''")}'`;
}

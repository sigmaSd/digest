// Writing a summary through an agent (over ACP, against a fake one): the model and effort asked for are
// set, the agent gets no tools, the answer comes back whole, and a wrong model or a refused turn is a clear
// error.

import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { codex, type AgentSpec } from "@sigmasd/acp-chat";
import { Stopped, summarise, writer } from "../src/summarise.ts";

const fake: AgentSpec = {
  id: "fake",
  label: "Fake",
  command: process.execPath,
  args: [fileURLToPath(new URL("./_fake-agent.ts", import.meta.url))],
  prepare: () => ({ instructionsInPrompt: false }),
};
const where = {
  root: fileURLToPath(new URL("..", import.meta.url)),
  cwd: fileURLToPath(new URL(".", import.meta.url)),
};

test("summarise: the model and effort asked for are set, no tools are given, the answer comes whole", async () => {
  const chunks: string[] = [];
  const { text, by } = await summarise("Summarise this.", {
    ...where,
    agent: fake,
    model: "big",
    effort: "high",
    progress: (event) => {
      if (event.type === "text") chunks.push(event.text);
    },
  });
  expect(JSON.parse(text)).toEqual({ model: "big", effort: "high", tools: [], prompt: "Summarise this." });
  expect(chunks).toHaveLength(2);
  expect(by).toBe("Fake · big · effort high");
});

test("summarise: the agent's defaults when none is asked for", async () => {
  const { text, by } = await summarise("x", { ...where, agent: fake });
  expect(JSON.parse(text)).toMatchObject({ model: "small", effort: "low" });
  expect(by).toBe("Fake · small · effort low");
});

test("summarise: a model the agent doesn't offer lists the ones it does; a refused turn fails", async () => {
  await expect(summarise("x", { ...where, agent: fake, model: "huge" })).rejects.toThrow(
    'no model "huge"; it offers: small, big',
  );
  await expect(summarise("please fail", { ...where, agent: fake })).rejects.toThrow("Fake stopped: refusal");
  await expect(summarise("x", { ...where, agent: "nobody" })).rejects.toThrow(/no agent "nobody"/);
});

test("writer: Codex, gpt-6.2-sol, high by default; another agent without a model gets its own", () => {
  expect(writer({}, {})).toEqual({ agent: "codex", model: "gpt-6.2-sol", effort: "high" });
  expect(writer({ effort: "medium" }, {})).toEqual({
    agent: "codex",
    model: "gpt-6.2-sol",
    effort: "medium",
  });
  expect(writer({ agent: "claude" }, {})).toEqual({ agent: "claude", model: "", effort: "" });
  expect(writer({ agent: "claude", model: "sonnet" }, {})).toEqual({
    agent: "claude",
    model: "sonnet",
    effort: "",
  });
  // the environment when no flag says otherwise; a flag over the environment
  expect(writer({}, { DIGEST_AGENT: "opencode" })).toEqual({ agent: "opencode", model: "", effort: "" });
  expect(writer({ model: "x" }, { DIGEST_MODEL: "y" }).model).toBe("x");
});

test("summarise: stopping closes the agent and says Stopped, not a failure", async () => {
  const stop = new AbortController();
  const running = summarise("please be slow", { ...where, agent: fake, signal: stop.signal });
  setTimeout(() => stop.abort(), 200);
  await expect(running).rejects.toBeInstanceOf(Stopped);
  await expect(summarise("x", { ...where, agent: fake, signal: AbortSignal.abort() })).rejects.toBeInstanceOf(
    Stopped,
  );
});

test("summarise: an agent that isn't installed says where to get it (acp-chat's message)", async () => {
  const absent: AgentSpec = { ...codex(), command: "/nowhere/codex-acp", args: [] };
  await expect(summarise("Summarise this.", { ...where, agent: absent })).rejects.toThrow(
    "Codex isn't installed: get it at",
  );
});

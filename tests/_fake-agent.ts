// A fake ACP agent for the summary's tests, run as its own process like a real one: it offers a model and an
// effort, and answers every prompt with what it was set up with (as JSON), in two chunks. A prompt ending in
// "fail" gets the turn refused; one ending in "slow" never answers.

import { RpcPeer } from "@sigmasd/acp-chat";

const current = { model: "small", effort: "low" };
let session: Record<string, unknown> = {};

const options = () => [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: current.model,
    options: [
      { value: "small", name: "Small" },
      { value: "big", name: "Big" },
    ],
  },
  {
    id: "effort",
    name: "Effort",
    category: "thought_level",
    type: "select",
    currentValue: current.effort,
    options: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
    ],
  },
];

const peer: RpcPeer = new RpcPeer(process.stdin, process.stdout, {
  request: async (method, params) => {
    const p = params as Record<string, any>;
    if (method === "initialize") return { protocolVersion: 1, agentInfo: { name: "fake", version: "1.0" } };
    if (method === "session/new") {
      session = p;
      return { sessionId: "s1", configOptions: options() };
    }
    if (method === "session/set_config_option") {
      (current as Record<string, string>)[p.configId] = p.value;
      return { configOptions: options() };
    }
    if (method === "session/prompt") {
      const text: string = p.prompt[0].text;
      if (text.endsWith("fail")) return { stopReason: "refusal" };
      if (text.endsWith("slow")) await new Promise(() => {}); // never answers: only stopping ends it
      const answer = JSON.stringify({ ...current, tools: session.mcpServers, prompt: text });
      for (const chunk of [answer.slice(0, 10), answer.slice(10)]) {
        peer.notify("session/update", {
          sessionId: "s1",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } },
        });
      }
      return { stopReason: "end_turn" };
    }
    throw new Error(`fake agent: no ${method}`);
  },
});

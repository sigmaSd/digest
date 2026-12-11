// The shared request loop: when to wait out a rate-limit window, and how far a backoff grows.

import { afterEach, expect, test, vi } from "vite-plus/test";
import { getJson, PacedRequests, type Answer } from "../src/http.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

function answering(status: number, body: unknown, reset: string): void {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "x-ratelimit-reset": reset } })),
  );
}

test("getJson: a busy 422 carrying x-ratelimit-reset is retried on the backoff, not after the reset", async () => {
  answering(422, { data: null, error: "Timeout. Maybe slow down a bit" }, "57");
  const answer = await getJson(new URL("https://example.test/api"), "test");
  expect(answer).toEqual({ data: null, error: "Timeout. Maybe slow down a bit", retryAfterMs: undefined });
});

test("getJson: a 429 waits until the window resets", async () => {
  answering(429, { error: "rate limited" }, "12");
  const answer = await getJson(new URL("https://example.test/api"), "test");
  expect(answer.retryAfterMs).toBe(12_000);
});

test("PacedRequests: the backoff doubles up to its cap, for as many tries as asked", async () => {
  vi.useFakeTimers();
  const waits: number[] = [];
  let calls = 0;
  const requests = new PacedRequests(
    { retryMs: 1000, retrying: (retry) => waits.push(retry.seconds) },
    {
      gapMs: 0,
      tries: 6,
      maxRetryMs: 5000,
      request: (): Promise<Answer> =>
        Promise.resolve(++calls < 6 ? { data: null, error: "busy" } : { data: "ok" }),
    },
  );
  const result = requests.get(new URL("https://example.test/api"));
  await vi.runAllTimersAsync();
  expect(await result).toBe("ok");
  expect(waits).toEqual([1, 2, 4, 5, 5]);
  vi.useRealTimers();
});

// The request loop both sources share: one request at a time, at least `gapMs` apart, and a failed one
// retried with backoff (or after the server's rate-limit reset), so a run survives a rate limit instead of
// losing the pages it already committed.

/** One request's outcome. `data` null means retry; throwing means retrying cannot help. */
export type Answer = { data: unknown; error?: string; retryAfterMs?: number };

export type JsonRequest = (url: URL) => Promise<Answer>;

/** A request turned away and about to be tried again: try `attempt` of `tries` failed, the next in `seconds`. */
export type Retry = { attempt: number; tries: number; seconds: number; reason: string };

export type ClientOptions = {
  /** Minimum gap between requests, ms. */
  gapMs?: number;
  /** Base backoff, ms; tests set 0. */
  retryMs?: number;
  /** Injected in tests; the default talks to the real service. */
  request?: JsonRequest;
  /** Progress lines (retries), for the CLI. */
  log?: (line: string) => void;
  /** Each retry, for a progress bar: a busy server otherwise looks like a stalled sync. */
  retrying?: (retry: Retry) => void;
};

/** Paces and retries requests to one service. */
export class PacedRequests {
  #gapMs: number;
  #retryMs: number;
  #maxRetryMs: number;
  #tries: number;
  #request: JsonRequest;
  #log: (line: string) => void;
  #retrying: (retry: Retry) => void;
  #lastRequest = 0;

  /**
   * `tries` per request (6 by default), the backoff doubling from `retryMs` up to `maxRetryMs` (no cap by
   * default): a server that turns requests away at random wants many quick tries, not a few long waits.
   */
  constructor(
    options: ClientOptions,
    defaults: { gapMs: number; request: JsonRequest; tries?: number; maxRetryMs?: number },
  ) {
    this.#gapMs = options.gapMs ?? defaults.gapMs;
    this.#retryMs = options.retryMs ?? 2000;
    this.#maxRetryMs = defaults.maxRetryMs ?? Infinity;
    this.#tries = defaults.tries ?? 6;
    this.#request = options.request ?? defaults.request;
    this.#log = options.log ?? (() => {});
    this.#retrying = options.retrying ?? (() => {});
  }

  async get<T>(url: URL): Promise<T> {
    let reason = "";
    const tries = this.#tries;
    for (let attempt = 0; attempt < tries; attempt++) {
      await this.#pace();
      const result = await this.#request(url);
      if (result.data !== null && result.data !== undefined) return result.data as T;
      reason = result.error ?? "empty response";
      const wait = result.retryAfterMs ?? Math.min(this.#retryMs * 2 ** attempt, this.#maxRetryMs);
      const seconds = Math.round(wait / 1000);
      this.#log(`retry ${attempt + 1}/${tries} in ${seconds}s: ${reason}`);
      this.#retrying({ attempt: attempt + 1, tries, seconds, reason });
      await sleep(wait);
    }
    throw new Error(`${url.host}${url.pathname}: ${reason} (gave up after ${tries} tries)`);
  }

  async #pace(): Promise<void> {
    const wait = this.#lastRequest + this.#gapMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.#lastRequest = Date.now();
  }
}

/**
 * One GET returning parsed JSON: 400/403/404 throw (a wrong URL won't fix itself), anything else that
 * isn't JSON comes back as a retryable error.
 */
export async function getJson(url: URL, userAgent: string): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { "user-agent": userAgent } });
  } catch (error) {
    return { data: null, error: `network: ${(error as Error).message}` };
  }

  const text = await response.text();
  // Only a 429 means "wait until the window resets": Arctic Shift sends x-ratelimit-reset on every answer
  // (the seconds left in its current minute), and waiting it out after a busy "Timeout" only spent a
  // minute per try.
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  const retryAfterMs = response.status === 429 && reset > 0 ? reset * 1000 : undefined;

  if (response.status === 400 || response.status === 403 || response.status === 404) {
    throw new Error(`${url.host}${url.pathname}: http ${response.status} ${text.slice(0, 200)}`);
  }

  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON (a proxy error page): the status says enough.
  }
  if (response.ok && body !== null) return { data: body };
  const error = (body as { error?: string; message?: string } | null)?.error;
  return { data: null, error: error ?? `http ${response.status}`, retryAfterMs };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

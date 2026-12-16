// node:http for a handler written with the web's Request / Response (as in medstation's src/http.ts): each
// request becomes a Request, each Response is written back as it streams (a chat answer comes line by line),
// and the browser going away cancels it.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";

export type Handler = (request: Request) => Promise<Response> | Response;

function toRequest(message: IncomingMessage, signal: AbortSignal): Request {
  const headers = new Headers();
  for (let index = 0; index < message.rawHeaders.length; index += 2) {
    headers.append(message.rawHeaders[index]!, message.rawHeaders[index + 1]!);
  }
  const body =
    message.method === "GET" || message.method === "HEAD"
      ? undefined
      : (Readable.toWeb(message) as ReadableStream<Uint8Array>);
  return new Request(`http://${message.headers.host ?? "127.0.0.1"}${message.url ?? "/"}`, {
    method: message.method,
    headers,
    body,
    signal,
    duplex: "half", // Node needs it to send a stream as a request body
  });
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((value, key) => {
    if (key !== "set-cookie") headers[key] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  if (!response.body) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  res.on("close", () => void reader.cancel().catch(() => {})); // the page went away mid-answer
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise((resolve) => res.once("drain", resolve));
    }
  } catch {
    // cancelled
  }
  res.end();
}

/** node:http's side of `handler`: for a server of its own (serve), or the tailnet's (src/app-server.ts). */
export function nodeHandler(handler: Handler): (message: IncomingMessage, res: ServerResponse) => void {
  return (message, res) =>
    void (async () => {
      const abort = new AbortController();
      res.on("close", () => abort.abort());
      let response: Response;
      try {
        response = await handler(toRequest(message, abort.signal));
      } catch (error) {
        console.error(error);
        response = Response.json({ error: (error as Error).message }, { status: 500 });
      }
      await send(res, response);
    })();
}

/** Listens on `hostname:port` and answers with `handler`. */
export function serve(handler: Handler, hostname: string, port: number): Promise<Server> {
  const server = createServer(nodeHandler(handler));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, hostname, () => resolve(server));
  });
}

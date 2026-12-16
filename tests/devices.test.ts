// "Open from your other devices" (src/devices.ts): the pages served to the user's own devices over the tailnet
// listener, with no token, and what stays the window's; the setting turned on and off from the window. A fake
// `tailscale` gives this computer the address 127.0.0.1 on the tailnet; another device is a request sent from
// 127.0.0.2 or 127.0.0.3. Everything is written to a throwaway folder, never data/.

import { request as httpRequest } from "node:http";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TailscaleRunner } from "@sigmasd/tailnet";
import { afterAll, expect, test } from "vite-plus/test";
import { startDigest } from "../src/app-server.ts";
import { DEVICES_SCRIPT, withPhoneLayout } from "../src/devices.ts";
import { site } from "../src/site.ts";

const root = join(
  fileURLToPath(new URL("..", import.meta.url)),
  `node_modules/.cache/digest-tests/devices-${process.env.VITEST_POOL_ID ?? "0"}`,
);
rmSync(root, { recursive: true, force: true });
const folder = join(root, "digests");
mkdirSync(join(folder, "2026-11-30"), { recursive: true });
writeFileSync(join(folder, "2026-11-30", "index.html"), "<body><p>page 2026-11-30</p></body>");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const token = "0123456789abcdef0123456789abcdef";
const timerSet: boolean[] = [];
const handle = site({
  folder,
  token,
  port: 8730,
  chat: (request) =>
    Promise.resolve(
      new URL(request.url).pathname.startsWith("/chat/") ? Response.json({ chat: true }) : null,
    ),
  timer: {
    status: () => Promise.resolve({ available: true, on: false } as never),
    set: (on) => {
      timerSet.push(on);
      return Promise.resolve({ available: true, on } as never);
    },
  },
  update: { current: () => ({ version: "9.9.9", ready: true }), take: () => {} },
  devices: {
    state: () => ({ on: true, url: "http://fedora-2.tail0.ts.net:8731/", qr: "<svg/>", error: null }),
    set: (on) => Promise.resolve({ on, url: null, qr: null, error: null }),
  },
});

const fromPhone = (path: string, init: RequestInit = {}) =>
  handle(
    new Request(`http://fedora-2.tail0.ts.net:8731${path}`, {
      ...init,
      headers: { host: "fedora-2.tail0.ts.net:8731", ...(init.headers as Record<string, string>) },
    }),
    { device: "redmi-14c" },
  );
const json = { "content-type": "application/json" };

test("from another device: the pages and the chat without a token, and not the window's own parts", async () => {
  const page = await fromPhone("/2026-11-30/index.html");
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("page 2026-11-30");
  expect(html).not.toContain("/update.js");
  expect(html).not.toContain("/devices.js");
  expect(await (await fromPhone("/chat/agents")).json()).toEqual({ chat: true });
  expect((await fromPhone("/api/days")).status).toBe(200);
  // the window's: the timer (even reading it), the setting, updates taken
  for (const [path, method] of [
    ["/api/timer", "GET"],
    ["/api/timer", "POST"],
    ["/api/devices", "GET"],
    ["/api/devices", "POST"],
    ["/api/update", "POST"],
    ["/devices.js", "GET"],
    ["/update.js", "GET"],
  ] as const) {
    const response = await fromPhone(path, {
      method,
      headers: json,
      body: method === "POST" ? '{"on":true}' : null,
    });
    expect([path, response.status]).toEqual([path, 403]);
  }
  expect(timerSet).toEqual([]);
  // a token is never taken there: dropped from the address, no cookie set
  const tokened = await fromPhone(`/2026-11-30/index.html?token=${token}`);
  expect(tokened.status).toBe(302);
  expect(tokened.headers.get("location")).toBe("/2026-11-30/index.html");
  expect(tokened.headers.get("set-cookie")).toBe(null);
});

test("the window: the devices button on its pages, and the setting turned on and off", async () => {
  const local = (path: string, init: RequestInit = {}) =>
    handle(
      new Request(`http://127.0.0.1:8730${path}`, {
        ...init,
        headers: {
          host: "127.0.0.1:8730",
          cookie: `digest-token=${token}`,
          ...(init.headers as Record<string, string>),
        },
      }),
    );
  expect(await (await local("/2026-11-30/index.html")).text()).toContain('<script src="/devices.js" defer>');
  expect(await (await local("/devices.js")).text()).toBe(DEVICES_SCRIPT);
  const state = (await (await local("/api/devices")).json()) as { url: string };
  expect(state.url).toBe("http://fedora-2.tail0.ts.net:8731/");
  const off = await local("/api/devices", { method: "POST", headers: json, body: '{"on":false}' });
  expect(await off.json()).toEqual({ on: false, url: null, qr: null, error: null });
  expect((await local("/api/devices", { method: "POST", headers: json, body: '{"on":"yes"}' })).status).toBe(
    400,
  );
  // still without the token cookie: refused as before
  const stranger = await handle(
    new Request("http://127.0.0.1:8730/api/devices", { headers: { host: "127.0.0.1:8730" } }),
  );
  expect(stranger.status).toBe(403);
});

/** A fake `tailscale`: this computer is 127.0.0.1 on the tailnet; 127.0.0.2 is the user's phone, 127.0.0.3 someone else's. */
const ME = 7953;
const owners: Record<string, number> = { "127.0.0.2": ME, "127.0.0.3": 42 };
const tailscale: TailscaleRunner = (args) => {
  if (args[0] === "status")
    return Promise.resolve(
      JSON.stringify({
        BackendState: "Running",
        Self: { DNSName: "fedora-2.tail0.ts.net.", TailscaleIPs: ["127.0.0.1"], UserID: ME },
        Peer: {},
      }),
    );
  const ip = args[2]!;
  if (!(ip in owners)) return Promise.reject(new Error("peer not found"));
  return Promise.resolve(
    JSON.stringify({
      Node: {
        Name: `${ip === "127.0.0.2" ? "redmi-14c" : "other"}.tail0.ts.net.`,
        Addresses: [`${ip}/32`],
        User: owners[ip],
      },
    }),
  );
};

/** A GET from `from` (another device's address) to the tailnet listener, by `host`. */
function ask(port: number, from: string, path: string, host = `fedora-2.tail0.ts.net:${port}`) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path, localAddress: from, headers: { host } },
      (res) => {
        let body = "";
        res.on("data", (c: Buffer) => (body += c.toString()));
        res.on("end", () => resolve({ status: res.statusCode!, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

// The phone's requests come from 127.0.0.2: macOS has only 127.0.0.1 unless an alias is added, so not there.
test.skipIf(process.platform === "darwin")(
  "the app server: the setting kept, the listener on the tailnet for the user's own devices only",
  async () => {
    const data = join(root, "data");
    mkdirSync(join(data, "digests", "2026-11-30"), { recursive: true });
    writeFileSync(join(data, "digests", "2026-11-30", "index.html"), "<body><p>served</p></body>");
    const port = 18000 + Number(process.env.VITEST_POOL_ID ?? 0) * 7 + 731;
    const server = await startDigest({ port: 0, token, data, tailnet: { port, run: tailscale } });
    try {
      expect(server.devices()).toMatchObject({ on: false, url: null });
      const set = await fetch(`${server.origin}/api/devices`, {
        method: "POST",
        headers: { ...json, cookie: `digest-token=${token}` },
        body: '{"on":true}',
      });
      const state = (await set.json()) as { on: boolean; url: string; qr: string };
      expect(state.on).toBe(true);
      expect(state.url).toBe(`http://fedora-2.tail0.ts.net:${port}/`);
      expect(state.qr).toContain("<svg");
      expect(JSON.parse(readFileSync(join(data, "settings.json"), "utf8"))).toEqual({ otherDevices: true });

      const phone = await ask(port, "127.0.0.2", "/2026-11-30/index.html");
      expect(phone).toEqual({ status: 200, body: withPhoneLayout("<body><p>served</p></body>") });
      expect((await ask(port, "127.0.0.3", "/2026-11-30/index.html")).status).toBe(403); // another user's
      expect((await ask(port, "127.0.0.2", "/", "evil.example:80")).status).toBe(403); // a wrong Host
      expect((await ask(port, "127.0.0.2", "/api/timer")).status).toBe(403);

      await fetch(`${server.origin}/api/devices`, {
        method: "POST",
        headers: { ...json, cookie: `digest-token=${token}` },
        body: '{"on":false}',
      });
      await expect(ask(port, "127.0.0.2", "/")).rejects.toThrow(/ECONNREFUSED/);
    } finally {
      server.close();
    }
    // on at the next start, as left
    writeFileSync(join(data, "settings.json"), '{"otherDevices": true}\n');
    const again = await startDigest({ port: 0, token, data, tailnet: { port, run: tailscale } });
    try {
      expect(again.devices()).toMatchObject({ on: true, url: `http://fedora-2.tail0.ts.net:${port}/` });
    } finally {
      again.close();
    }
  },
);

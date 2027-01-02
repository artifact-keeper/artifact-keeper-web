import { describe, it, expect } from "vitest";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const preload = new URL("./keep-alive.mjs", import.meta.url).href;
const nodeRequire = createRequire(import.meta.url);

// Runs a script in a fresh node with the preload, as the image does, and
// returns the JSON it prints
function run(script: string, env: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  if (!("KEEP_ALIVE_TIMEOUT" in env)) delete childEnv.KEEP_ALIVE_TIMEOUT;
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ["--import", preload, "-e", script], { env: childEnv, cwd: process.cwd(), timeout: 20_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${err.message}\n${stderr}`));
      else resolve(JSON.parse(stdout));
    });
  });
}

// What Next's start-server does (checked against the real file below): set
// keepAliveTimeout from KEEP_ALIVE_TIMEOUT, then listen
const timeouts = (explicit = 0) => `
const http = require("node:http");
const server = http.createServer((req, res) => res.end());
const ms = parseInt(process.env.KEEP_ALIVE_TIMEOUT, 10);
if (ms > 0) server.keepAliveTimeout = ms;
if (${explicit}) server.keepAliveTimeout = ${explicit};
server.listen(0, "127.0.0.1", () => {
  console.log(JSON.stringify({ keepAliveTimeout: server.keepAliveTimeout }));
  server.close();
});
`;

// Two requests on one kept connection, close() while the first is in flight
const closeDuringRequest = (handler: string) => `
const http = require("node:http");
${handler}
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const get = () => new Promise((resolve, reject) => {
    http.get({ port, host: "127.0.0.1", agent }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.headers.connection));
    }).on("error", reject);
  });
  const started = Date.now();
  let closeMs = 0;
  const first = get();
  const second = get();
  setTimeout(() => server.close(() => { closeMs = Date.now() - started; }), 10);
  Promise.all([first, second]).then(([a, b]) => {
    setTimeout(() => { console.log(JSON.stringify({ a, b, closeMs })); process.exit(0); }, 300);
  });
});
`;

describe("keep-alive preload", () => {
  it("keeps idle connections open longer than ingress-nginx's 60 s", async () => {
    const t = await run(timeouts());
    expect(t.keepAliveTimeout).toBe(75_000);
  });

  it("answers a second request on a connection left idle for 7 s", async () => {
    const result = await run(`
const http = require("node:http");
const net = require("node:net");
const server = http.createServer((req, res) => res.end("ok"));
server.listen(0, "127.0.0.1", () => {
  const socket = net.connect(server.address().port, "127.0.0.1");
  const statuses = [];
  let closed = false;
  socket.on("data", (d) => statuses.push(d.toString().split("\\r\\n")[0]));
  socket.on("close", () => { closed = true; });
  const send = () => socket.write("GET / HTTP/1.1\\r\\nHost: test\\r\\n\\r\\n");
  send();
  setTimeout(() => { if (!closed) send(); }, 7_000);
  setTimeout(() => {
    console.log(JSON.stringify({ answered: statuses.length, closed }));
    socket.destroy();
    server.close();
  }, 7_300);
});
`);
    expect(result).toEqual({ answered: 2, closed: false });
  }, 20_000);

  it.each(["400000", "5000"])("keeps KEEP_ALIVE_TIMEOUT=%s, which Next.js has applied", async (value) => {
    const t = await run(timeouts(), { KEEP_ALIVE_TIMEOUT: value });
    expect(t.keepAliveTimeout).toBe(Number(value));
  });

  it.each(["soon", "0", "-1", ""])("ignores KEEP_ALIVE_TIMEOUT=%j as Next.js does", async (value) => {
    const t = await run(timeouts(), { KEEP_ALIVE_TIMEOUT: value });
    expect(t.keepAliveTimeout).toBe(75_000);
  });

  it("keeps a keepAliveTimeout the server set itself", async () => {
    const t = await run(timeouts(20_000));
    expect(t.keepAliveTimeout).toBe(20_000);
  });

  it("drops back to the short timeout on close() so a stop does not wait 75 s", async () => {
    const result = await run(`
const http = require("node:http");
const server = http.createServer((req, res) => setTimeout(() => res.end("ok"), 300));
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  const agent = new http.Agent({ keepAlive: true });
  let closeMs = 0;
  const closed = new Promise((resolve) => setTimeout(() => {
    const closedAt = Date.now();
    server.close(() => { closeMs = Date.now() - closedAt; resolve(); });
  }, 100));
  http.get({ port, host: "127.0.0.1", agent }, (res) => {
    res.resume();
    res.on("end", async () => {
      const keepAliveAfterClose = server.keepAliveTimeout;
      await closed;
      console.log(JSON.stringify({ first: res.headers.connection, keepAliveAfterClose, closeMs }));
      process.exit(0);
    });
  });
});
`);
    expect(result.first).toBe("keep-alive");
    expect(result.keepAliveAfterClose).toBe(5_000);
    expect(result.closeMs).toBeLessThan(10_000);
  }, 20_000);

  it("answers a request on a kept connection after close() with Connection: close", async () => {
    const result = await run(closeDuringRequest(`
const server = http.createServer((req, res) => setTimeout(() => res.end("ok"), 50));
`));
    expect(result).toMatchObject({ a: "keep-alive", b: "close" });
    expect(result.closeMs).toBeLessThan(2_000);
  }, 20_000);

  it("keeps Connection: close on a request proxied by Next's rewrite proxy after close()", async () => {
    const result = await run(closeDuringRequest(`
const { ProxyServer } = require("next/dist/compiled/httpxy");
const upstream = http.createServer((req, res) => res.end("up")).listen(0, "127.0.0.1");
const proxy = new ProxyServer({ changeOrigin: true, ignorePath: true });
const server = http.createServer((req, res) => setTimeout(() => {
  proxy.web(req, res, { target: "http://127.0.0.1:" + upstream.address().port });
}, 50));
`));
    expect(result).toMatchObject({ a: "keep-alive", b: "close" });
    expect(result.closeMs).toBeLessThan(2_000);
  }, 20_000);
});

describe("Next.js start-server", () => {
  const startServer = readFileSync(nodeRequire.resolve("next/dist/server/lib/start-server.js"), "utf-8");

  it("sets KEEP_ALIVE_TIMEOUT on the server before it listens", () => {
    const set = startServer.indexOf("server.keepAliveTimeout = keepAliveTimeout");
    expect(set).toBeGreaterThan(0);
    expect(startServer.indexOf("server.listen(", set)).toBeGreaterThan(set);
    expect(startServer.lastIndexOf("server.listen(", set)).toBe(-1);
  });

  it("is started from server.js with KEEP_ALIVE_TIMEOUT", () => {
    const utils = readFileSync(nodeRequire.resolve("next/dist/build/utils.js"), "utf-8");
    expect(utils).toContain("parseInt(process.env.KEEP_ALIVE_TIMEOUT, 10)");
    expect(utils).toMatch(/startServer\(\{[^}]*keepAliveTimeout,/);
  });
});

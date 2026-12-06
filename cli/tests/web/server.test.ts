import { request } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import { localHost, sameOrigin, startWebServer, type WebServer } from "../../src/web/server.js";
import type { WebState } from "../../src/web/state.js";

let server: WebServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

function fake(): WebState & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    snapshot: async (options) => (calls.push(["snapshot", options ?? {}]), { version: "test", canEdit: false, workspaces: [], unreadable: [], running: [], history: [], notices: [] }),
    log: async (query) => `log for ${JSON.stringify(query)}`,
    run: async (runRequest) => (calls.push(["run", runRequest]), { ok: true }),
    stopPipeline: async (...args) => (calls.push(["stop", ...args]), { ok: true, message: "stopped" }),
    process: async (...args) => (calls.push(["process", ...args]), { ok: true }),
    stopRuns: async (...args) => (calls.push(["stopRuns", ...args]), { ok: true }),
    container: async (...args) => (calls.push(["container", ...args]), { ok: true }),
    cancel: async (...args) => (calls.push(["cancel", ...args]), { ok: true }),
    graph: async () => [{ label: "build", ok: true, after: [] }],
    check: async () => undefined,
    trust: async (...args) => (calls.push(["trust", ...args]), { ok: true }),
    editor: async () => undefined,
    stepForm: async () => ({ fields: [], errors: {} }),
    edit: async (...args) => (calls.push(["edit", ...args]), { ok: true }),
    dryRun: async (...args) => (calls.push(["dry-run", ...args]), { ok: true, dryRun: [] }),
    reveal: async (...args) => (calls.push(["reveal", ...args]), { ok: true }),
    choosePath: async (...args) => (calls.push(["choose", ...args]), { path: "/a" }),
    setupDraft: async (dir) => (calls.push(["setup", dir]), { ok: false, message: "no" }),
    settings: async () => ({ editors: [], terminals: [], folder: "", file: "", terminal: "", when: "failures", whenChoices: [], screen: true, webhooks: [] }),
    changeSettings: async (...args) => (calls.push(["settings", ...args]), { ok: true, message: "Settings saved" }),
  };
}

function call(path: string, options: { method?: string; token?: string; host?: string; origin?: string; body?: unknown } = {}): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      {
        host: "127.0.0.1",
        port: server?.port,
        path,
        method: options.method ?? "GET",
        headers: {
          host: options.host ?? `127.0.0.1:${server?.port}`,
          ...(options.token ? { "x-wisp-token": options.token } : {}),
          ...(options.origin ? { origin: options.origin } : {}),
          ...(options.body ? { "content-type": "application/json" } : {}),
        },
      },
      (response) => {
        let text = "";
        response.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body: text, headers: response.headers }));
      },
    );
    outgoing.on("error", reject);
    if (options.body) outgoing.write(JSON.stringify(options.body));
    outgoing.end();
  });
}

describe("the web server", () => {
  it("listens on this machine only, and prints an address with its token", async () => {
    server = await startWebServer({ page: "<p>page</p>", state: fake(), port: 0 });
    expect(server.url).toBe(`http://127.0.0.1:${server.port}/?token=${server.token}`);
    expect(server.token.length).toBeGreaterThanOrEqual(20);
  });

  it("serves the page, and forbids framing and outside scripts", async () => {
    server = await startWebServer({ page: "<p>page</p>", state: fake(), port: 0 });
    const page = await call("/");
    expect(page.status).toBe(200);
    expect(page.body).toBe("<p>page</p>");
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(page.headers["content-security-policy"]).toContain("connect-src 'self'");
  });

  it("answers nothing without the token", async () => {
    server = await startWebServer({ page: "", state: fake(), port: 0 });
    expect((await call("/api/state")).status).toBe(401);
    expect((await call("/api/state", { token: "not-it" })).status).toBe(401);
    expect(JSON.parse((await call("/api/state", { token: server.token })).body)).toMatchObject({ version: "test" });
  });

  it("shows what stopped too only when the page asks", async () => {
    const state = fake();
    server = await startWebServer({ page: "", state, port: 0 });
    await call("/api/state", { token: server.token });
    await call("/api/state?all=1", { token: server.token });
    expect(state.calls).toEqual([
      ["snapshot", {}],
      ["snapshot", { all: true }],
    ]);
  });

  it("refuses another host name, so a web page can't reach it through DNS", async () => {
    server = await startWebServer({ page: "", state: fake(), port: 0 });
    expect((await call("/api/state", { token: server.token, host: `evil.example:${server.port}` })).status).toBe(421);
    expect((await call("/", { host: "evil.example" })).status).toBe(421);
    expect((await call("/api/state", { token: server.token, host: `localhost:${server.port}` })).status).toBe(200);
  });

  it("takes actions only from its own page", async () => {
    const state = fake();
    server = await startWebServer({ page: "", state, port: 0 });
    const action = { kind: "process", id: "abc", action: "stop" };
    expect((await call("/api/action", { method: "POST", token: server.token, origin: "http://evil.example", body: action })).status).toBe(403);
    expect(state.calls).toEqual([]);
    const done = await call("/api/action", { method: "POST", token: server.token, origin: `http://127.0.0.1:${server.port}`, body: action });
    expect(done.status).toBe(200);
    expect(state.calls).toEqual([["process", "abc", "stop"]]);
  });

  it("refuses an action it doesn't know, and actions by GET", async () => {
    server = await startWebServer({ page: "", state: fake(), port: 0 });
    expect(JSON.parse((await call("/api/action", { method: "POST", token: server.token, body: { kind: "rm -rf" } })).body)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(JSON.parse((await call("/api/action", { method: "POST", token: server.token, body: { kind: "process", id: "x", action: "kill" } })).body)).toMatchObject({ code: "INVALID_INPUT" });
    expect((await call("/api/action", { token: server.token })).status).toBe(405);
  });

  it("passes a trust on only with the version it was shown", async () => {
    const state = fake();
    server = await startWebServer({ page: "", state, port: 0 });
    expect(JSON.parse((await call("/api/action", { method: "POST", token: server.token, body: { kind: "trust", file: "/a/.wisp.json" } })).body)).toMatchObject({ code: "INVALID_INPUT" });
    await call("/api/action", { method: "POST", token: server.token, body: { kind: "trust", file: "/a/.wisp.json", hash: "abc" } });
    expect(state.calls).toEqual([["trust", "/a/.wisp.json", "abc"]]);
  });

  it("routes edits and dry runs, and answers the step form", async () => {
    const state = fake();
    server = await startWebServer({ page: "", state, port: 0 });
    await call("/api/action", { method: "POST", token: server.token, body: { kind: "edit", edit: { op: "pipeline-add", file: "/a", label: "B" } } });
    await call("/api/action", { method: "POST", token: server.token, body: { kind: "dry-run", file: "/a", pipeline: "B" } });
    await call("/api/action", { method: "POST", token: server.token, body: { kind: "reveal", path: "/a" } });
    await call("/api/action", { method: "POST", token: server.token, body: { kind: "reveal", path: 7 } });
    expect(state.calls).toEqual([
      ["edit", { op: "pipeline-add", file: "/a", label: "B" }],
      ["dry-run", "/a", "B"],
      ["reveal", "/a"],
    ]);
    expect(JSON.parse((await call("/api/action", { method: "POST", token: server.token, body: { kind: "edit" } })).body)).toMatchObject({ code: "INVALID_INPUT" });
    expect(JSON.parse((await call("/api/step-form", { method: "POST", token: server.token, body: { kind: "run", values: {} } })).body)).toEqual({ fields: [], errors: {} });
    expect(JSON.parse((await call("/api/pipeline?file=/a&pipeline=B", { token: server.token })).body)).toEqual({ pipeline: null });
    expect((await call("/api/step-form", { method: "POST", body: { kind: "run" } })).status).toBe(401);
  });

  it("asks for a folder and drafts a project's file, as wisp init would", async () => {
    const state = fake();
    server = await startWebServer({ page: "", state, port: 0 });
    expect(JSON.parse((await call("/api/choose", { method: "POST", token: server.token, body: { kind: "folder" } })).body)).toEqual({ path: "/a" });
    await call("/api/choose", { method: "POST", token: server.token, body: { kind: "file", project: "/p/.wisp.json" } });
    expect(JSON.parse((await call("/api/setup?dir=/a", { token: server.token })).body)).toEqual({ ok: false, message: "no" });
    expect(state.calls).toEqual([["choose", "folder", undefined], ["choose", "file", "/p/.wisp.json"], ["setup", "/a"]]);
    expect((await call("/api/choose", { method: "POST", body: { kind: "folder" } })).status).toBe(401);
    expect((await call("/api/choose", { method: "POST", token: server.token, origin: "https://evil.example", body: { kind: "folder" } })).status).toBe(403);
  });

  it("hands over settings and routes a change to them", async () => {
    const state = fake();
    server = await startWebServer({ page: "", state, port: 0 });
    expect(JSON.parse((await call("/api/settings", { token: server.token })).body)).toMatchObject({ when: "failures" });
    expect(JSON.parse((await call("/api/action", { method: "POST", token: server.token, body: { kind: "settings", change: { folder: "Code" } } })).body)).toMatchObject({ ok: true });
    expect(state.calls).toEqual([["settings", { folder: "Code" }]]);
  });

  it("hands over logs and run diagrams", async () => {
    server = await startWebServer({ page: "", state: fake(), port: 0 });
    expect(JSON.parse((await call("/api/log?run=abc", { token: server.token })).body)).toEqual({ text: 'log for {"run":"abc"}' });
    expect(JSON.parse((await call("/api/graph?history=h1", { token: server.token })).body)).toEqual({ nodes: [{ label: "build", ok: true, after: [] }] });
  });

  it("takes the next port when its own is taken", async () => {
    const first = await startWebServer({ page: "", state: fake(), port: 0 });
    try {
      server = await startWebServer({ page: "", state: fake(), port: first.port, tries: 3 });
      expect(server.port).toBe(first.port + 1);
    } finally {
      await first.close();
    }
  });

  it("knows its own host names, on any port, so a tunnel to another port still opens it", () => {
    expect(localHost("127.0.0.1:4777")).toBe(true);
    expect(localHost("LOCALHOST:4777")).toBe(true);
    expect(localHost("[::1]:4777")).toBe(true);
    expect(localHost("localhost:9000")).toBe(true);
    expect(localHost("localhost")).toBe(true);
    expect(localHost("localhost.evil.example:4777")).toBe(false);
    expect(localHost("127.0.0.1.evil.example")).toBe(false);
    expect(localHost(undefined)).toBe(false);
    expect(sameOrigin("http://localhost:9000")).toBe(true);
    expect(sameOrigin("https://localhost:9000")).toBe(false);
    expect(sameOrigin("http://localhost:9000.evil.example")).toBe(false);
    vi.restoreAllMocks();
  });
});

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import type { Action, ActionAnswer } from "./protocol.js";
import { webState, type WebState } from "./state.js";

export const DEFAULT_PORT = 4777;
const BODY_LIMIT = 64 * 1024;

export interface WebServer {
  url: string;
  port: number;
  token: string;
  close(): Promise<void>;
}

export async function startWebServer(options: { port?: number; page: string; state?: WebState; token?: string; tries?: number }): Promise<WebServer> {
  const token = options.token ?? randomBytes(18).toString("base64url");
  const state = options.state ?? webState();
  const first = options.port ?? DEFAULT_PORT;
  const tries = options.port === 0 ? 1 : (options.tries ?? 20);
  let port = first;
  const server = createServer((request, response) => {
    void handle(request, response, { state, token, page: options.page, port: () => port }).catch((error: unknown) => {
      if (!response.headersSent) send(response, 500, { ok: false, code: "ERROR", message: error instanceof Error ? error.message : String(error) });
      else response.end();
    });
  });
  for (let attempt = 0; ; attempt += 1) {
    try {
      port = await listen(server, first === 0 ? 0 : first + attempt);
      break;
    } catch (error) {
      if ((error as { code?: string }).code !== "EADDRINUSE" || attempt + 1 >= tries) throw error;
    }
  }
  return {
    url: `http://127.0.0.1:${port}/?token=${token}`,
    port,
    token,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error) => {
      server.off("listening", ready);
      reject(error);
    };
    const ready = () => {
      server.off("error", failed);
      resolve((server.address() as AddressInfo).port);
    };
    server.once("error", failed);
    server.once("listening", ready);
    server.listen(port, "127.0.0.1");
  });
}

interface Context {
  state: WebState;
  token: string;
  page: string;
  port: () => number;
}

async function handle(request: IncomingMessage, response: ServerResponse, context: Context): Promise<void> {
  if (!localHost(request.headers.host)) return send(response, 421, { ok: false, code: "WRONG_HOST", message: "Open Wisp at 127.0.0.1 or localhost" });
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${context.port()}`);

  if (url.pathname === "/" && request.method === "GET") {
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    response.end(context.page);
    return;
  }

  if (!url.pathname.startsWith("/api/")) return send(response, 404, { ok: false, code: "NOT_FOUND", message: "Nothing here" });
  if (!authorized(request.headers["x-wisp-token"], context.token)) return send(response, 401, { ok: false, code: "UNAUTHORIZED", message: "Open the address `wisp ui` printed, with its token" });

  if (url.pathname === "/api/state" && request.method === "GET") return send(response, 200, await context.state.snapshot(url.searchParams.get("all") === "1" ? { all: true } : {}));
  if (url.pathname === "/api/log" && request.method === "GET") {
    const query = Object.fromEntries(["run", "container", "history", "step"].flatMap((name) => (url.searchParams.has(name) ? [[name, url.searchParams.get(name) as string]] : [])));
    return send(response, 200, { text: await context.state.log(query) });
  }
  if (url.pathname === "/api/pipeline" && request.method === "GET") return send(response, 200, { pipeline: (await context.state.editor(url.searchParams.get("file") ?? "", url.searchParams.get("pipeline") ?? "").catch(() => undefined)) ?? null });
  if (url.pathname === "/api/step-form" && request.method === "POST") {
    const asked = (await body(request)) as { kind?: unknown; values?: unknown };
    const values = typeof asked?.values === "object" && asked.values ? (Object.fromEntries(Object.entries(asked.values).filter(([, value]) => typeof value === "string")) as Record<string, string>) : {};
    try {
      return send(response, 200, await context.state.stepForm(String(asked?.kind ?? ""), values));
    } catch (error) {
      return send(response, 400, { ok: false, code: "INVALID_INPUT", message: error instanceof Error ? error.message : String(error) });
    }
  }
  if (url.pathname === "/api/settings" && request.method === "GET") return send(response, 200, await context.state.settings());
  if (url.pathname === "/api/setup" && request.method === "GET") return send(response, 200, await context.state.setupDraft(url.searchParams.get("dir") ?? ""));
  if (url.pathname === "/api/check" && request.method === "GET") return send(response, 200, { check: (await context.state.check(url.searchParams.get("file") ?? "")) ?? null });
  if (url.pathname === "/api/graph" && request.method === "GET") return send(response, 200, { nodes: await context.state.graph(url.searchParams.get("history") ?? "") });
  if (url.pathname === "/api/choose" && request.method === "POST") {
    if (!sameOrigin(request.headers.origin)) return send(response, 403, { ok: false, code: "WRONG_ORIGIN", message: "Actions come from Wisp's own page" });
    const asked = (await body(request)) as { kind?: unknown; project?: unknown };
    return send(response, 200, await context.state.choosePath(asked?.kind === "file" ? "file" : "folder", typeof asked?.project === "string" ? asked.project : undefined));
  }
  if (url.pathname === "/api/action" && request.method === "POST") {
    if (!sameOrigin(request.headers.origin)) return send(response, 403, { ok: false, code: "WRONG_ORIGIN", message: "Actions come from Wisp's own page" });
    const action = (await body(request)) as Action;
    return send(response, 200, await act(context.state, action));
  }
  send(response, 405, { ok: false, code: "NOT_ALLOWED", message: `${request.method} ${url.pathname} isn't something Wisp answers` });
}

async function act(state: WebState, action: Action): Promise<ActionAnswer> {
  switch (action?.kind) {
    case "run": {
      const run = await state.run(action.request);
      return run.ok ? { ok: true, run } : { ok: false, run, ...("message" in run ? { message: run.message, code: run.code } : { code: run.code }) };
    }
    case "stop-pipeline":
      return state.stopPipeline(action.file, action.pipeline, Boolean(action.deps));
    case "process":
      return action.action === "stop" || action.action === "restart" ? state.process(action.id, action.action) : invalid();
    case "stop-runs":
      return Array.isArray(action.ids) && action.ids.every((id) => typeof id === "string") ? state.stopRuns(action.ids) : invalid();
    case "container":
      return ["stop", "start", "restart"].includes(action.action) ? state.container(action.name, action.action) : invalid();
    case "cancel":
      return state.cancel(action.history);
    case "edit":
      return typeof action.edit === "object" && action.edit ? state.edit(action.edit) : invalid();
    case "dry-run":
      return typeof action.file === "string" && typeof action.pipeline === "string" ? state.dryRun(action.file, action.pipeline) : invalid();
    case "settings":
      return typeof action.change === "object" && action.change ? state.changeSettings(action.change) : invalid();
    case "reveal":
      return typeof action.path === "string" ? state.reveal(action.path) : invalid();
    case "trust":
      return typeof action.file === "string" && typeof action.hash === "string" ? state.trust(action.file, action.hash) : invalid();
    default:
      return invalid();
  }
}

function invalid(): ActionAnswer {
  return { ok: false, code: "INVALID_INPUT", message: "Wisp doesn't know that action" };
}

const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;

export function localHost(host: string | undefined): boolean {
  return Boolean(host && LOOPBACK.test(host.toLowerCase()));
}

export function sameOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const lower = origin.toLowerCase();
  return lower.startsWith("http://") && LOOPBACK.test(lower.slice("http://".length));
}

function authorized(given: string | string[] | undefined, token: string): boolean {
  if (typeof given !== "string") return false;
  const left = Buffer.from(given);
  const right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}

function body(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new Error("That request is too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "null"));
      } catch {
        reject(new Error("That request isn't JSON"));
      }
    });
    request.on("error", reject);
  });
}

function send(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

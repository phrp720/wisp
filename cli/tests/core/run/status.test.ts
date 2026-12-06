import { describe, expect, it } from "vitest";

import type { HistoryEntry } from "../../../src/core/history.js";
import { interpret } from "../../../src/core/project/index.js";
import { alreadyRunning } from "../../../src/core/run/index.js";
import type { Container } from "../../../src/core/system/docker.js";
import type { RunStatus } from "../../../src/core/system/processes.js";

const file = "/work/acme/.wisp.json";
const workspace = interpret(
  {
    main: {
      pipelines: [
        { label: "Database", steps: [{ run: "postgres", label: "db" }, { compose: "compose.yaml", services: ["redis"] }] },
        { label: "Up", steps: [{ pipeline: "Database" }, { run: "vite", label: "web" }, { run: "pnpm build", label: "build", finishes: true }] },
        { label: "Check", steps: [{ run: "pnpm test", label: "test", finishes: true }] },
      ],
    },
  },
  { file, personal: false, trust: "trusted", os: "darwin" },
).workspace;

const run = (label: string, alive = true) => ({ id: `${label}-id`, kind: "background", label, command: label, workspace: file, workspaceName: "Acme", asset: `command:${label}`, pid: 1, startedAt: "2026-11-30T10:00:00Z", log: "/tmp/x.log", alive }) as RunStatus;
const redis = { file: "/work/acme/compose.yaml", project: "acme", service: "redis", name: "acme-redis-1", image: "redis", state: "running", health: "", status: "Up", ports: [], exitCode: 0 } as Container;
const entry = (pipeline: string, running: boolean): HistoryEntry => ({ id: pipeline, workspace: file, workspaceName: "Acme", pipeline, number: 4, startedAt: "2026-11-30T10:00:00Z", finishedAt: "2026-11-30T10:00:00Z", ok: true, steps: [], ...(running ? { running: true } : {}) });

describe("alreadyRunning", () => {
  it("is fully up when everything that keeps running is, the pipelines it needs included", async () => {
    const state = await alreadyRunning(workspace, "Up", { runs: [run("db"), run("web")], containers: [redis], history: [] });
    expect(state).toMatchObject({ pipeline: "Up", fullyUp: true, up: ["db", "redis", "web"] });
    expect(state.inProgress).toBeUndefined();
  });

  it("is not fully up while any of it is down, so running it brings that back", async () => {
    expect(await alreadyRunning(workspace, "Up", { runs: [run("db"), run("web", false)], containers: [redis], history: [] })).toMatchObject({ fullyUp: false, up: ["db", "redis"] });
    expect(await alreadyRunning(workspace, "Up", { runs: [run("db"), run("web")], containers: [], history: [] })).toMatchObject({ fullyUp: false });
  });

  it("is never up for a pipeline of commands that finish", async () => {
    expect(await alreadyRunning(workspace, "Check", { runs: [], containers: [], history: [] })).toMatchObject({ fullyUp: false, up: [] });
  });

  it("finds a run of it still in progress, by any name its run had", async () => {
    const going = entry("Up", true);
    expect((await alreadyRunning(workspace, "up", { runs: [], containers: [], history: [entry("Check", true), going] })).inProgress).toBe(going);
    expect((await alreadyRunning(workspace, "Up", { runs: [], containers: [], history: [entry("Up (retry)", true)] })).inProgress?.pipeline).toBe("Up (retry)");
    expect((await alreadyRunning(workspace, "Up", { runs: [], containers: [], history: [entry("Up", false)] })).inProgress).toBeUndefined();
  });
});

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { commandLine, defaultName, exec } from "../../../src/cli/commands/exec.js";
import { stop } from "../../../src/cli/commands/processes.js";
import { listHistory } from "../../../src/core/history.js";
import { listRuns, stopRun } from "../../../src/core/system/processes.js";

let dir: string;
let printed: string[];

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "wisp-exec-")));
  process.env["WISP_HOME"] = join(dir, "home");
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  printed = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  process.exitCode = undefined;
});

afterEach(async () => {
  for (const run of (await listRuns()).filter((candidate) => candidate.alive)) stopRun(run);
  vi.restoreAllMocks();
  process.exitCode = undefined;
  delete process.env["WISP_HOME"];
  delete process.env["WISP_AGENT"];
  delete process.env["WISP_AGENT_SESSION"];
  await rm(dir, { recursive: true, force: true });
});

const json = () => JSON.parse(printed.join("\n")) as Record<string, unknown>;

describe("the command it runs", () => {
  it("quotes each word, so what you typed is what runs", () => {
    expect(commandLine(["grep", "a b", "it's.txt"], "darwin")).toBe(`grep 'a b' 'it'\\''s.txt'`);
    expect(commandLine(["pnpm", "test", "--", "auth.spec.ts"], "darwin")).toBe("pnpm test -- auth.spec.ts");
    expect(commandLine(["findstr", "a b"], "win32")).toBe('findstr "a b"');
  });

  it("runs one argument as written, for the shell to read", () => {
    expect(commandLine(["pnpm lint && pnpm test"], "darwin")).toBe("pnpm lint && pnpm test");
  });

  it("is named by its first words, the script inside sh -c included", () => {
    expect(defaultName(["pnpm", "test", "auth.spec.ts"])).toBe("pnpm test");
    expect(defaultName(["vitest", "run"])).toBe("vitest");
    expect(defaultName(["pnpm lint && pnpm test"])).toBe("pnpm lint");
    expect(defaultName(["sh", "-c", "echo hi; exit 3"])).toBe("echo");
  });
});

describe("wisp exec", () => {
  it("runs it here, keeps it in History, and says nothing more when it works", async () => {
    process.env["WISP_AGENT"] = "Codex";
    await exec.run(["echo", "hello"], {});
    expect(process.exitCode).toBeUndefined();
    expect(printed).toEqual([]);
    expect((await listHistory())[0]).toMatchObject({ pipeline: "echo", trigger: "exec", agent: "Codex", ok: true, workspaceName: dir.split("/").at(-1) });
  });

  it("exits with the command's own code, and says where to read it", async () => {
    await exec.run(["sh", "-c", "echo boom; exit 3"], {});
    expect(process.exitCode).toBe(3);
    expect(printed.join("\n")).toMatch(/✗ echo exited with code 3 · `wisp history \w+`/);
  });

  it("gives the result and the output as JSON", async () => {
    await exec.run(["sh", "-c", "echo one; echo two; exit 2"], { json: true, name: "two lines" });
    expect(json()).toMatchObject({ ok: false, label: "two lines", exitCode: 2, output: "one\ntwo", error: "exited with code 2" });
    expect(process.exitCode).toBe(2);
  });

  it("starts a server in the background once, however often it is asked", async () => {
    await exec.run(["sh", "-c", "while true; do echo tick; sleep 1; done"], { detach: true, name: "ticker", json: true });
    const first = json();
    expect(first).toMatchObject({ ok: true, label: "ticker" });
    expect(typeof first["run"]).toBe("string");
    printed.length = 0;
    await exec.run(["sh", "-c", "while true; do echo tick; sleep 1; done"], { detach: true, name: "ticker", json: true });
    expect(json()).toMatchObject({ ok: true, run: first["run"], alreadyRunning: true });
    const running = (await listRuns()).filter((run) => run.alive && run.label === "ticker");
    expect(running).toHaveLength(1);
    expect(running[0]?.pipeline).toBeUndefined();
  });

  it("keeps the agent session on what it starts, and stops only that session's commands when asked", async () => {
    const loop = ["sh", "-c", "while true; do sleep 1; done"];
    process.env["WISP_AGENT"] = "Codex";
    process.env["WISP_AGENT_SESSION"] = "first";
    await exec.run(loop, { detach: true, name: "one", json: true });
    await exec.run(loop, { detach: true, name: "two", json: true });
    process.env["WISP_AGENT_SESSION"] = "second";
    await exec.run(loop, { detach: true, name: "three", json: true });
    const sessions = (await listRuns()).filter((run) => run.alive).map((run) => [run.label, run.agent, run.session]);
    expect(sessions).toEqual(expect.arrayContaining([["one", "Codex", "first"], ["two", "Codex", "first"], ["three", "Codex", "second"]]));
    const history = await listHistory();
    expect(history.find((entry) => entry.pipeline === "one")).toMatchObject({ agent: "Codex", session: "first" });

    process.env["WISP_AGENT_SESSION"] = "first";
    printed.length = 0;
    await stop.run([], { session: true, json: true });
    expect((json()["stopped"] as { label: string }[]).map((run) => run.label).sort()).toEqual(["one", "two"]);
    expect((await listRuns()).filter((run) => run.alive).map((run) => run.label)).toEqual(["three"]);
    printed.length = 0;
    await stop.run([], { session: "second", json: true });
    expect((json()["stopped"] as { label: string }[]).map((run) => run.label)).toEqual(["three"]);
  });

  it("asks for a command when given none", async () => {
    await expect(exec.run([], {})).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});

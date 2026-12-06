import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { use } from "../../../src/cli/commands/use.js";
import { Prompter } from "../../../src/cli/lib/prompt.js";
import { listHistory, recordHistory } from "../../../src/core/history.js";

let dir: string;
let file: string;
let printed: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "wisp-use-"));
  process.env["WISP_HOME"] = join(dir, "home");
  file = join(dir, ".wisp.json");
  await writeFile(file, JSON.stringify({ name: "Shop", pipelines: [{ label: "Check", steps: [{ run: "pnpm test", label: "test", finishes: true }, { run: "pnpm build", label: "build", finishes: true }] }] }));
  printed = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
  process.exitCode = undefined;
});

afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  delete process.env["WISP_HOME"];
  await rm(dir, { recursive: true, force: true });
});

describe("a dry run of a pipeline whose every step waits for trust", () => {
  it("shows what would run once allowed, and does not fail", async () => {
    await use.run([file, "Check"], { dryRun: true });
    const text = printed.join("\n");
    expect(text).toContain("every step waits for `wisp trust`. Once allowed, it would run:");
    expect(text).toContain("pnpm test");
    expect(text).toContain("pnpm build");
    expect(process.exitCode).toBeUndefined();
  });

  it("lists those steps under waitingForTrust in JSON", async () => {
    await use.run([file, "Check"], { dryRun: true, json: true });
    const result = JSON.parse(printed.join("\n")) as { ok: boolean; steps: unknown[]; waitingForTrust: { label: string; value: string }[] };
    expect(result.ok).toBe(true);
    expect(result.steps).toEqual([]);
    expect(result.waitingForTrust.map((step) => `${step.label}: ${step.value}`)).toEqual(["test: pnpm test", "build: pnpm build"]);
  });

  it("lists nothing as running", async () => {
    await use.run([file, "Check"], { dryRun: true, json: true });
    expect((JSON.parse(printed.join("\n")) as { running: unknown[] }).running).toEqual([]);
  });

  it("still refuses to really run it", async () => {
    await expect(use.run([file, "Check"], { json: true })).rejects.toMatchObject({ code: "NOT_TRUSTED" });
  });
});

describe("the line a run ends with", () => {
  it("says it finished when it waited for its commands and left nothing running", async () => {
    const mine = join(dir, "home", "workspaces", "Checks.json");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(mine, JSON.stringify({ name: "Checks", pipelines: [{ label: "Lint", steps: [{ run: "true", label: "lint", finishes: true }] }] }));
    await use.run([mine, "Lint"], {});
    const text = printed.join("\n");
    expect(text).toContain("✓ lint");
    expect(text).toMatch(/✓ .*Lint.* finished/);
    expect(process.exitCode).toBeUndefined();
  });
});

describe("a run that fails", () => {
  let mine: string;

  beforeEach(async () => {
    mine = join(dir, "home", "workspaces", "Checks.json");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(mine, JSON.stringify({ name: "Checks", pipelines: [{ label: "Lint", steps: [{ run: "exit 3", label: "lint", finishes: true }] }] }));
  });

  it("exits 1", async () => {
    await use.run([mine, "Lint"], {});
    expect(process.exitCode).toBe(1);
  });

  it("exits 1 under --json too, beside ok: false", async () => {
    await use.run([mine, "Lint"], { json: true });
    const result = JSON.parse(printed.join("\n")) as { ok: boolean };
    expect(result.ok).toBe(false);
    expect(process.exitCode).toBe(1);
  });

  it("puts the failed step's last lines in the JSON, and none on a step that passed", async () => {
    await writeFile(mine, JSON.stringify({ name: "Checks", pipelines: [{ label: "Lint", steps: [{ run: "echo fine", label: "first", finishes: true }, { run: "echo 'src/a.ts: 1 problem'; exit 3", label: "lint", after: "first", finishes: true }] }] }));
    await use.run([mine, "Lint"], { json: true });
    const result = JSON.parse(printed.join("\n")) as { steps: { name: string; ok: boolean; output?: string }[] };
    const [first, lint] = result.steps;
    expect(first?.output).toBeUndefined();
    expect(lint?.ok).toBe(false);
    expect(lint?.output).toContain("src/a.ts: 1 problem");
  });
});

describe("a pipeline that asks before it runs", () => {
  let mine: string;

  beforeEach(async () => {
    mine = join(dir, "home", "workspaces", "Ops.json");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(
      mine,
      JSON.stringify({
        name: "Ops",
        pipelines: [
          { label: "Backup", confirm: "Overwrite last night's backup?", steps: [{ run: "true", label: "dump", finishes: true }] },
          { label: "Nightly", steps: [{ pipeline: "Backup" }] },
        ],
      }),
    );
  });

  it("refuses to run without a terminal, saying what it would ask, and runs nothing", async () => {
    await expect(use.run([mine, "Backup"], { json: true })).rejects.toMatchObject({ code: "CONFIRM_NEEDED", message: expect.stringContaining("Overwrite last night's backup?") });
    await expect(use.run([mine, "Nightly"], {})).rejects.toMatchObject({ code: "CONFIRM_NEEDED" });
    expect(printed.join("\n")).not.toContain("✓ dump");
  });

  it("runs with --yes", async () => {
    await use.run([mine, "Nightly"], { yes: true });
    expect(printed.join("\n")).toContain("✓ dump");
    expect(process.exitCode).toBeUndefined();
  });

  it("does not ask for a dry run", async () => {
    await use.run([mine, "Backup"], { dryRun: true });
    expect(printed.join("\n")).toContain("true");
  });
});

describe("a pipeline with inputs", () => {
  let mine: string;
  let out: string;

  beforeEach(async () => {
    mine = join(dir, "home", "workspaces", "Ops.json");
    out = join(dir, "deployed");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(
      mine,
      JSON.stringify({
        name: "Ops",
        pipelines: [
          {
            label: "Deploy",
            inputs: { env: { ask: "Where to?", choices: ["staging", "production"] }, tag: { default: "latest" } },
            steps: [
              { run: `echo {{env}} {{tag}} >> '${out}'`, label: "deploy {{env}}", finishes: true },
              { run: `test -f '${out}.ok'`, label: "smoke test", finishes: true },
            ],
          },
        ],
      }),
    );
  });

  it("takes values from --input and defaults from the file, and keeps them with the run", async () => {
    await use.run([mine, "Deploy"], { input: ["env=production"], json: true });
    const result = JSON.parse(printed.join("\n")) as { inputs: Record<string, string>; steps: { label: string }[] };
    expect(result.inputs).toEqual({ env: "production", tag: "latest" });
    expect(result.steps[0]?.label).toBe("deploy production");
    expect(await readFile(out, "utf8")).toBe("production latest\n");
  });

  it("without a terminal, refuses to guess a value that has no default, and names the flag", async () => {
    await expect(use.run([mine, "Deploy"], {})).rejects.toMatchObject({ code: "INPUT_NEEDED", message: expect.stringContaining("--input env=…") });
    await expect(use.run([mine, "Deploy"], { input: ["env=prod"] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("dry-runs without asking, leaving what it doesn't know as written", async () => {
    await use.run([mine, "Deploy"], { dryRun: true });
    expect(printed.join("\n")).toContain("deploy {{env}}");
  });

  it("retries with the values the run had", async () => {
    await use.run([mine, "Deploy"], { input: ["env=staging", "tag=v2"] });
    expect(process.exitCode).toBe(1);
    await writeFile(`${out}.ok`, "");
    await expect(use.run([mine, "Deploy"], { retry: true, input: ["env=production"] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    process.exitCode = undefined;
    await use.run([mine, "Deploy"], { retry: true });
    expect(process.exitCode).toBeUndefined();
    expect(printed.join("\n")).toContain("✓ smoke test");
    expect(await readFile(out, "utf8")).toBe("staging v2\n");
  });
});

describe("a dry run of steps that wait for others", () => {
  it("numbers them in order, as history does, says what each waits for, and heads each pipeline", async () => {
    const mine = join(dir, "home", "workspaces", "Checks.json");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(
      mine,
      JSON.stringify({
        name: "Checks",
        pipelines: [
          { label: "Database", steps: [{ run: "true", label: "db" }] },
          { label: "Check", steps: [{ pipeline: "Database", label: "db" }, { run: "true", label: "lint", after: "db", finishes: true }, { run: "true", label: "test", after: "db", finishes: true }, { run: "true", label: "build", after: ["lint", "test"], finishes: true }] },
        ],
      }),
    );
    await use.run([mine, "Check"], { dryRun: true });
    const lines = printed.join("\n").split("\n").map((line) => line.replace(/\u001b\[[0-9;]*m/g, ""));
    const at = (text: string) => lines.findIndex((line) => line.includes(text));
    expect(lines[at("⚡Database")]).toBe("  ⚡Database");
    expect(lines[at("db — true")]).toMatch(/^ {4}1 ✓ run +db/);
    expect(lines[at("⚡Check")]).toBe("  ⚡Check");
    expect(lines[at("lint — true")]).toMatch(/^ {4}2 ✓ run +lint.* · after db$/);
    expect(lines[at("test — true")]).toMatch(/^ {4}3 ✓ run +test.* · after db$/);
    expect(lines[at("build — true")]).toMatch(/^ {4}4 ✓ run +build.* · after lint, test$/);
  });
});

describe("running a pipeline that is still running", () => {
  let mine: string;
  const tty = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };

  beforeEach(async () => {
    mine = join(dir, "home", "workspaces", "Checks.json");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(mine, JSON.stringify({ name: "Checks", pipelines: [{ label: "Lint", steps: [{ run: "true", label: "lint", finishes: true }] }] }));
    const now = new Date().toISOString();
    await recordHistory({ id: "going", workspace: await realpath(mine), workspaceName: "Checks", pipeline: "Lint", number: 7, startedAt: now, finishedAt: now, ok: false, steps: [], running: true, pid: process.pid, pending: [{ kind: "command", label: "lint", value: "true", ok: false, durationMs: 0 }] });
  });

  afterEach(() => {
    Object.defineProperty(process.stdin, "isTTY", { value: tty.stdin, configurable: true });
    Object.defineProperty(process.stdout, "isTTY", { value: tty.stdout, configurable: true });
  });

  const atTerminal = () => {
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
  };

  it("refuses without a terminal, and runs nothing", async () => {
    await expect(use.run([mine, "Lint"], { json: true })).rejects.toMatchObject({ code: "ALREADY_RUNNING", message: '"Lint" is still running (run #7)' });
    expect((await listHistory()).filter((entry) => entry.pipeline === "Lint")).toHaveLength(1);
  });

  it("asks at a terminal, and leaves it running when you say no", async () => {
    atTerminal();
    const asked = vi.spyOn(Prompter.prototype, "confirm").mockResolvedValue(false);
    await use.run([mine, "Lint"], {});
    expect(asked).toHaveBeenCalledWith("Restart it? No leaves it as it is");
    expect(printed.join("\n")).toContain('"Lint" is still running (run #7)');
    expect(printed.join("\n")).toContain("Left it running");
    expect((await listHistory()).filter((entry) => entry.pipeline === "Lint")).toHaveLength(1);
    expect(process.exitCode).toBeUndefined();
  });

  it("does not ask with --yes, and runs it as a script would", async () => {
    atTerminal();
    const asked = vi.spyOn(Prompter.prototype, "confirm");
    await expect(use.run([mine, "Lint"], { yes: true })).rejects.toMatchObject({ code: "ALREADY_RUNNING" });
    expect(asked).not.toHaveBeenCalled();
  });

  it("runs it again with --restart", async () => {
    await use.run([mine, "Lint"], { restart: true });
    expect(printed.join("\n")).toMatch(/down .*Lint/);
    expect((await listHistory()).filter((entry) => entry.pipeline === "Lint")).toHaveLength(2);
  });

  it("runs it at a terminal when you say yes", async () => {
    atTerminal();
    vi.spyOn(Prompter.prototype, "confirm").mockResolvedValue(true);
    await use.run([mine, "Lint"], {});
    expect((await listHistory()).filter((entry) => entry.pipeline === "Lint")).toHaveLength(2);
  });
});

describe("a run an agent started", () => {
  const names = ["CLAUDECODE", "GEMINI_CLI", "WISP_AGENT"];
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
    for (const name of names) delete process.env[name];
  });

  afterEach(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it("keeps the agent's name with the run", async () => {
    const mine = join(dir, "home", "workspaces", "Checks.json");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(mine, JSON.stringify({ name: "Checks", pipelines: [{ label: "Lint", steps: [{ run: "true", label: "lint", finishes: true }] }] }));
    process.env["CLAUDECODE"] = "1";
    await use.run([mine, "Lint"], {});
    expect((await listHistory())[0]).toMatchObject({ pipeline: "Lint", trigger: "cli", agent: "Claude Code" });
  });

  it("keeps nothing when a person ran it", async () => {
    const mine = join(dir, "home", "workspaces", "Checks.json");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(mine, JSON.stringify({ name: "Checks", pipelines: [{ label: "Lint", steps: [{ run: "true", label: "lint", finishes: true }] }] }));
    await use.run([mine, "Lint"], {});
    expect((await listHistory())[0]?.agent).toBeUndefined();
  });
});

describe("when each step started", () => {
  it("keeps each step's start, from the start of the run, for a timeline", async () => {
    const mine = join(dir, "home", "workspaces", "Steps.json");
    await mkdir(join(dir, "home", "workspaces"), { recursive: true });
    await writeFile(mine, JSON.stringify({ name: "Steps", pipelines: [{ label: "Two", steps: [{ run: "sleep 0.3", label: "first", name: "first", finishes: true }, { run: "true", label: "second", finishes: true, after: ["first"] }] }] }));
    await use.run([mine, "Two"], {});
    const [first, second] = (await listHistory())[0]?.steps ?? [];
    expect(first?.offsetMs).toBeGreaterThanOrEqual(0);
    expect(second?.offsetMs).toBeGreaterThanOrEqual((first?.offsetMs ?? 0) + (first?.durationMs ?? 0) - 5);
  });
});

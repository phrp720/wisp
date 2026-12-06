import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listHistory } from "../../src/core/history.js";
import { webState } from "../../src/web/state.js";

let dir: string;
let mine: string;

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "wisp-web-edit-")));
  process.env["WISP_HOME"] = join(dir, "home");
  await mkdir(join(dir, "home", "workspaces"), { recursive: true });
  mine = join(dir, "home", "workspaces", "Shop.json");
  await writeFile(
    mine,
    JSON.stringify({
      name: "Shop",
      pipelines: [
        { label: "Database", steps: [{ run: "true", label: "db", finishes: true }] },
        { label: "Up", steps: [{ pipeline: "Database", label: "database" }, { run: "true", label: "web", finishes: true, after: ["database"] }] },
      ],
    }),
  );
});

afterEach(async () => {
  delete process.env["WISP_HOME"];
  await rm(dir, { recursive: true, force: true });
});

const raw = async () => JSON.parse(await readFile(mine, "utf8")) as { name: string; icon?: string; pipelines: { label: string; notes?: string; keepGoing?: boolean; confirm?: string; inputs?: Record<string, unknown>; steps: Record<string, unknown>[] }[] };

describe("editing from the web page", () => {
  it("changes nothing unless a person started the page at a terminal", async () => {
    const state = webState({ cwd: dir });
    expect((await state.snapshot()).canEdit).toBe(false);
    expect(await state.edit({ op: "pipeline-add", file: mine, label: "Check" })).toMatchObject({ ok: false, code: "NEEDS_CONFIRMATION" });
    expect((await raw()).pipelines.map((pipeline) => pipeline.label)).toEqual(["Database", "Up"]);
  });

  it("adds, renames, describes and deletes a pipeline", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    expect((await state.snapshot()).canEdit).toBe(true);
    expect(await state.edit({ op: "pipeline-add", file: mine, label: "Check" })).toMatchObject({ ok: true });
    await state.edit({ op: "pipeline-notes", file: mine, pipeline: "Check", notes: "before a push" });
    await state.edit({ op: "pipeline-keep-going", file: mine, pipeline: "Check", on: true });
    await state.edit({ op: "pipeline-confirm", file: mine, pipeline: "Check", question: "Check it?" });
    await state.edit({ op: "pipeline-rename", file: mine, pipeline: "Check", label: "Verify" });
    expect((await raw()).pipelines.at(-1)).toMatchObject({ label: "Verify", notes: "before a push", keepGoing: true, confirm: "Check it?" });
    await state.edit({ op: "pipeline-move", file: mine, pipeline: "Verify", by: -1 });
    expect((await raw()).pipelines.map((pipeline) => pipeline.label)).toEqual(["Database", "Verify", "Up"]);
    await state.edit({ op: "pipeline-delete", file: mine, pipeline: "Verify" });
    expect((await raw()).pipelines.map((pipeline) => pipeline.label)).toEqual(["Database", "Up"]);
  });

  it("builds a step from a form, says what is missing, and sets what it waits for", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    const form = await state.stepForm("run", { run: "pnpm test" });
    expect(form.fields.map((field) => field.key)).toEqual(["run", "finishes", "label", "cwd", "timeout"]);
    expect(form.fields.find((field) => field.key === "finishes")?.guess).toBe("finishes");
    expect((await state.stepForm("run", {})).errors["run"]).toBe("Command is needed");

    expect(await state.edit({ op: "step-add", file: mine, pipeline: "Up", kind: "wait", values: { wait: "not a thing" } })).toMatchObject({ ok: false, errors: { wait: expect.any(String) } });
    expect(await state.edit({ op: "step-add", file: mine, pipeline: "Up", kind: "run", values: { run: "pnpm test", finishes: "finishes", label: "test" } })).toMatchObject({ ok: true });
    await state.edit({ op: "step-after", file: mine, pipeline: "Up", index: 2, on: [1] });
    const editor = await state.editor(mine, "Up");
    expect(editor?.steps.map((step) => [step.text, step.after])).toEqual([
      ["run the Database pipeline", []],
      ["run web — true", [0]],
      ["run test — pnpm test", [1]],
    ]);
    expect(editor?.pipelines).toEqual(["Database"]);
    await state.edit({ op: "step-move", file: mine, pipeline: "Up", index: 2, by: -1 });
    await state.edit({ op: "step-remove", file: mine, pipeline: "Up", index: 1 });
    expect((await raw()).pipelines[1]?.steps.map((step) => step["label"] ?? step["pipeline"])).toEqual(["database", "web"]);
  });

  it("says what was saved in plain words, not what changed", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    expect(await state.edit({ op: "pipeline-confirm", file: mine, pipeline: "Up", question: "Sure?" })).toMatchObject({ message: "Pipeline saved" });
    expect(await state.edit({ op: "pipeline-confirm", file: mine, pipeline: "Up", question: "" })).toMatchObject({ message: "Pipeline saved" });
    expect(await state.edit({ op: "pipeline-keep-going", file: mine, pipeline: "Up", on: true })).toMatchObject({ message: "Pipeline saved" });
    expect(await state.edit({ op: "pipeline-add", file: mine, label: "Later" })).toMatchObject({ message: "Pipeline created" });
    expect(await state.edit({ op: "pipeline-delete", file: mine, pipeline: "Later" })).toMatchObject({ message: "Pipeline deleted" });
  });

  it("names a step with no name of its own after what it does, not its number", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    await state.edit({ op: "step-add", file: mine, pipeline: "Up", kind: "run", values: { run: "docker compose up jellyfin" } });
    const editor = await state.editor(mine, "Up");
    expect(editor?.steps.at(-1)?.name).toContain("docker compose up jellyfin");
  });

  it("asks a pipeline's inputs, and refuses a name it already has", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    expect(await state.edit({ op: "input-set", file: mine, pipeline: "Up", values: { name: "env", ask: "Where?", choices: "staging, production", default: "staging" } })).toMatchObject({ ok: true });
    expect(await state.edit({ op: "input-set", file: mine, pipeline: "Up", values: { name: "env" } })).toMatchObject({ ok: false, errors: { name: expect.stringContaining("already") } });
    expect((await raw()).pipelines[1]?.inputs).toEqual({ env: { ask: "Where?", choices: ["staging", "production"], default: "staging" } });
    await state.edit({ op: "input-remove", file: mine, pipeline: "Up", name: "env" });
    expect((await raw()).pipelines[1]?.inputs).toBeUndefined();
  });

  it("creates, describes and deletes a personal workspace", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    const created = await state.edit({ op: "workspace-create", name: "Homelab" });
    expect(created).toMatchObject({ ok: true, file: expect.stringContaining("Homelab") });
    await state.edit({ op: "workspace-details", file: created.file as string, name: "Homelab", icon: "🏠", notes: "the servers" });
    expect((await state.snapshot()).workspaces.find((workspace) => workspace.name === "Homelab")).toMatchObject({ icon: "🏠", notes: "the servers" });
    await state.edit({ op: "workspace-delete", file: created.file as string });
    expect((await state.snapshot()).workspaces.some((workspace) => workspace.name === "Homelab")).toBe(false);
  });

  it("makes a workspace with its icon and notes in one go, and a pipeline with its notes", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    expect(await state.edit({ op: "workspace-create", name: "  " })).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
    const created = await state.edit({ op: "workspace-create", name: "Lab", icon: "🧪", notes: "experiments" });
    await state.edit({ op: "pipeline-add", file: created.file as string, label: "Try", notes: "one idea" });
    const lab = (await state.snapshot()).workspaces.find((workspace) => workspace.name === "Lab");
    expect(lab).toMatchObject({ icon: "🧪", notes: "experiments" });
    expect(lab?.pipelines[0]).toMatchObject({ label: "Try", notes: "one idea" });
    expect(await state.edit({ op: "pipeline-add", file: created.file as string, label: "Again", slug: "try" })).toMatchObject({ ok: false, errors: { slug: expect.stringContaining("already answers to try") } });
    await state.edit({ op: "pipeline-add", file: created.file as string, label: "Ship it", slug: "ship" });
    const after = (await state.snapshot()).workspaces.find((workspace) => workspace.name === "Lab");
    expect(after?.pipelines.map((pipeline) => [pipeline.label, pipeline.slug])).toEqual([["Try", "try"], ["Ship it", "ship"]]);
  });
});

describe("a dry run from the web page", () => {
  it("says what would happen, and keeps no record", async () => {
    const answer = await webState({ cwd: dir }).dryRun(mine, "Up");
    expect(answer).toMatchObject({ ok: true });
    expect(answer.dryRun?.map((step) => step.label)).toEqual(["db", "web"]);
    expect(await listHistory()).toEqual([]);
  });
});

describe("a run's diagram on the web page", () => {
  it("gives each step with the pipelines it came through, to fold and unfold", async () => {
    const state = webState({ cwd: dir });
    await state.run({ file: mine, pipeline: "Up" });
    let entry;
    for (let tries = 0; tries < 100 && !entry; tries += 1) {
      entry = (await listHistory()).find((candidate) => candidate.pipeline === "Up" && !candidate.running);
      if (!entry) await new Promise((done) => setTimeout(done, 50));
    }
    const nodes = await state.graph(entry?.id as string);
    expect(nodes.map((node) => [node.label, node.kind, node.path ?? []])).toEqual([
      ["db", "command", ["Database"]],
      ["web", "command", []],
    ]);
    expect(nodes[1]?.after).toEqual([0]);
    const snapshot = await state.snapshot();
    const up = snapshot.workspaces[0]?.pipelines.find((pipeline) => pipeline.label === "Up");
    expect(up?.graph.map((node) => [node.kind, node.pipeline])).toEqual([
      ["pipeline", "Database"],
      ["command", undefined],
    ]);
  });
});

describe("deleting runs from the web page", () => {
  it("forgets a run when a person asks", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    await state.dryRun(mine, "Up");
    await state.run({ file: mine, pipeline: "Database" });
    let entry;
    for (let tries = 0; tries < 100 && !entry; tries += 1) {
      entry = (await listHistory()).find((candidate) => !candidate.running);
      if (!entry) await new Promise((done) => setTimeout(done, 50));
    }
    expect(await state.edit({ op: "history-forget", ids: [entry?.id as string] })).toMatchObject({ ok: true });
    expect(await listHistory()).toEqual([]);
  });
});

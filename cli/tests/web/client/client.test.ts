import { describe, expect, it } from "vitest";

import { color256, linkify, parseAnsi, plain } from "../../../src/web/client/ansi.js";
import { collapseRun, columnsOf, expandPlan, fitScale, openByDefault, planKeys, runKeys, stepZoom, ZOOM_MAX, ZOOM_MIN } from "../../../src/web/client/graph.js";
import { chartTicks, mostFailing, runsOf, tickLabel } from "../../../src/web/client/pipeline.js";
import { readPlace, writePlace } from "../../../src/web/client/route.js";
import { matchChoices } from "../../../src/web/client/ui.js";
import { runCommand } from "../../../src/web/client/format.js";
import { filterWorkspaces, searchPalette } from "../../../src/web/client/palette.js";
import { groupRuns, kindOf, sessionGroups } from "../../../src/web/client/history.js";
import { startedBy, whoChoices } from "../../../src/web/client/who.js";
import { agentIcon } from "../../../src/web/client/icons.js";
import { actionsFor, childrenOf, foldRows, guideCells, starters } from "../../../src/web/client/running.js";
import { stopPlan } from "../../../src/web/client/stopping.js";
import type { PipelineInfo, RunningRow, WorkspaceInfo } from "../../../src/web/protocol.js";

describe("colours in a log", () => {
  it("keeps the colours and drops what a page can't show", () => {
    expect(parseAnsi("\u001B[32mGET\u001B[0m /api \u001B[1;31m500\u001B[0m\u001B[2K")).toEqual([
      { text: "GET", pen: { color: "var(--ansi-2)" } },
      { text: " /api ", pen: {} },
      { text: "500", pen: { bold: true, color: "var(--ansi-1)" } },
    ]);
    expect(plain("\u001B[38;5;208mwarn\u001B[39m done")).toBe("warn done");
  });

  it("reads 256 colours and true colour", () => {
    expect(parseAnsi("\u001B[38;2;10;20;30mx")[0]?.pen.color).toBe("rgb(10,20,30)");
    expect(color256(196)).toBe("rgb(255,0,0)");
    expect(color256(244)).toBe("rgb(128,128,128)");
  });
});

const row = (key: string, depth: number): RunningRow => ({ kind: "step", key, depth, guides: "", label: key, isPipeline: true, state: "ok", durationMs: 0, history: "h", index: 0, hasLog: false });

describe("folding the Running tree", () => {
  const rows = [row("up", 0), row("backend", 1), row("database", 2), row("db", 3), row("api", 2), row("web", 1), row("other", 0)];

  it("counts what is under a row", () => {
    expect(childrenOf(rows, 0)).toBe(5);
    expect(childrenOf(rows, 1)).toBe(3);
    expect(childrenOf(rows, 3)).toBe(0);
  });

  it("hides what is under a folded row, and says how much", () => {
    const { shown, hidden } = foldRows(rows, new Set(["backend"]));
    expect(shown.map(({ row: found }) => found.key)).toEqual(["up", "backend", "web", "other"]);
    expect(hidden.get("backend")).toBe(3);
  });
});

describe("a diagram's columns", () => {
  it("puts each step after what it waits for", () => {
    const node = (label: string, after: number[]) => ({ label, ok: true, after });
    expect(columnsOf([node("db", []), node("api", [0]), node("build", []), node("web", [1, 2])])).toEqual([[0, 2], [1], [3]]);
  });
});

describe("the tree's lines", () => {
  it("turns the TUI's guide characters into lines to draw", () => {
    expect(guideCells("")).toEqual([]);
    expect(guideCells("├ ")).toEqual(["tee"]);
    expect(guideCells("│ │ └ ")).toEqual(["line", "line", "elbow"]);
    expect(guideCells("  ├ ")).toEqual(["space", "tee"]);
  });
});

describe("history by pipeline", () => {
  const run = (id: string, pipeline: string, workspace = "/a", workspaceName = "Acme") => ({ id, workspace, workspaceName, pipeline, ok: true, startedAt: "", finishedAt: "", steps: [] });

  it("puts a pipeline's down and retry runs with it, newest first, one group per workspace", () => {
    const groups = groupRuns([run("4", "Up (down)"), run("3", "Up"), run("2", "Check (retry)"), run("1", "Up", "/b", "Blog")]);
    expect(groups.map((group) => [group.workspace, group.pipeline, group.runs.map((entry) => entry.id)])).toEqual([
      ["Acme", "Check", ["2"]],
      ["Acme", "Up", ["4", "3"]],
      ["Blog", "Up", ["1"]],
    ]);
    expect(kindOf("Up (down)")).toBe("down");
    expect(kindOf("Up")).toBeUndefined();
  });
});

describe("a run's diagram, folded and unfolded", () => {
  const step = (label: string, after: number[], path: string[] = [], extra = {}) => ({ label, ok: true, after, path, kind: "command", ms: 1000, ...extra });
  const steps = [step("db", [], ["Backend", "Database"]), step("api", [0], ["Backend"]), step("web", [1])];

  it("shows a pipeline it needed as one box, with its steps counted", () => {
    const nodes = collapseRun(steps, new Set());
    expect(nodes.map((node) => [node.label, node.kind, node.steps, node.after])).toEqual([
      ["Backend", "pipeline", [0, 1], []],
      ["web", "command", [2], [0]],
    ]);
    expect(nodes[0]?.detail).toBe("2 steps · 2.0s");
  });

  it("opens one level at a time, keeping what came from where", () => {
    const one = collapseRun(steps, new Set(["Backend"]));
    expect(one.map((node) => [node.label, node.group, node.after])).toEqual([
      ["Database", "Backend", []],
      ["api", "Backend", [0]],
      ["web", undefined, [1]],
    ]);
    const all = collapseRun(steps, new Set(["Backend", "Backend › Database"]));
    expect(all.map((node) => [node.label, node.group])).toEqual([
      ["db", "Backend › Database"],
      ["api", "Backend"],
      ["web", undefined],
    ]);
  });

  it("is running while any of its steps is", () => {
    const nodes = collapseRun([step("db", [], ["Database"], { state: "running" }), step("web", [0])], new Set());
    expect(nodes[0]?.state).toBe("running");
  });
});

describe("a plan's diagram, unfolded", () => {
  const plan = (label: string, after: number[], pipeline?: string) => ({ label, ok: true, after, ...(pipeline ? { pipeline, kind: "pipeline" } : { kind: "command" }) });
  const graphs = new Map([
    ["Database", [plan("postgres", []), plan("migrate", [0])]],
    ["Up", [plan("⚡ Database", [], "Database"), plan("api", [0])]],
  ]);

  it("puts a pipeline's own steps in its place, waited on as it was", () => {
    const up = graphs.get("Up") ?? [];
    expect(expandPlan(up, graphs, new Set()).map((node) => [node.label, node.pipeline, node.after])).toEqual([
      ["Database", "Database", []],
      ["api", undefined, [0]],
    ]);
    expect(expandPlan(up, graphs, new Set(["Database"])).map((node) => [node.label, node.group, node.after])).toEqual([
      ["postgres", "Database", []],
      ["migrate", "Database", [0]],
      ["api", undefined, [1]],
    ]);
  });

  it("never opens a pipeline inside itself", () => {
    const loop = new Map([["A", [plan("⚡ A", [], "A")]]]);
    expect(expandPlan(loop.get("A") ?? [], loop, new Set(["A", "A › A"]), ["A"])).toHaveLength(1);
  });
});

describe("links in a log", () => {
  it("finds web addresses, and leaves the punctuation after them out", () => {
    expect(linkify("Local: http://localhost:3000/, ready.")).toEqual(["Local: ", { url: "http://localhost:3000/" }, ", ready."]);
    expect(linkify("no links here")).toEqual(["no links here"]);
  });
});

describe("a pipeline's record", () => {
  const run = (id: string, pipeline: string, ok: boolean, failed: string[] = []) => ({ id, workspace: "/a", workspaceName: "A", pipeline, ok, startedAt: "", finishedAt: "", steps: failed.map((label, index) => ({ index, kind: "command", label, value: label, ok: false, durationMs: 0, hasLog: false })) });

  it("counts its own runs and retries, not its down runs or other pipelines", () => {
    const runs = runsOf([run("1", "Check", true), run("2", "Check (retry)", true), run("3", "Check (down)", true), run("4", "Deploy", true)], "/a", "Check");
    expect(runs.map((entry) => entry.id)).toEqual(["1", "2"]);
  });

  it("names the step that fails most", () => {
    expect(mostFailing([run("1", "Check", false, ["test"]), run("2", "Check", false, ["test", "lint"]), run("3", "Check", true)])).toEqual({ label: "test", failed: 2, of: 3 });
    expect(mostFailing([run("1", "Check", true)])).toBeUndefined();
  });
});

describe("the address of a page", () => {
  it("reads back what it wrote, so Back and Forward land where you were", () => {
    for (const place of [{ tab: "pipelines" as const }, { tab: "pipelines" as const, workspace: "/a b/.wisp.json", pipeline: "Dev & Prod" }, { tab: "running" as const }, { tab: "history" as const, run: "abc-1" }]) {
      expect(readPlace(writePlace(place))).toEqual(place);
    }
  });

  it("falls back to Pipelines for an address it doesn't know, and drops what doesn't belong to the tab", () => {
    expect(readPlace("")).toEqual({ tab: "pipelines" });
    expect(readPlace("#nowhere")).toEqual({ tab: "pipelines" });
    expect(readPlace("#running?run=abc")).toEqual({ tab: "running" });
    expect(readPlace("#pipelines?pipeline=Dev")).toEqual({ tab: "pipelines" });
  });
});

describe("the run time chart", () => {
  it("picks round steps that cover the longest run", () => {
    expect(chartTicks(15_500)).toEqual([10_000, 20_000]);
    expect(chartTicks(13_700).at(-1)).toBeGreaterThanOrEqual(13_700);
    expect(chartTicks(400)).toEqual([200, 400]);
    expect(chartTicks(154_000).at(-1)).toBeGreaterThanOrEqual(154_000);
  });

  it("labels steps plainly", () => {
    expect(tickLabel(500)).toBe("500ms");
    expect(tickLabel(20_000)).toBe("20s");
    expect(tickLabel(120_000)).toBe("2m");
    expect(tickLabel(90_000)).toBe("1m 30s");
  });
});

describe("what a row on Running can do", () => {
  const base = { key: "k", depth: 1, guides: "" };
  it("offers what the TUI's x and r do, for each kind of row", () => {
    expect(actionsFor({ ...base, kind: "group", title: "Up", workspace: "/w", workspaceName: "W", pipeline: "Up", tally: { up: 1, bad: 0, total: 1 } })).toEqual(["restart", "stop"]);
    expect(actionsFor({ ...base, kind: "group", title: "Loose", workspaceName: "W", tally: { up: 1, bad: 0, total: 1 } })).toEqual([]);
    expect(actionsFor({ ...base, kind: "step", label: "API", isPipeline: true, target: { file: "/w", pipeline: "API" }, state: "ok", durationMs: 0, history: "h", index: 0, hasLog: false })).toEqual(["restart", "stop"]);
    expect(actionsFor({ ...base, kind: "step", label: "build", isPipeline: false, state: "running", durationMs: 0, history: "h", index: 1, hasLog: true })).toEqual(["stop-run"]);
    expect(actionsFor({ ...base, kind: "step", label: "build", isPipeline: false, state: "ok", durationMs: 0, history: "h", index: 1, hasLog: true })).toEqual([]);
    expect(actionsFor({ ...base, kind: "process", id: "a", label: "api", command: "x", alive: false, startedAt: "" } as RunningRow)).toEqual(["restart"]);
  });
});

describe("stopping a pipeline that needed others", () => {
  const pipeline = (label: string, needsAll: string[], running = 0): PipelineInfo => ({ label, needsAll, status: { running, total: 1, failing: 0 } }) as PipelineInfo;
  const workspace = { file: "/w", pipelines: [pipeline("Up", ["Database", "API"], 1), pipeline("API", ["Database"], 1), pipeline("Database", [], 1), pipeline("Admin", ["Database"], 1), pipeline("Docs", ["Database"], 0)] } as WorkspaceInfo;

  it("names everything it needed, and what else is up that needs the same", () => {
    expect(stopPlan([workspace], "/w", "Up")).toEqual({ needs: ["Database", "API"], sharedWith: ["Admin"] });
    expect(stopPlan([workspace], "/w", "Database")).toEqual({ needs: [], sharedWith: [] });
  });
});

describe("diagrams open a level by themselves when small", () => {
  it("opens the pipelines of a run with three boxes or fewer, and leaves a big one folded", () => {
    const box = (pipeline?: string) => ({ label: pipeline ?? "step", ok: true, after: [], ...(pipeline ? { pipeline } : {}) });
    expect(openByDefault([box("API"), box("UI")])).toEqual(["API", "UI"]);
    expect(openByDefault([box("API"), box(), box("UI"), box("Docs")])).toEqual([]);
    expect(openByDefault([])).toEqual([]);
  });
});

describe("opening every pipeline in a diagram at once", () => {
  it("names each level of a run's pipelines, outer first", () => {
    const step = (path: string[]) => ({ label: "step", ok: true, after: [], path });
    expect(runKeys([step([]), step(["Up", "Database"]), step(["Up", "Database"]), step(["Up"])])).toEqual(["Up", "Up › Database"]);
  });

  it("names each pipeline a plan runs, inside the ones that run it, and stops at a loop or an empty one", () => {
    const box = (pipeline?: string) => ({ label: pipeline ?? "step", ok: true, after: [], ...(pipeline ? { pipeline } : {}) });
    const graphs = new Map([
      ["Up", [box("Database"), box()]],
      ["Database", [box(), box("Up")]],
      ["Empty", []],
    ]);
    expect(planKeys([box("Up"), box("Empty"), box()], graphs)).toEqual(["Up", "Up › Database"]);
  });
});

describe("zooming a diagram", () => {
  it("shrinks a wide diagram to fit, never past the smallest zoom, and leaves a narrow one at full size", () => {
    expect(fitScale(2000, 1000)).toBe(0.5);
    expect(fitScale(500, 1000)).toBe(1);
    expect(fitScale(10_000, 1000)).toBe(ZOOM_MIN);
    expect(fitScale(0, 1000)).toBe(1);
  });

  it("steps in and out, within its limits", () => {
    expect(stepZoom(1, 1)).toBe(1.2);
    expect(stepZoom(1, -1)).toBe(0.83);
    expect(stepZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
    expect(stepZoom(ZOOM_MIN, -1)).toBe(ZOOM_MIN);
  });
});

describe("searching the steps a step waits for", () => {
  const choices = [
    { value: 0, label: "Database", hint: "step 1" },
    { value: 1, label: "run pnpm dev", hint: "step 2" },
    { value: 2, label: "wait for port 3000", hint: "step 3" },
  ];

  it("keeps every step whose name or number has all the words typed", () => {
    expect(matchChoices(choices, "")).toHaveLength(3);
    expect(matchChoices(choices, "port").map((choice) => choice.value)).toEqual([2]);
    expect(matchChoices(choices, "RUN dev").map((choice) => choice.value)).toEqual([1]);
    expect(matchChoices(choices, "step 1").map((choice) => choice.value)).toEqual([0]);
    expect(matchChoices(choices, "nothing")).toEqual([]);
  });
});

describe("the command shown for a pipeline", () => {
  it("names the workspace too, so it works from any folder", () => {
    expect(runCommand("Wisp", "work-on-the-cli")).toBe("wisp run wisp work-on-the-cli");
    expect(runCommand("Flower Testbed", "dev")).toBe("wisp run flower-testbed dev");
  });
});

describe("finding a pipeline to run", () => {
  const pipeline = (label: string): PipelineInfo => ({ label, status: { running: 0, total: 0, failing: 0 } }) as PipelineInfo;
  const workspaces = [
    { file: "/a", name: "Flower Testbed", pipelines: [pipeline("Dev"), pipeline("Grace1")] },
    { file: "/b", name: "Acme", pipelines: [pipeline("Dev"), pipeline("Verify")] },
    { file: "/c", name: "Homelab", pipelines: [pipeline("Media Server")] },
  ] as WorkspaceInfo[];

  it("matches the letters in order, as the TUI does, and puts the closest first", () => {
    const hits = searchPalette(workspaces, "flodev");
    expect(hits[0]).toMatchObject({ workspace: { name: "Flower Testbed" }, pipeline: { label: "Dev" } });
    expect(searchPalette(workspaces, "media")[0]?.pipeline?.label).toBe("Media Server");
    expect(searchPalette(workspaces, "zzz")).toEqual([]);
  });

  it("lists every pipeline, and no workspaces, before anything is typed", () => {
    const hits = searchPalette(workspaces, "");
    expect(hits).toHaveLength(5);
    expect(hits.every((hit) => hit.pipeline)).toBe(true);
  });

  it("filters the workspaces by their name, or a pipeline inside", () => {
    expect(filterWorkspaces(workspaces, "").map((workspace) => workspace.name)).toEqual(["Flower Testbed", "Acme", "Homelab"]);
    expect(filterWorkspaces(workspaces, "acme").map((workspace) => workspace.name)).toEqual(["Acme"]);
    expect(filterWorkspaces(workspaces, "media").map((workspace) => workspace.name)).toEqual(["Homelab"]);
  });
});

describe("who started what", () => {
  const items = [
    { startedAt: "2026-12-06T10:00:00Z" },
    { agent: "Claude Code", session: "a", startedAt: "2026-12-06T14:02:00Z" },
    { agent: "Claude Code", session: "a", startedAt: "2026-12-06T14:10:00Z" },
    { agent: "Claude Code", session: "b", startedAt: "2026-12-06T11:30:00Z" },
    { agent: "Codex" },
  ];

  it("offers everyone, you, each agent and its sessions, newest session first, with how many each", () => {
    expect(whoChoices(items, (iso) => iso.slice(11, 16))).toEqual([
      { value: "", label: "Everyone", count: 5 },
      { value: "you", label: "You", count: 1 },
      { value: "agent:Claude Code", label: "Claude Code", count: 3 },
      { value: "session:a", label: "Session from 14:02", count: 2, nested: true },
      { value: "session:b", label: "Session from 11:30", count: 1, nested: true },
      { value: "agent:Codex", label: "Codex", count: 1 },
    ]);
  });

  it("keeps what the choice means, and everything for everyone", () => {
    expect(items.filter((item) => startedBy("", item))).toHaveLength(5);
    expect(items.filter((item) => startedBy("you", item))).toHaveLength(1);
    expect(items.filter((item) => startedBy("agent:Claude Code", item))).toHaveLength(3);
    expect(items.filter((item) => startedBy("session:a", item))).toHaveLength(2);
  });

  it("groups History by session, newest first, saying what each did", () => {
    const run = (id: string, startedAt: string, extra: Record<string, unknown> = {}) => ({ id, workspace: "/w", workspaceName: "W", pipeline: "P", ok: true, startedAt, finishedAt: startedAt, steps: [], ...extra });
    const groups = sessionGroups(
      [run("1", "2026-12-06T14:10:00Z", { agent: "Claude Code", session: "a" }), run("2", "2026-12-06T14:02:00Z", { agent: "Claude Code", session: "a", ok: false }), run("3", "2026-12-06T09:00:00Z")],
      (iso) => iso.slice(11, 16),
    );
    expect(groups.map((group) => [group.title, group.sub])).toEqual([
      ["Claude Code session", "from 14:02 · 2 runs, 1 failed"],
      ["You", "1 run"],
    ]);
  });

  it("counts a pipeline's containers and steps as started by whoever ran the pipeline, and a command by itself", () => {
    const row = (kind: string, extra: Record<string, unknown> = {}) => ({ key: kind, guides: "", depth: kind === "group" ? 0 : 1, kind, ...extra }) as never;
    const owners = starters([row("group", { agent: "Claude Code", session: "a" }), row("container"), row("process", { startedAt: "x" }), row("group"), row("step")]);
    expect(owners.map((owner) => owner.session ?? owner.agent ?? "you")).toEqual(["a", "a", "you", "you", "you"]);
  });

  it("picks the agent's own mark, and a spark for one it doesn't know", () => {
    expect(["Claude Code", "Gemini CLI", "Codex", "GitHub Copilot", "Aider", undefined].map(agentIcon)).toEqual(["claude", "gemini", "openai", "copilot", "agent", "agent"]);
  });

  it("keeps the choice in the address of Running and History only", () => {
    expect(readPlace(writePlace({ tab: "history", run: "abc", who: "session:a" }))).toEqual({ tab: "history", run: "abc", who: "session:a" });
    expect(readPlace(writePlace({ tab: "running", who: "you" }))).toEqual({ tab: "running", who: "you" });
    expect(readPlace("#pipelines?who=you")).toEqual({ tab: "pipelines" });
  });
});

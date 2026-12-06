import { readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";

import { recordProject } from "../core/config.js";
import { allSteps, baseLabel, type HistoryEntry, listHistory } from "../core/history.js";
import { WispError } from "../core/errors.js";
import { alreadyRunning, composeFiles, downPipeline, inputsFor, pipelineStatus, planRetry, questionsFor, resolvePipeline, runPlan, switchToWorkspace } from "../core/run/index.js";
import { containerAction, containerLogs, composeContainers, type Container, containerMood, DockerUnavailable } from "../core/system/docker.js";
import { listRuns, restartRun, type RunStatus, stopRun, tail } from "../core/system/processes.js";
import { cleanOutput } from "../core/text/ansi.js";
import { checkValue } from "../core/inputs.js";
import type { Pipeline, WorkspaceRead } from "../core/types.js";
import { waitingForTrust } from "../core/waiting.js";
import { discoverWorkspaces, pipelineSlug } from "../core/workspaces.js";
import { checkProject, findProjectFile, readProjectFile } from "../core/project/index.js";
import { changesSinceTrust, trustProject } from "../core/trust.js";
import { groupPanes, groupTally, paneKey, treeGuides } from "../tui/screens/panes.js";
import { type PaneItem, visibleRuns } from "../tui/state.js";
import { glyphs } from "../tui/terminal/glyphs.js";
import { flow, flowInputs, planGraph, shownTargets } from "../tui/components/steps.js";
import { runSteps } from "../tui/screens/history.js";
import type { GraphNode as TuiNode } from "../tui/components/graph.js";
import { VERSION } from "../cli/version.js";
import { tildify } from "../core/paths.js";
import { detectEnvironment } from "../core/system/environment.js";
import { getPlatform } from "../platform/index.js";
import type { DryRunStep, Edit, EditorPipeline, FormField, SettingsChange, SettingsInfo, SetupDraft } from "./protocol.js";
import { applyEdit, EDIT_ELSEWHERE, editor, stepForm } from "./editing.js";
import { setupDraft } from "./setup.js";
import { repoOf } from "./repo.js";
import { changeSettings, readSettings } from "./settings.js";
import type { ActionAnswer, CheckInfo, GraphNode, HistoryRun, HistoryStepInfo, PipelineInfo, RunAnswer, RunRequest, RunningRow, Snapshot, WorkspaceInfo } from "./protocol.js";

const HISTORY_SHOWN = 200;
const CONTAINERS_FRESH_MS = 2000;

export interface WebState {
  snapshot(options?: { all?: boolean }): Promise<Snapshot>;
  log(query: { run?: string; container?: string; history?: string; step?: string }): Promise<string>;
  run(request: RunRequest): Promise<RunAnswer>;
  stopPipeline(file: string, pipeline: string, deps: boolean): Promise<ActionAnswer>;
  process(id: string, action: "stop" | "restart"): Promise<ActionAnswer>;
  stopRuns(ids: string[]): Promise<ActionAnswer>;
  container(name: string, action: "stop" | "start" | "restart"): Promise<ActionAnswer>;
  cancel(history: string): Promise<ActionAnswer>;
  graph(history: string): Promise<GraphNode[]>;
  check(file: string): Promise<CheckInfo | undefined>;
  trust(file: string, hash: string): Promise<ActionAnswer>;
  editor(file: string, pipeline: string): Promise<EditorPipeline | undefined>;
  stepForm(kind: string, values: Record<string, string>): Promise<{ fields: FormField[]; errors: Record<string, string> }>;
  edit(change: Edit): Promise<ActionAnswer>;
  dryRun(file: string, pipeline: string): Promise<ActionAnswer>;
  reveal(path: string): Promise<ActionAnswer>;
  choosePath(kind: "folder" | "file", project?: string): Promise<{ path?: string; message?: string }>;
  setupDraft(dir: string): Promise<SetupDraft>;
  settings(): Promise<SettingsInfo>;
  changeSettings(change: SettingsChange): Promise<ActionAnswer>;
}

export const SETTINGS_ELSEWHERE = "Changing settings needs a person at a terminal: run `wisp` there, or start `wisp ui` from your own terminal to change them here.";

export const TRUST_ELSEWHERE = "Trusting a file's commands needs a person at a terminal: run `wisp trust` there, or start `wisp ui` from your own terminal to trust from this page.";

async function openFolder(folder: string): Promise<void> {
  const environment = detectEnvironment();
  if (!environment.gui) throw new Error("There is no desktop here to open a folder on");
  await getPlatform(environment.os).openPath(folder);
}

async function choosePath(kind: "folder" | "file", from?: string): Promise<string | undefined> {
  const environment = detectEnvironment();
  const platform = getPlatform(environment.os);
  if (!environment.gui || !platform.choosePath) throw new Error(`There is no desktop here to choose a ${kind} on. Type its path instead`);
  return platform.choosePath(kind, kind === "folder" ? "Choose a folder" : "Choose a file", from);
}

export function webState(options: { cwd?: string; allowTrust?: boolean; openFolder?: (folder: string) => Promise<void>; choosePath?: (kind: "folder" | "file", from?: string) => Promise<string | undefined> } = {}): WebState {
  const going = new Map<string, { controller: AbortController; history?: string }>();
  let containersAt = 0;
  let containersCache: { containers: Container[]; error?: string } = { containers: [] };
  const notices: { id: number; text: string }[] = [];
  let noticed = 0;
  const notice = (text: string) => {
    notices.push({ id: (noticed += 1), text });
    notices.splice(0, Math.max(0, notices.length - 20));
  };

  const reads = async (): Promise<{ reads: WorkspaceRead[]; unreadable: { file: string; error: string }[]; here?: string }> => {
    const { reads: found, unreadable } = await discoverWorkspaces();
    const hereFile = await findProjectFile(options.cwd).catch(() => undefined);
    if (hereFile && !found.some((read) => read.workspace.file === hereFile)) {
      const here = await readProjectFile(hereFile).catch(() => undefined);
      if (here) found.unshift(here);
    }
    return { reads: found, unreadable: unreadable.map((entry) => ({ file: entry.file, error: entry.error })), ...(hereFile ? { here: hereFile } : {}) };
  };

  const containersFor = async (all: WorkspaceRead[]) => {
    if (Date.now() - containersAt < CONTAINERS_FRESH_MS) return containersCache;
    const files = [...new Set(all.flatMap((read) => composeFiles(read.workspace)))];
    try {
      containersCache = { containers: (await Promise.all(files.map((file) => composeContainers(file)))).flat() };
    } catch (error) {
      containersCache = { containers: [], error: error instanceof DockerUnavailable ? error.message : error instanceof Error ? error.message : String(error) };
    }
    containersAt = Date.now();
    return containersCache;
  };

  const find = async (file: string, pipeline?: string) => {
    const { reads: all } = await reads();
    const read = all.find((candidate) => candidate.workspace.file === file);
    if (!read) return undefined;
    if (pipeline === undefined) return { read };
    const target = read.workspace.pipelines.find((entry) => entry.label === pipeline);
    return target ? { read, target } : undefined;
  };

  const start = async (request: RunRequest): Promise<RunAnswer> => {
    const found = await find(request.file, request.pipeline);
    if (!found?.target) return { ok: false, code: "NOT_FOUND", message: `No pipeline "${request.pipeline}" in that workspace any more` };
    const { read, target } = found;
    if (waitingForTrust(read, target.label).length > 0) {
      return { ok: false, code: "NOT_TRUSTED", message: `"${target.label}" needs things this file isn't allowed to run yet. Read them with \`wisp check\`, then allow them with \`wisp trust\` in a terminal.` };
    }
    const key = `${read.workspace.file}#${target.label}`;
    if (going.has(key) && !request.restart) return { ok: false, code: "ALREADY_RUNNING", what: "is still running, started from this page" };

    if (request.retry) {
      const entry = (await listHistory()).find((candidate) => candidate.id === request.retry);
      if (!entry || entry.workspace !== read.workspace.file || baseLabel(entry.pipeline) !== target.label) return { ok: false, code: "NOT_FOUND", message: "That run is not in History any more" };
      let steps: Awaited<ReturnType<typeof planRetry>>;
      try {
        steps = await planRetry(read.workspace, entry);
      } catch (error) {
        return { ok: false, code: error instanceof WispError ? error.code : "FAILED", message: error instanceof Error ? error.message : String(error) };
      }
      const controller = new AbortController();
      going.set(key, { controller });
      void runPlan(read.workspace, steps, { label: `${target.label} (retry)`, trigger: "retry", inputs: entry.inputs ?? {}, mode: "auto", watched: true, signal: controller.signal })
        .catch((error: unknown) => notice(`${target.label} didn't run: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => {
          if (going.get(key)?.controller === controller) going.delete(key);
        });
      return { ok: true };
    }

    const fields = await inputsFor(read.workspace, target);
    for (const field of fields) {
      const given = request.inputs?.[field.name];
      const problem = given === undefined ? undefined : checkValue(field, given);
      if (problem) return { ok: false, code: "INVALID_INPUT", message: problem };
    }
    const missing = fields.filter((field) => request.inputs?.[field.name] === undefined);
    const values = { ...Object.fromEntries(fields.flatMap((field) => (field.default !== undefined ? [[field.name, field.default]] : []))), ...Object.fromEntries(fields.flatMap((field) => (request.inputs?.[field.name] !== undefined ? [[field.name, (request.inputs[field.name] as string).trim()]] : []))) };
    const questions = await questionsFor(read.workspace, target, values);
    if (missing.length > 0 || (questions.length > 0 && !request.confirmed)) {
      return { ok: false, code: "ASK", questions, inputs: fields.map((field) => ({ name: field.name, ask: field.ask, ...(field.default !== undefined ? { default: field.default } : {}), ...(field.choices ? { choices: field.choices } : {}) })) };
    }

    if (!request.restart) {
      const state = await alreadyRunning(read.workspace, target.label);
      if (state.inProgress || state.fullyUp) {
        const what = state.inProgress
          ? `is still running${state.inProgress.number ? ` (run #${state.inProgress.number})` : ""}`
          : `is already up${state.up.length > 0 ? `: ${state.up.join(", ")}` : ""}`;
        return { ok: false, code: "ALREADY_RUNNING", what };
      }
    }

    const controller = new AbortController();
    going.get(key)?.controller.abort();
    going.set(key, { controller });
    void (async () => {
      try {
        if (request.restart) {
          const down = await downPipeline(read.workspace, target, { deps: true });
          if (down.stopped.length > 0) await new Promise((done) => setTimeout(done, 500));
        }
        if (!read.workspace.personal) await recordProject(read.workspace.file).catch(() => undefined);
        await switchToWorkspace(read.workspace, {
          pipeline: target.id,
          trigger: "ui",
          inputs: values,
          mode: "auto",
          watched: true,
          signal: controller.signal,
        });
      } catch (error) {
        notice(`${target.label} didn't run: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        if (going.get(key)?.controller === controller) going.delete(key);
      }
    })();
    return { ok: true };
  };


  return {
    async snapshot(wanted = {}) {
      const all = wanted.all === true;
      const loaded = await reads();
      const [runs, history, docker] = await Promise.all([listRuns().catch(() => [] as RunStatus[]), listHistory().catch(() => [] as HistoryEntry[]), containersFor(loaded.reads)]);
      const shownContainers = docker.containers.filter((container) => all || container.state === "running" || container.state === "restarting" || container.exitCode !== 0);
      const items = groupPanes([], visibleRuns(runs, all), shownContainers, loaded.reads, history);
      return {
        version: VERSION,
        canEdit: Boolean(options.allowTrust),
        ...(options.allowTrust ? {} : { editNote: EDIT_ELSEWHERE }),
        ...(loaded.here ? { here: loaded.here } : {}),
        workspaces: await Promise.all(
          loaded.reads.map(async (read) => {
            const info = workspaceInfo(read, runs, docker.containers, history);
            const repo = read.workspace.personal ? undefined : await repoOf(dirname(read.workspace.file));
            return repo ? { ...info, repo } : info;
          }),
        ),
        unreadable: loaded.unreadable,
        running: items.flatMap((item, at) => row(items, item, at, history)),
        history: history.slice(0, HISTORY_SHOWN).map(historyRun),
        ...(docker.error ? { dockerError: docker.error } : {}),
        notices: [...notices],
      };
    },

    async log(query) {
      if (query.run) {
        const run = (await listRuns()).find((candidate) => candidate.id === query.run);
        return run?.log ? cleanOutput(await tail(run.log, 3000)) : "";
      }
      if (query.container) return cleanOutput(await containerLogs(query.container, 1000).catch(() => ""));
      if (query.history && query.step !== undefined) {
        const entry = (await listHistory()).find((candidate) => candidate.id === query.history);
        const step = entry ? allSteps(entry)[Number(query.step)] : undefined;
        if (!step?.log) return "";
        const text = await readFile(step.log, "utf8").catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? undefined : ""));
        return text === undefined ? "[wisp] Its output is gone: the log was cleaned up\n" : cleanOutput(text);
      }
      return "";
    },

    async run(request) {
      try {
        return await start(request);
      } catch (error) {
        return { ok: false, code: (error as { code?: string }).code ?? "ERROR", message: error instanceof Error ? error.message : String(error) };
      }
    },

    async stopPipeline(file, pipeline, deps) {
      const found = await find(file, pipeline);
      if (!found?.target) return { ok: false, code: "NOT_FOUND", message: `No pipeline "${pipeline}" there any more` };
      going.get(`${file}#${pipeline}`)?.controller.abort();
      const result = await downPipeline(found.read.workspace, found.target, deps ? { deps: true } : {});
      const torn = result.teardown ? `, teardown ${result.teardown.ok ? "done" : "failed"}` : "";
      return { ok: true, message: `${pipeline}${deps ? " and what it needed" : ""}: stopped ${result.stopped.length}${torn}` };
    },
    async stopRuns(ids) {
      const wanted = new Set(ids);
      const runs = (await listRuns()).filter((run) => run.alive && wanted.has(run.id));
      const stopped = runs.filter((run) => stopRun(run));
      if (runs.length === 0) return { ok: true, message: "Nothing of it was running" };
      return { ok: true, message: stopped.length === 1 ? `Stopped ${(stopped[0] as RunStatus).label}` : `Stopped ${stopped.length} commands` };
    },

    async process(id, action) {
      const run = (await listRuns()).find((candidate) => candidate.id === id);
      if (!run) return { ok: false, code: "NOT_FOUND", message: "That command isn't running any more" };
      if (action === "stop") {
        const owner = run.historyId ? (await listHistory()).find((entry) => entry.id === run.historyId && entry.running) : undefined;
        const mine = owner ? going.get(`${owner.workspace}#${owner.pipeline}`) : undefined;
        mine?.controller.abort();
        const stopped = stopRun(run);
        if (!stopped) return { ok: true, message: `${run.label} had already stopped` };
        return { ok: true, message: mine ? `Stopped ${run.label}, and the run that started it, so nothing else starts` : `Stopped ${run.label}` };
      }
      const result = await restartRun(run);
      return result.ok ? { ok: true, message: `Restarted ${run.label}` } : { ok: false, code: "FAILED", message: `${run.label} failed to start: ${result.error ?? ""}` };
    },

    async container(name, action) {
      await containerAction(name, action);
      containersAt = 0;
      return { ok: true, message: `${name}: ${action === "stop" ? "stopped" : action === "start" ? "started" : "restarted"}` };
    },

    async check(file) {
      const found = await find(file);
      if (!found) return undefined;
      const read = await checkProject(file).catch(() => found.read);
      const { workspace } = read;
      const stale = read.trust === "stale" ? await changesSinceTrust(file).catch(() => undefined) : undefined;
      const needs = !workspace.personal && read.trust !== "trusted";
      return {
        file: workspace.file,
        name: workspace.name,
        ...(read.hash ? { hash: read.hash } : {}),
        trust: workspace.personal ? "trusted" : read.trust === "trusted" ? "trusted" : read.trust === "stale" ? "stale" : "untrusted",
        personal: workspace.personal,
        diagnostics: read.diagnostics.map((entry) => ({ level: entry.level, at: entry.at, message: entry.message })),
        withheld: read.withheld.map((entry) => ({ kind: entry.kind, label: entry.label, value: entry.value, ...(entry.cwd ? { cwd: entry.cwd } : {}), ...(entry.reason ? { reason: entry.reason } : {}) })),
        ...(stale ? { changes: { trustedAt: stale.trustedAt, files: stale.changes.map((change) => ({ file: change.file, lines: change.lines })) } } : {}),
        canTrust: needs && Boolean(options.allowTrust) && Boolean(read.hash),
        ...(needs && !options.allowTrust ? { whyNot: TRUST_ELSEWHERE } : {}),
      };
    },

    async trust(file, hash) {
      if (!options.allowTrust) return { ok: false, code: "NEEDS_CONFIRMATION", message: TRUST_ELSEWHERE };
      const found = await find(file);
      if (!found) return { ok: false, code: "NOT_FOUND", message: "That workspace isn't there any more" };
      if (found.read.workspace.personal) return { ok: true, message: "A personal workspace is always yours to run" };
      if (!hash) return { ok: false, code: "INVALID_INPUT", message: "Read the file's commands first" };
      try {
        await trustProject(file, hash);
      } catch (error) {
        return { ok: false, code: (error as { code?: string }).code ?? "ERROR", message: error instanceof Error ? error.message : String(error) };
      }
      containersAt = 0;
      return { ok: true, message: `Trusted ${found.read.workspace.name}: its commands can run now` };
    },

    async graph(history) {
      const entry = (await listHistory()).find((candidate) => candidate.id === history);
      if (!entry) return [];
      const steps = allSteps(entry);
      return runSteps(entry).map((found, at) => {
        const step = steps[at];
        const path = step?.via ?? (step?.pipeline ? [step.pipeline] : []);
        return { ...node(found), ...(step ? { kind: step.kind, value: step.value } : {}), ...(path.length > 0 ? { path } : {}), ...(found.ms ? { ms: found.ms } : {}), steps: [at] };
      });
    },

    async editor(file, pipeline) {
      const found = await find(file);
      if (!found) return undefined;
      return editor(file, pipeline, found.read.workspace.pipelines.map((entry) => entry.label));
    },

    async stepForm(kind, values) {
      return stepForm(kind, values);
    },

    async edit(change) {
      if (!options.allowTrust) return { ok: false, code: "NEEDS_CONFIRMATION", message: EDIT_ELSEWHERE };
      try {
        return await applyEdit(change);
      } catch (error) {
        return { ok: false, code: (error as { code?: string }).code ?? "ERROR", message: error instanceof Error ? error.message : String(error) };
      }
    },

    async dryRun(file, pipeline) {
      const found = await find(file, pipeline);
      if (!found?.target) return { ok: false, code: "NOT_FOUND", message: `No pipeline "${pipeline}" there any more` };
      try {
        const fields = await inputsFor(found.read.workspace, found.target);
        const inputs = Object.fromEntries(fields.flatMap((field) => (field.default !== undefined ? [[field.name, field.default]] : [])));
        const result = await switchToWorkspace(found.read.workspace, { pipeline: found.target.id, dryRun: true, inputs, watched: true, record: false });
        const steps = result.targets.map(
          (target): DryRunStep => ({
            label: target.label,
            kind: target.kind,
            value: target.value,
            ok: target.ok,
            ...(target.skipped ? { skipped: true } : {}),
            ...(target.note ? { note: target.note } : {}),
            ...(target.error ? { error: target.error } : {}),
          }),
        );
        const held = waitingForTrust(found.read, found.target.label);
        return { ok: true, dryRun: steps, ...(held.length > 0 ? { message: `${held.length} step${held.length === 1 ? "" : "s"} wait for wisp trust and would be skipped` } : {}) };
      } catch (error) {
        return { ok: false, code: (error as { code?: string }).code ?? "ERROR", message: error instanceof Error ? error.message : String(error) };
      }
    },

    async choosePath(kind, project) {
      if (!options.allowTrust) return { message: EDIT_ELSEWHERE };
      try {
        const root = project ? dirname(resolve(project)) : undefined;
        const chosen = await (options.choosePath ?? choosePath)(kind, root);
        if (!chosen) return {};
        const inside = root ? relative(root, chosen) : undefined;
        return { path: inside !== undefined && !inside.startsWith("..") && !isAbsolute(inside) ? inside || "." : chosen };
      } catch (error) {
        return { message: error instanceof Error ? error.message : String(error) };
      }
    },

    async settings() {
      return readSettings();
    },

    async changeSettings(change) {
      if (!options.allowTrust) return { ok: false, code: "NEEDS_CONFIRMATION", message: SETTINGS_ELSEWHERE };
      try {
        return await changeSettings(change);
      } catch (error) {
        return { ok: false, code: (error as { code?: string }).code ?? "ERROR", message: error instanceof Error ? error.message : String(error) };
      }
    },

    async setupDraft(dir) {
      if (!options.allowTrust) return { ok: false, message: EDIT_ELSEWHERE };
      return setupDraft(dir);
    },

    async reveal(path) {
      if (typeof path !== "string" || !path) return { ok: false, code: "INVALID_INPUT", message: "Which folder?" };
      const wanted = resolve(path);
      const loaded = await reads();
      const known = new Set<string>();
      for (const read of loaded.reads) {
        known.add(read.workspace.file);
        known.add(dirname(read.workspace.file));
      }
      for (const run of await listRuns().catch(() => [] as RunStatus[])) if (run.cwd) known.add(resolve(run.cwd));
      if (!known.has(wanted)) return { ok: false, code: "NOT_ALLOWED", message: "Wisp only opens the folders of its own workspaces and commands" };
      const isFolder = await stat(wanted).then((found) => found.isDirectory()).catch(() => false);
      const folder = isFolder ? wanted : dirname(wanted);
      try {
        await (options.openFolder ?? openFolder)(folder);
        return { ok: true, message: `Opened ${tildify(folder)}` };
      } catch (error) {
        return { ok: false, code: "FAILED", message: error instanceof Error ? error.message : String(error) };
      }
    },

    async cancel(history) {
      const entry = (await listHistory()).find((candidate) => candidate.id === history);
      const mine = entry ? going.get(`${entry.workspace}#${entry.pipeline}`) : undefined;
      if (!mine) return { ok: false, code: "NOT_HERE", message: "Only a run started from this page can be stopped here. Stop what it started instead." };
      mine.controller.abort();
      return { ok: true, message: `Stopping ${entry?.pipeline}` };
    },
  };
}

function workspaceInfo(read: WorkspaceRead, runs: RunStatus[], containers: Container[], history: HistoryEntry[]): WorkspaceInfo {
  const { workspace } = read;
  return {
    file: workspace.file,
    name: workspace.name,
    ...(workspace.ownName ? { ownName: workspace.ownName } : {}),
    ...(workspace.worktree ? { worktree: { branch: workspace.worktree.branch, main: workspace.worktree.main } } : {}),
    ...(workspace.icon ? { icon: workspace.icon } : {}),
    ...(workspace.notes ? { notes: workspace.notes } : {}),
    personal: workspace.personal,
    trust: workspace.personal ? "trusted" : read.trust === "trusted" ? "trusted" : read.trust === "stale" ? "stale" : "untrusted",
    pipelines: workspace.pipelines.map((pipeline): PipelineInfo => {
      const last = history.find((entry) => entry.workspace === workspace.file && entry.pipeline.replace(/ \((retry|down)\)$/, "") === pipeline.label && !entry.pipeline.endsWith(" (down)"));
      return {
        label: pipeline.label,
        slug: pipelineSlug(pipeline),
        ...(pipeline.notes ? { notes: pipeline.notes } : {}),
        steps: pipeline.steps.length,
        graph: planNodes(read, pipeline, runs, containers, last),
        needs: pipeline.steps.flatMap((step) => (step.kind === "pipeline" ? [step.pipeline] : [])),
        needsAll: flow(read, pipeline).filter((name) => name !== pipeline.label),
        status: statusOf(pipelineStatus(workspace, pipeline, runs, containers)),
        waitingForTrust: waitingForTrust(read, pipeline.label).length,
        ...(flowInputs(read, pipeline).length > 0
          ? { inputs: flowInputs(read, pipeline).map((input) => ({ name: input.name, ask: input.ask, ...(input.choices ? { choices: input.choices } : {}), ...(input.default !== undefined ? { default: input.default } : {}), ...(input.from ? { from: input.from } : {}) })) }
          : {}),
        ...(last
          ? {
              lastRun: {
                id: last.id,
                ...(last.number ? { number: last.number } : {}),
                ok: last.ok,
                ...(last.cancelled ? { cancelled: true } : {}),
                ...(last.running ? { running: true } : {}),
                startedAt: last.startedAt,
                ...(last.agent ? { agent: last.agent } : {}),
              },
            }
          : {}),
      };
    }),
  };
}

function planNodes(read: WorkspaceRead, pipeline: Pipeline, runs: RunStatus[], containers: Container[], last: HistoryEntry | undefined): GraphNode[] {
  const targets = shownTargets(read, pipeline);
  return planGraph(read, pipeline, UNICODE, { runs, containers, last }).map((found, at) => {
    const target = targets[at];
    return {
      ...node(found),
      ...(target ? { kind: target.kind, value: target.value } : {}),
      ...(target?.kind === "pipeline" ? { pipeline: target.label } : {}),
    };
  });
}

function node(found: TuiNode): GraphNode {
  return {
    label: found.label,
    ...(found.detail ? { detail: found.detail } : {}),
    ok: found.ok,
    ...(found.skipped ? { skipped: true } : {}),
    ...(found.cancelled ? { cancelled: true } : {}),
    ...(found.state === "running" || found.state === "waiting" ? { state: found.state } : {}),
    after: found.after,
  };
}

function statusOf(found: { commands: number; running: number; failing: number }): PipelineInfo["status"] {
  return { running: found.running, total: found.commands, failing: found.failing };
}

const UNICODE = glyphs({ LANG: "en_US.UTF-8" }, "darwin");

function row(items: PaneItem[], item: PaneItem, at: number, history: HistoryEntry[]): RunningRow[] {
  const base = { key: paneKey(item), guides: treeGuides(items, at, UNICODE) };
  if (item.type === "current") return [];
  if (item.type === "group") {
    return [
      {
        ...base,
        kind: "group",
        depth: 0,
        title: item.group.title,
        ...(item.group.workspace ? { workspace: item.group.workspace } : {}),
        workspaceName: item.group.workspaceName,
        ...(item.group.pipeline ? { pipeline: item.group.pipeline } : {}),
        ...(item.group.number ? { number: item.group.number } : {}),
        ...(item.group.agent ? { agent: item.group.agent } : {}),
        ...(item.group.session ? { session: item.group.session } : {}),
        ...(groupRun(item.group, history) ? { history: groupRun(item.group, history) as string } : {}),
        tally: groupTally(items, item.group.key),
      },
    ];
  }
  const depth = item.depth ?? 1;
  if (item.type === "step") {
    const step = item.step;
    const state = step.state === "running" ? "running" : step.state === "waiting" ? "waiting" : step.skipped ? "skipped" : step.ok ? "ok" : "failed";
    return [{ ...base, kind: "step", depth, group: item.group, label: step.label, isPipeline: step.kind === "pipeline", ...(item.via ? { via: item.via } : {}), ...(step.kind === "pipeline" ? { target: { file: item.entry.workspace, pipeline: step.value } } : {}), state, durationMs: step.durationMs, history: item.entry.id, index: item.index, hasLog: Boolean(step.log) }];
  }
  if (item.type === "run") {
    const run = item.run;
    return [
      {
        ...base,
        kind: "process",
        depth,
        group: item.group,
        id: run.id,
        label: run.label,
        command: run.command,
        ...(run.cwd ? { cwd: run.cwd } : {}),
        alive: run.alive,
        ...(run.waiting ? { waiting: run.waiting } : {}),
        ...(run.exitCode !== undefined ? { exitCode: run.exitCode } : {}),
        startedAt: run.startedAt,
        ...(run.agent ? { agent: run.agent } : {}),
        ...(run.session ? { session: run.session } : {}),
        where: run.kind === "window" ? (run.where ?? "a window") : "background",
        ...(run.pipeline ? { pipeline: run.pipeline } : {}),
        workspaceName: run.workspaceName,
        ...(run.historyId ? { historyId: run.historyId } : {}),
      },
    ];
  }
  const container = item.container;
  return [
    {
      ...base,
      kind: "container",
      depth,
      group: item.group,
      name: container.name,
      service: container.service,
      image: container.image,
      state: container.state,
      status: container.status,
      ports: container.ports,
      mood: containerMood(container),
    },
  ];
}

function groupRun(group: { workspace?: string; pipeline?: string; number?: number }, history: HistoryEntry[]): string | undefined {
  if (!group.workspace || !group.pipeline || !group.number) return undefined;
  return history.find((entry) => entry.workspace === group.workspace && entry.number === group.number && entry.pipeline.replace(/ \((retry|down)\)$/, "") === group.pipeline)?.id;
}

function historyRun(entry: HistoryEntry): HistoryRun {
  return {
    id: entry.id,
    workspace: entry.workspace,
    workspaceName: entry.workspaceName,
    pipeline: entry.pipeline,
    ...(entry.number ? { number: entry.number } : {}),
    ok: entry.ok,
    ...(entry.cancelled ? { cancelled: true } : {}),
    ...(entry.running ? { running: true } : {}),
    ...(entry.interrupted ? { interrupted: true } : {}),
    startedAt: entry.startedAt,
    finishedAt: entry.finishedAt,
    ...(entry.trigger ? { trigger: entry.trigger } : {}),
    ...(entry.agent ? { agent: entry.agent } : {}),
    ...(entry.session ? { session: entry.session } : {}),
    ...(entry.git ? { git: { branch: entry.git.branch, commit: entry.git.commit, ...(entry.git.subject ? { subject: entry.git.subject } : {}) } } : {}),
    ...(entry.inputs ? { inputs: entry.inputs } : {}),
    steps: allSteps(entry).map(
      (step, index): HistoryStepInfo => ({
        index,
        kind: step.kind,
        label: step.label,
        value: step.value,
        ok: step.ok,
        ...(step.skipped ? { skipped: true } : {}),
        ...(step.cancelled ? { cancelled: true } : {}),
        ...(step.error ? { error: step.error } : {}),
        ...(step.note ? { note: step.note } : {}),
        durationMs: step.durationMs,
        ...(step.pipeline ? { pipeline: step.pipeline } : {}),
        ...(step.via ? { via: step.via } : {}),
        ...(step.offsetMs !== undefined ? { offsetMs: step.offsetMs } : {}),
        hasLog: Boolean(step.log),
        ...(step.state ? { state: step.state } : {}),
      }),
    ),
  };
}

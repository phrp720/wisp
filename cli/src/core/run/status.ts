import { baseLabel, type HistoryEntry, listHistory } from "../history.js";
import { type Container, composeContainers } from "../system/docker.js";
import { listRuns, type RunStatus } from "../system/processes.js";
import type { Pipeline, Workspace, WorkspaceRead } from "../types.js";
import { planPipeline } from "./plan.js";
import { resolvePipeline } from "./targets.js";

/** How much of a pipeline is up: its own commands, against what Wisp has running. */
export function pipelineStatus(
  workspace: Workspace,
  pipeline: Pipeline,
  runs: RunStatus[],
  containers: Container[] = [],
): { commands: number; running: number; failing: number } {
  const ids = new Set(
    pipeline.steps.flatMap((step) => (step.kind === "asset" && step.id.startsWith("command:") ? [step.id] : [])),
  );
  const available = workspace.commands.filter((command) => ids.has(command.id) && !command.finishes);
  let commands = available.length;
  let running = available.filter((command) =>
    runs.some((run) => run.alive && run.workspace === workspace.file && run.asset === command.id),
  ).length;
  let failing = 0;

  // Containers count too: the services a compose step names, or all of its file's.
  for (const step of pipeline.steps) {
    if (step.kind !== "compose" || !workspace.trusted) continue;
    const mine = containers.filter((container) => container.file === step.file && (!step.services?.length || step.services.includes(container.service)));
    const expected = step.services?.length ? step.services.length : Math.max(1, mine.length);
    commands += expected;
    running += mine.filter((container) => container.state === "running").length;
    failing += mine.filter((container) => container.health === "unhealthy" || (container.state === "exited" && container.exitCode !== 0)).length;
  }
  return { commands, running, failing };
}

export function keepsRunning(read: WorkspaceRead, pipeline: Pipeline): string[] {
  const ids = new Set(pipeline.steps.flatMap((step) => (step.kind === "asset" && step.id.startsWith("command:") ? [step.id] : [])));
  return read.declaredCommands.filter((command) => ids.has(command.id) && !command.finishes).map((command) => command.label);
}

export interface AlreadyRunning {
  pipeline: string;
  inProgress?: HistoryEntry;
  up: string[];
  fullyUp: boolean;
}

export async function alreadyRunning(
  workspace: Workspace,
  label: string,
  seen: { runs?: RunStatus[]; containers?: Container[]; history?: HistoryEntry[] } = {},
): Promise<AlreadyRunning> {
  const pipeline = resolvePipeline(workspace, label);
  const plan = await planPipeline(workspace, pipeline).catch(() => []);
  const files = [...new Set(plan.flatMap((step) => (step.target.compose && step.target.compose.action === "up" ? [step.target.compose.file] : [])))];
  const [runs, containers, history] = await Promise.all([
    seen.runs ?? listRuns().catch(() => []),
    seen.containers ?? Promise.all(files.map((file) => composeContainers(file).catch(() => []))).then((found) => found.flat()),
    seen.history ?? listHistory({ workspace: workspace.file }).catch(() => []),
  ]);
  const up: string[] = [];
  let expected = 0;
  for (const step of plan) {
    const target = step.target;
    if (target.compose && target.compose.action === "up") {
      const compose = target.compose;
      const mine = containers.filter((container) => container.file === compose.file && (compose.services.length === 0 || compose.services.includes(container.service)));
      expected += compose.services.length > 0 ? compose.services.length : Math.max(1, mine.length);
      up.push(...mine.filter((container) => container.state === "running").map((container) => container.service));
      continue;
    }
    if (target.kind !== "command" || target.finishes) continue;
    expected += 1;
    if (runs.some((run) => run.alive && run.workspace === step.workspace.file && run.asset === target.id)) up.push(target.label);
  }
  const inProgress = history.find((entry) => entry.running && entry.workspace === workspace.file && baseLabel(entry.pipeline) === pipeline.label);
  return { pipeline: pipeline.label, ...(inProgress ? { inProgress } : {}), up, fullyUp: expected > 0 && up.length >= expected };
}

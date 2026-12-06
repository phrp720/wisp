import type { WorkspaceInfo } from "../protocol.js";

export function stopPlan(workspaces: WorkspaceInfo[], file: string, pipeline: string): { needs: string[]; sharedWith: string[] } {
  const workspace = workspaces.find((entry) => entry.file === file);
  const needs = workspace?.pipelines.find((entry) => entry.label === pipeline)?.needsAll ?? [];
  if (!workspace || needs.length === 0) return { needs, sharedWith: [] };
  const sharedWith = workspace.pipelines
    .filter((other) => other.label !== pipeline && !needs.includes(other.label) && other.status.running > 0)
    .filter((other) => other.needsAll.some((name) => needs.includes(name)))
    .map((other) => other.label);
  return { needs, sharedWith };
}

import { useEffect, useMemo, useRef, useState } from "react";

import { score } from "../../core/text/fuzzy.js";
import type { PipelineInfo, WorkspaceInfo } from "../protocol.js";
import { Icon, WorkspaceIcon } from "./icons.js";

export interface PaletteHit {
  workspace: WorkspaceInfo;
  pipeline?: PipelineInfo;
  score: number;
}

export function searchPalette(workspaces: WorkspaceInfo[], query: string): PaletteHit[] {
  const needle = query.trim().toLowerCase();
  const hits: PaletteHit[] = [];
  for (const workspace of workspaces) {
    const own = score(workspace.name, needle);
    if (own !== undefined && needle) hits.push({ workspace, score: own });
    for (const pipeline of workspace.pipelines) {
      const value = Math.max(score(pipeline.label, needle) ?? -Infinity, (score(`${workspace.name} › ${pipeline.label}`, needle) ?? -Infinity) - 1);
      if (value !== -Infinity) hits.push({ workspace, pipeline, score: value + 1 });
    }
  }
  return needle ? hits.sort((left, right) => right.score - left.score) : hits;
}

export function filterWorkspaces(workspaces: WorkspaceInfo[], query: string): WorkspaceInfo[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return workspaces;
  return workspaces
    .flatMap((workspace) => {
      const value = Math.max(score(workspace.name, needle) ?? -Infinity, ...workspace.pipelines.map((pipeline) => (score(pipeline.label, needle) ?? -Infinity) - 2));
      return value === -Infinity ? [] : [{ workspace, value }];
    })
    .sort((left, right) => right.value - left.value)
    .map((entry) => entry.workspace);
}

function stateOf(pipeline: PipelineInfo): { dot: string; text: string } {
  const { status } = pipeline;
  if (pipeline.waitingForTrust > 0) return { dot: "busy", text: "Needs trust" };
  if (status.failing > 0) return { dot: "bad", text: `${status.failing} failing` };
  if (status.total > 0 && status.running === status.total) return { dot: "good", text: "Up" };
  if (status.running > 0) return { dot: "busy", text: `${status.running} of ${status.total} up` };
  return { dot: "", text: "" };
}

export function Palette({ workspaces, close, run, open }: { workspaces: WorkspaceInfo[]; close: () => void; run: (hit: PaletteHit) => void; open: (hit: PaletteHit) => void }) {
  const [query, setQuery] = useState("");
  const [hot, setHot] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => searchPalette(workspaces, query).slice(0, 50), [workspaces, query]);

  useEffect(() => setHot(0), [query]);
  useEffect(() => {
    list.current?.querySelector(".palette-hit.hot")?.scrollIntoView({ block: "nearest" });
  }, [hot]);

  const choose = (hit: PaletteHit | undefined, page: boolean) => {
    if (!hit) return;
    close();
    if (page || !hit.pipeline) open(hit);
    else run(hit);
  };

  return (
    <div className="scrim palette-scrim" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Run a pipeline">
        <label className="palette-search">
          <Icon name="search" size={16} />
          <input
            autoFocus
            autoComplete="off"
            data-1p-ignore
            role="combobox"
            aria-expanded="true"
            placeholder="Run a pipeline… type part of its name, or its workspace's"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
                event.preventDefault();
                setHot((at) => Math.min(hits.length - 1, at + 1));
              } else if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
                event.preventDefault();
                setHot((at) => Math.max(0, at - 1));
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(hits[hot], event.shiftKey);
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close();
              }
            }}
          />
        </label>
        <div className="palette-list" ref={list} role="listbox">
          {hits.length === 0 ? <div className="palette-empty">Nothing matches "{query}".</div> : null}
          {hits.map((hit, at) => {
            const state = hit.pipeline ? stateOf(hit.pipeline) : undefined;
            return (
              <button
                key={`${hit.workspace.file}#${hit.pipeline?.label ?? ""}`}
                type="button"
                role="option"
                aria-selected={at === hot}
                className={`palette-hit ${at === hot ? "hot" : ""}`}
                onMouseMove={() => setHot(at)}
                onClick={(event) => choose(hit, event.shiftKey || !hit.pipeline)}
              >
                {hit.pipeline ? <Icon name="pipeline" className="secondary" /> : <WorkspaceIcon icon={hit.workspace.icon} />}
                <span className="palette-label">
                  {hit.pipeline ? (
                    <>
                      <span className="dimmed">{hit.workspace.name} › </span>
                      {hit.pipeline.label}
                    </>
                  ) : (
                    hit.workspace.name
                  )}
                </span>
                {state?.text ? (
                  <span className="palette-state">
                    <span className={`dot ${state.dot}`} />
                    {state.text}
                  </span>
                ) : null}
                <span className="palette-action">{hit.pipeline ? (at === hot ? "Run ↵" : "") : "Open"}</span>
              </button>
            );
          })}
        </div>
        <div className="palette-foot">
          <span>
            <kbd>↵</kbd> run
          </span>
          <span>
            <kbd>⇧ ↵</kbd> open its page
          </span>
          <span>
            <kbd>↑ ↓</kbd> move
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}

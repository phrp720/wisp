import { useEffect, useMemo, useRef, useState } from "react";

import type { HistoryRun, HistoryStepInfo, Snapshot } from "../protocol.js";
import type { Api } from "./api.js";
import type { Controls } from "./App.js";
import { duration, since, triggerWords, when } from "./format.js";
import { collapseRun, Graph, runKeys, Timeline, useExpanded } from "./graph.js";
import { Confirm, Empty } from "./ui.js";
import { Icon, type Status, StatusIcon } from "./icons.js";
import { LogView, useRunGraph } from "./running.js";

function runStatus(run: HistoryRun): Status {
  if (run.running) return "running";
  if (run.cancelled) return "cancelled";
  return run.ok ? "ok" : "failed";
}

function tookOf(run: HistoryRun): number {
  return Math.max(0, (run.running ? Date.now() : Date.parse(run.finishedAt)) - Date.parse(run.startedAt));
}

function stepStatus(step: HistoryStepInfo): Status {
  if (step.state === "running") return "running";
  if (step.state === "waiting") return "waiting";
  if (step.cancelled) return "cancelled";
  if (step.skipped) return "skipped";
  return step.ok ? "ok" : "failed";
}

type Grouping = "all" | "pipeline";
const GROUPING_KEY = "wisp-history-grouping";

export function kindOf(pipeline: string): "down" | "retry" | undefined {
  const found = / \((retry|down)\)$/.exec(pipeline);
  return found ? (found[1] as "down" | "retry") : undefined;
}

export function groupRuns(runs: HistoryRun[]): { key: string; pipeline: string; workspace: string; runs: HistoryRun[] }[] {
  const groups = new Map<string, { key: string; pipeline: string; workspace: string; runs: HistoryRun[] }>();
  for (const run of runs) {
    const pipeline = run.pipeline.replace(/ \((retry|down)\)$/, "");
    const key = `${run.workspace}#${pipeline}`;
    const group = groups.get(key) ?? { key, pipeline, workspace: run.workspaceName, runs: [] };
    group.runs.push(run);
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) => left.workspace.localeCompare(right.workspace) || left.pipeline.localeCompare(right.pipeline));
}

function RunRow({ run, on, choose, grouped }: { run: HistoryRun; on: boolean; choose: () => void; grouped: boolean }) {
  const kind = kindOf(run.pipeline);
  return (
    <button className={`history-row ${on ? "on" : ""}`} onClick={choose}>
      <StatusIcon status={runStatus(run)} />
      <span className="history-name" title={grouped ? undefined : run.workspaceName}>
        {grouped ? `#${run.number ?? "?"}` : run.pipeline.replace(/ \((retry|down)\)$/, "")}
        {!grouped && run.number ? <span className="dimmed"> #{run.number}</span> : null}
        {kind ? <span className="kind-tag">{kind}</span> : null}
        {run.agent ? (
          <span className="agent-mark" title={`Started by ${run.agent}`}>
            <Icon name="agent" size={12} />
          </span>
        ) : null}
      </span>
      <span className="meta">
        {run.running ? "running" : duration(tookOf(run))}
        <span className="when">{since(run.startedAt)}</span>
      </span>
    </button>
  );
}

export function HistoryView({ snapshot, api, controls, chosen, setChosen }: { snapshot: Snapshot; api: Api; controls: Controls; chosen: string | undefined; setChosen: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [grouping, setGrouping] = useState<Grouping>(() => (localStorage.getItem(GROUPING_KEY) === "pipeline" ? "pipeline" : "all"));
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const runs = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return snapshot.history;
    return snapshot.history.filter((run) => {
      const failedAt = run.steps.find((step) => !step.ok && !step.skipped);
      const text = [run.pipeline, `#${run.number ?? ""}`, run.workspaceName, run.ok ? "passed ok" : run.cancelled ? "cancelled" : "failed", failedAt?.label, run.git?.branch, run.agent, run.agent ? "agent" : "", triggerWords(run.trigger), run.id]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [snapshot.history, query]);
  const groups = useMemo(() => groupRuns(runs), [runs]);
  const run = runs.find((entry) => entry.id === chosen) ?? runs[0];
  const choose = (value: Grouping) => {
    setGrouping(value);
    localStorage.setItem(GROUPING_KEY, value);
  };
  const toggle = (key: string) => setFolded((prior) => (prior.has(key) ? new Set([...prior].filter((known) => known !== key)) : new Set([...prior, key])));
  const order = useMemo(() => (grouping === "all" ? runs : groups.flatMap((group) => (query !== "" || !folded.has(group.key) ? group.runs : []))), [grouping, runs, groups, folded, query]);

  useEffect(() => {
    const onMove = (event: Event) => {
      const by = (event as CustomEvent<number>).detail;
      const at = order.findIndex((entry) => entry.id === run?.id);
      const next = order[Math.max(0, Math.min(order.length - 1, at + by))];
      if (next) setChosen(next.id);
    };
    window.addEventListener("wisp-move", onMove);
    return () => window.removeEventListener("wisp-move", onMove);
  }, [order, run?.id, setChosen]);

  if (snapshot.history.length === 0) return <Empty icon="waiting" title="Nothing has run yet" text="Every run shows here, like a CI: what ran, what each step printed, and how long it took." />;

  return (
    <div className="split">
      <aside className="side">
        <div className="list-tools side-head">
          <label className="search">
            <Icon name="search" size={14} />
            <input autoComplete="off" data-1p-ignore placeholder="Filter" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="segmented" role="group" aria-label="Group runs">
            <button className={grouping === "all" ? "on" : ""} onClick={() => choose("all")}>
              All
            </button>
            <button className={grouping === "pipeline" ? "on" : ""} onClick={() => choose("pipeline")}>
              By pipeline
            </button>
          </div>
        </div>
        <div className="side-list">
        {grouping === "all"
          ? runs.map((entry) => <RunRow key={entry.id} run={entry} on={entry.id === run?.id} choose={() => setChosen(entry.id)} grouped={false} />)
          : groups.map((group) => {
              const open = query !== "" || !folded.has(group.key);
              const latest = group.runs[0] as HistoryRun;
              return (
                <div key={group.key}>
                  <button className="section" onClick={() => toggle(group.key)}>
                    <Icon name={open ? "open" : "closed"} size={14} className="chevron" />
                    <Icon name="pipeline" className="secondary" />
                    <span className="grow">
                      {group.pipeline}
                      <span className="dimmed"> {group.workspace}</span>
                    </span>
                    <span className="end">{group.runs.length}</span>
                    <StatusIcon status={runStatus(latest)} size={14} />
                  </button>
                  {open ? (
                    <div className="section-runs">
                      {group.runs.map((entry) => (
                        <RunRow key={entry.id} run={entry} on={entry.id === run?.id} choose={() => setChosen(entry.id)} grouped />
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
        {runs.length === 0 ? (
          <Empty compact icon="search" title="No runs match" text={`Nothing for "${query}". Try a pipeline, a step, failed, or a branch.`}>
            <button className="button" onClick={() => setQuery("")}>
              Clear the filter
            </button>
          </Empty>
        ) : null}
        </div>
      </aside>
      {run ? <RunDetail key={run.id} run={run} api={api} controls={controls} canEdit={snapshot.canEdit} /> : null}
    </div>
  );
}

function RunDetail({ run, api, controls, canEdit }: { run: HistoryRun; api: Api; controls: Controls; canEdit: boolean }) {
  const steps = useRunGraph(api, run.id, Boolean(run.running));
  const top = useMemo(() => collapseRun(steps, new Set()), [steps]);
  const every = useMemo(() => runKeys(steps), [steps]);
  const { expanded, toggle, all, setAll } = useExpanded(top, every);
  const [view, setView] = useState<"diagram" | "timeline">("diagram");
  const [removing, setRemoving] = useState(false);
  const nodes = useMemo(() => collapseRun(steps, expanded), [steps, expanded]);
  const rows = useRef(new Map<number, HTMLDivElement>());
  const firstFailed = run.steps.find((step) => !step.ok && !step.skipped && !step.cancelled && !step.state);
  const live = run.steps.find((step) => step.state === "running");
  const first = firstFailed ?? live ?? run.steps.find((step) => step.cancelled);
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set(first ? [first.index] : []));
  const [stepAt, setStepAt] = useState<number | undefined>(first?.index);
  const flip = (index: number) => {
    setStepAt(index);
    setOpen((prior) => (prior.has(index) ? new Set([...prior].filter((known) => known !== index)) : new Set([...prior, index])));
  };
  const pick = (index: number) => {
    setStepAt(index);
    setOpen((prior) => new Set([...prior, index]));
    window.setTimeout(() => rows.current.get(index)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50);
  };
  const took = Math.max(0, (run.running ? Date.now() : Date.parse(run.finishedAt)) - Date.parse(run.startedAt));
  const by = [run.agent ? `by ${run.agent}` : "", triggerWords(run.trigger) ? `from ${triggerWords(run.trigger)}` : ""].filter(Boolean).join(", ");
  const base = run.pipeline.replace(/ \((retry|down)\)$/, "");

  return (
    <section className="main detail scrolls">
      <div className="page-head">
        <div>
          <h1>
            <StatusIcon status={runStatus(run)} />
            {run.pipeline}
            {run.number ? <span className="dimmed">#{run.number}</span> : null}
          </h1>
          <div className="sub">
            {[run.workspaceName, when(run.startedAt), run.running ? "running" : duration(took), by, run.git ? `${run.git.branch} @ ${run.git.commit}` : ""].filter(Boolean).join(" · ")}
            {run.inputs
              ? ` · ${Object.entries(run.inputs)
                  .map(([name, value]) => `${name}=${value}`)
                  .join(" ")}`
              : ""}
          </div>
        </div>
        <div className="buttons">
          {run.running ? (
            <button className="button" onClick={() => controls.act({ kind: "cancel", history: run.id })}>
              <Icon name="stop" size={14} />
              Stop
            </button>
          ) : (
            <>
              {!run.ok ? (
                <button className="button" title="Runs again only the steps that failed, and the ones they kept from running" onClick={() => controls.run({ file: run.workspace, pipeline: base, retry: run.id })}>
                  <Icon name="restart" size={14} />
                  Retry what failed
                </button>
              ) : null}
              <button className="button" onClick={() => controls.run({ file: run.workspace, pipeline: base })}>
                <Icon name="run" size={14} />
                Run again
              </button>
              <button className="ghost" title={canEdit ? "Delete this run" : "Deleting runs needs wisp ui started from your terminal"} disabled={!canEdit} onClick={() => setRemoving(true)}>
                <Icon name="remove" />
              </button>
            </>
          )}
        </div>
      </div>
      <div className="segmented inline" role="group" aria-label="View">
        <button className={view === "diagram" ? "on" : ""} onClick={() => setView("diagram")}>
          Diagram
        </button>
        <button className={view === "timeline" ? "on" : ""} onClick={() => setView("timeline")}>
          Timeline
        </button>
      </div>
      {view === "diagram" ? (
        nodes.length > 0 ? (
          <Graph nodes={nodes} expanded={expanded} onToggle={toggle} all={all} onAll={every.length > 0 ? setAll : undefined} onSelect={(node) => node.steps?.[0] !== undefined && pick(node.steps[0])} selected={stepAt === undefined ? undefined : [stepAt]} />
        ) : null
      ) : (
        <Timeline
          steps={run.steps.map((entry) => ({ index: entry.index, label: entry.label, pipeline: entry.via ? entry.via.join(" › ") : entry.pipeline, offsetMs: entry.offsetMs, durationMs: entry.durationMs, status: stepStatus(entry) }))}
          running={Boolean(run.running)}
          started={run.startedAt}
          selected={stepAt}
          onSelect={pick}
        />
      )}
      <div className="job">
        {run.steps.map((entry) => {
          const shown = open.has(entry.index);
          return (
            <div
              key={entry.index}
              className={`job-step ${shown ? "open" : ""} ${entry.index === stepAt ? "on" : ""}`}
              ref={(element) => {
                if (element) rows.current.set(entry.index, element);
                else rows.current.delete(entry.index);
              }}
            >
              <button className="job-head" aria-expanded={shown} onClick={() => flip(entry.index)}>
                <Icon name={shown ? "open" : "closed"} size={14} className="chevron" />
                <StatusIcon status={stepStatus(entry)} />
                <span className="job-label">
                  {entry.pipeline ? <span className="dimmed">{entry.pipeline} / </span> : null}
                  {entry.label}
                  {entry.error ? <span className="job-error"> {entry.error}</span> : null}
                </span>
                <span className="end">{entry.state === "running" ? "running" : entry.state === "waiting" ? "waiting" : entry.skipped ? "skipped" : entry.durationMs > 0 ? duration(entry.durationMs) : ""}</span>
              </button>
              {shown ? (
                <div className="job-body">
                  {entry.hasLog ? (
                    <LogView api={api} query={{ history: run.id, step: String(entry.index) }} live={entry.state === "running"} inline />
                  ) : (
                    <div className="job-empty">{entry.state === "running" ? "Nothing printed yet." : entry.skipped ? "Skipped, so it printed nothing." : "Printed nothing."}</div>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {removing ? <Confirm title={`Delete ${run.pipeline} #${run.number ?? ""}?`} text="Its record and what its steps printed go for good." action="Delete" danger close={() => setRemoving(false)} confirm={() => controls.act({ kind: "edit", edit: { op: "history-forget", ids: [run.id] } })} /> : null}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";

import type { DryRunStep, GraphNode, HistoryRun, PipelineInfo, Snapshot, WorkspaceInfo } from "../protocol.js";
import type { Api } from "./api.js";
import type { Controls } from "./App.js";
import { Editor } from "./editor.js";
import { duration, runCommand, since } from "./format.js";
import { expandPlan, Graph, planKeys, plainLabel, toneOf, useExpanded } from "./graph.js";
import { Icon, kindIcon, type Status, StatusIcon } from "./icons.js";
import { CopyButton, Empty } from "./ui.js";

const RECENT = 20;

export function runsOf(history: HistoryRun[], workspace: string, label: string): HistoryRun[] {
  return history.filter((run) => run.workspace === workspace && run.pipeline.replace(/ \(retry\)$/, "") === label);
}

export function mostFailing(runs: HistoryRun[]): { label: string; failed: number; of: number } | undefined {
  const counts = new Map<string, number>();
  for (const run of runs) {
    for (const step of new Set(run.steps.filter((entry) => !entry.ok && !entry.skipped && !entry.cancelled && !entry.state).map((entry) => (entry.pipeline ? `${entry.pipeline} / ${entry.label}` : entry.label)))) {
      counts.set(step, (counts.get(step) ?? 0) + 1);
    }
  }
  const [label, failed] = [...counts.entries()].sort((left, right) => right[1] - left[1])[0] ?? [];
  return label && failed ? { label, failed, of: runs.length } : undefined;
}

function runStatus(run: HistoryRun): Status {
  if (run.running) return "running";
  if (run.cancelled) return "cancelled";
  return run.ok ? "ok" : "failed";
}

function took(run: HistoryRun): number {
  return Math.max(0, (run.running ? Date.now() : Date.parse(run.finishedAt)) - Date.parse(run.startedAt));
}

export function PipelinePage({
  snapshot,
  workspace,
  pipeline,
  api,
  controls,
  back,
  renamed,
  editing,
  setEditing,
}: {
  snapshot: Snapshot;
  workspace: WorkspaceInfo;
  pipeline: PipelineInfo;
  api: Api;
  controls: Controls;
  back: () => void;
  renamed: (label: string, editing?: boolean) => void;
  editing: boolean;
  setEditing: (on: boolean) => void;
}) {
  const [picked, setPicked] = useState<GraphNode>();
  const [dry, setDry] = useState<{ steps: DryRunStep[]; note?: string } | "running">();
  const graphs = useMemo(() => new Map(workspace.pipelines.map((entry) => [entry.label, entry.graph])), [workspace.pipelines]);
  const every = useMemo(() => planKeys(pipeline.graph, graphs), [pipeline.graph, graphs]);
  const { expanded, toggle, all, setAll } = useExpanded(pipeline.graph, every);
  const nodes = useMemo(() => expandPlan(pipeline.graph, graphs, expanded), [pipeline.graph, graphs, expanded]);

  const runs = useMemo(() => runsOf(snapshot.history, workspace.file, pipeline.label).slice(0, RECENT), [snapshot.history, workspace.file, pipeline.label]);
  const failing = useMemo(() => mostFailing(runs), [runs]);
  const up = pipeline.status.total > 0 && pipeline.status.running > 0;
  const blocked = pipeline.waitingForTrust > 0;
  const request = { file: workspace.file, pipeline: pipeline.label };
  const passed = runs.filter((run) => !run.running && run.ok).length;
  const finished = runs.filter((run) => !run.running && !run.cancelled);

  const dryRun = () => {
    setDry("running");
    controls.act({ kind: "dry-run", ...request }, (answer) => setDry(answer.dryRun ? { steps: answer.dryRun, ...(answer.message ? { note: answer.message } : {}) } : undefined));
  };

  return (
    <div className="page">
      <button className="link-button" onClick={back}>
        <Icon name="back" size={14} />
        {workspace.name}
      </button>
      <div className="page-head">
        <div className="head-text">
          <h1>
            <Icon name="pipeline" className="secondary" />
            {pipeline.label}
          </h1>
          <div className="sub inline-cell">
            <span className="mono" title="Works from any folder">{runCommand(workspace.name, pipeline.slug)}</span>
            <CopyButton text={runCommand(workspace.name, pipeline.slug)} title="Copy the command" />
            {pipeline.notes ? <span>{pipeline.notes}</span> : null}
          </div>
        </div>
        <div className="buttons">
          <button className="button primary" disabled={blocked} title={blocked ? "Needs wisp trust first" : ""} onClick={() => controls.run(request)}>
            <Icon name="run" size={14} />
            Run
          </button>
          {up ? (
            <>
              <button className="button" disabled={blocked} onClick={() => controls.run({ ...request, restart: true })}>
                <Icon name="restart" size={14} />
                Restart
              </button>
              <button className="button" onClick={() => controls.stopPipeline(workspace.file, pipeline.label)}>
                <Icon name="stop" size={14} />
                Stop
              </button>
            </>
          ) : null}
          <button className="button" onClick={dryRun} title="What it would do, and where, without doing it">
            <Icon name="preview" size={14} />
            Dry run
          </button>
          <button className={`button ${editing ? "on" : ""}`} disabled={!snapshot.canEdit} title={snapshot.canEdit ? "" : snapshot.editNote ?? ""} onClick={() => setEditing(!editing)}>
            <Icon name="edit" size={14} />
            {editing ? "Done" : "Edit"}
          </button>
        </div>
      </div>

      {editing ? (
        <Editor api={api} controls={controls} file={workspace.file} label={pipeline.label} renamed={renamed} deleted={back} usedBy={workspace.pipelines.filter((other) => other.needs.includes(pipeline.label)).map((other) => other.label)} />
      ) : (
        <>
          <section className="block">
            <div className="section-title">What it does {expanded.size === 0 && pipeline.needs.length > 0 ? <span className="dimmed">· open a pipeline with its arrow to see its steps</span> : null}</div>
            {nodes.length > 0 ? (
              <Graph plan nodes={nodes} onSelect={setPicked} onToggle={toggle} expanded={expanded} all={all} onAll={every.length > 0 ? setAll : undefined} selected={picked?.steps} />
            ) : (
              <Empty compact icon="pipeline" title="No steps yet" text="Add what it should start, what to wait for, and what to open.">
                {snapshot.canEdit ? (
                  <button className="button primary" onClick={() => setEditing(true)}>
                    <Icon name="add" size={14} />
                    Add steps
                  </button>
                ) : null}
              </Empty>
            )}
            {picked ? <StepFacts node={picked} close={() => setPicked(undefined)} /> : null}
          </section>

          {pipeline.inputs && pipeline.inputs.length > 0 ? (
            <section className="block">
              <div className="section-title">Inputs</div>
              <div className="input-list">
                {pipeline.inputs.map((input) => (
                  <div key={input.name} className="input-row">
                    <span className="mono input-name">{input.name}</span>
                    <span className="input-ask" title={input.ask}>
                      {input.ask}
                      {input.from ? <span className="dimmed"> · for {input.from}</span> : null}
                    </span>
                    <span className="input-values">
                      {input.choices
                        ? input.choices.map((choice) => (
                            <span key={choice} className={`input-choice ${choice === input.default ? "on" : ""}`} title={choice === input.default ? "the default" : undefined}>
                              {choice}
                            </span>
                          ))
                        : input.default !== undefined
                          ? <span className="dimmed">{input.default === "" ? "empty by default" : `default ${input.default}`}</span>
                          : <span className="dimmed">asked every time</span>}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {dry ? (
            <section className="block">
              <div className="section-head">
                <div className="section-title">Dry run: what would happen</div>
                <button className="ghost" title="Close" onClick={() => setDry(undefined)}>
                  <Icon name="failed" size={14} />
                </button>
              </div>
              {dry === "running" ? (
                <div className="secondary">Working it out</div>
              ) : (
                <div className="steps static">
                  {dry.note ? <div className="step-note">{dry.note}</div> : null}
                  {dry.steps.map((step, at) => (
                    <div key={at} className="step">
                      <Icon name={kindIcon(step.kind)} className="secondary" />
                      <span>
                        {step.label}
                        {step.value && step.value !== step.label ? <span className="mono dimmed"> {step.value}</span> : null}
                      </span>
                      <span className="end">{step.skipped ? "skipped" : step.error ?? step.note ?? ""}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          <section className="block">
            <div className="section-title">Recent runs</div>
            {runs.length === 0 ? (
              <Empty compact icon="waiting" title="Not run yet" text="Its runs, how often they pass and how long they take show here after the first one.">
                {pipeline.steps > 0 ? (
                  <button className="button" disabled={blocked} onClick={() => controls.run(request)}>
                    <Icon name="run" size={14} />
                    Run it
                  </button>
                ) : null}
              </Empty>
            ) : (
              <>
                <div className="run-strip">
                  {[...runs].reverse().map((run) => (
                    <button key={run.id} className={`strip-cell ${runStatus(run)}`} title={`#${run.number ?? "?"} · ${runStatus(run) === "ok" ? "passed" : runStatus(run)} · ${since(run.startedAt)}`} onClick={() => controls.openRun(run.id)}>
                      <StatusIcon status={runStatus(run)} size={14} />
                    </button>
                  ))}
                </div>
                <div className="stats">
                  <span>
                    <strong>{finished.length > 0 ? Math.round((passed / finished.length) * 100) : 0}%</strong> passed, of the last {runs.length}
                  </span>
                  {finished.length > 0 ? (
                    <span>
                      <strong>{duration([...finished.map(took)].sort((left, right) => left - right)[Math.floor(finished.length / 2)] ?? 0)}</strong> typical run
                    </span>
                  ) : null}
                  {failing ? (
                    <span className="status-failed-soft">
                      <Icon name="warning" size={14} />
                      {failing.label} failed in {failing.failed} of {failing.of}
                    </span>
                  ) : null}
                </div>
                <DurationChart runs={runs} open={controls.openRun} />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function StepFacts({ node, close }: { node: GraphNode; close: () => void }) {
  return (
    <div className="facts-card">
      <div className="facts-head">
        {node.state === "running" ? (
          <span className="dot-cell">
            <span className="dot good" />
          </span>
        ) : (
          <StatusIcon status={toneOf(node)} />
        )}
        <Icon name={kindIcon(node.kind)} className="secondary" />
        <strong>{plainLabel(node.label)}</strong>
        <button className="ghost small" title="Close" onClick={close}>
          <Icon name="failed" size={14} />
        </button>
      </div>
      <table className="facts-table">
        <tbody>
          {node.kind ? (
            <tr>
              <td>Kind</td>
              <td>{node.kind === "command" ? "a command" : node.kind === "compose" ? "Docker services" : node.kind}</td>
            </tr>
          ) : null}
          {node.value && node.value !== plainLabel(node.label) ? (
            <tr>
              <td>{node.kind === "command" ? "Runs" : "What"}</td>
              <td className="mono inline-cell">
                {node.value}
                <CopyButton text={node.value} />
              </td>
            </tr>
          ) : null}
          {node.group ? (
            <tr>
              <td>Inside</td>
              <td>{node.group}</td>
            </tr>
          ) : null}
          {node.detail ? (
            <tr>
              <td>Now</td>
              <td>{node.detail}</td>
            </tr>
          ) : null}
          <tr>
            <td>State</td>
            <td>{node.state === "running" ? "up" : node.state === "waiting" ? "not running" : node.skipped ? "skipped last time" : node.ok ? "worked last time" : "failed last time"}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const NICE = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600].map((seconds) => seconds * 1000);

export function tickLabel(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}

export function chartTicks(longest: number, count = 3): number[] {
  const want = Math.max(1, longest) / count;
  const step = NICE.find((candidate) => candidate >= want) ?? Math.ceil(want / 3_600_000) * 3_600_000;
  const top = Math.max(step, Math.ceil(longest / step) * step);
  const ticks: number[] = [];
  for (let at = step; at <= top; at += step) ticks.push(at);
  return ticks;
}

function DurationChart({ runs, open }: { runs: HistoryRun[]; open: (id: string) => void }) {
  const [hover, setHover] = useState<number>();
  const [width, setWidth] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const watch = new ResizeObserver(() => setWidth(element.clientWidth));
    watch.observe(element);
    setWidth(element.clientWidth);
    return () => watch.disconnect();
  }, []);
  const shown = [...runs].reverse().filter((run) => !run.running);
  if (shown.length < 2) return null;
  const longest = Math.max(1, ...shown.map(took));
  const ticks = chartTicks(longest);
  const top = ticks.at(-1) as number;
  const height = 140;
  const gutter = 44;
  const plot = Math.max(0, width - gutter);
  const slot = shown.length > 0 ? plot / shown.length : 0;
  const bar = Math.max(4, Math.min(28, slot - 4));
  const y = (ms: number) => height - (ms / top) * height;
  const tip = hover === undefined ? undefined : shown[hover];
  return (
    <div className="chart">
      <div className="chart-title">Run time</div>
      <div className="chart-frame" ref={frame}>
        {width > 0 ? (
          <svg width={width} height={height + 20} overflow="visible" role="img" aria-label="How long each recent run took">
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={gutter} x2={width} y1={y(tick)} y2={y(tick)} className="chart-grid" />
                <text x={gutter - 8} y={y(tick) + 3} className="chart-label" textAnchor="end">
                  {tickLabel(tick)}
                </text>
              </g>
            ))}
            <line x1={gutter} x2={width} y1={height} y2={height} className="chart-axis" />
            {shown.map((run, at) => {
              const size = Math.max(2, (took(run) / top) * height);
              const x = gutter + at * slot + (slot - bar) / 2;
              const failed = !run.ok && !run.cancelled;
              const round = Math.min(4, bar / 2, size);
              return (
                <g key={run.id} onMouseEnter={() => setHover(at)} onMouseLeave={() => setHover(undefined)} onClick={() => open(run.id)} className="chart-hit">
                  <rect x={gutter + at * slot} y={0} width={slot} height={height} fill="transparent" />
                  <path d={`M ${x} ${height} V ${height - size + round} Q ${x} ${height - size} ${x + round} ${height - size} H ${x + bar - round} Q ${x + bar} ${height - size} ${x + bar} ${height - size + round} V ${height} Z`} className={`chart-bar ${failed ? "failed" : ""} ${hover === at ? "hot" : ""}`} />
                  <text x={x + bar / 2} y={height + 14} className="chart-label" textAnchor="middle">
                    {run.number ?? ""}
                  </text>
                </g>
              );
            })}
          </svg>
        ) : null}
        {tip && hover !== undefined ? (
          <div className="chart-tip" style={{ left: Math.max(0, Math.min(width - 170, gutter + hover * slot)) }}>
            <StatusIcon status={runStatus(tip)} size={12} />#{tip.number} · {duration(took(tip))} · {since(tip.startedAt)}
          </div>
        ) : null}
      </div>
    </div>
  );
}

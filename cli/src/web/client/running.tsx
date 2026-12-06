import { useEffect, useMemo, useRef, useState } from "react";

import type { GraphNode, RunningRow, Snapshot } from "../protocol.js";
import { AnsiLine, plain } from "./ansi.js";
import type { Api } from "./api.js";
import type { Controls } from "./App.js";
import { duration, tildify, upFor, when } from "./format.js";
import { collapseRun, Graph, runKeys, useExpanded } from "./graph.js";
import { agentIcon, Icon, type Status, StatusIcon } from "./icons.js";
import { Empty, RevealButton } from "./ui.js";
import { type Starter, startedBy, WhoPicker, whoChoices } from "./who.js";

export function starters(rows: RunningRow[]): Starter[] {
  let owner: Starter = {};
  return rows.map((row) => {
    if (row.kind === "group") {
      owner = { agent: row.agent, session: row.session };
      return owner;
    }
    return row.kind === "process" ? { agent: row.agent, session: row.session, startedAt: row.startedAt } : owner;
  });
}

export function childrenOf(rows: RunningRow[], at: number): number {
  const depth = rows[at]?.depth ?? 0;
  let count = 0;
  while (at + count + 1 < rows.length && (rows[at + count + 1] as RunningRow).depth > depth) count += 1;
  return count;
}

export function foldRows(rows: RunningRow[], folded: ReadonlySet<string>): { shown: { row: RunningRow; at: number }[]; hidden: Map<string, number> } {
  const shown: { row: RunningRow; at: number }[] = [];
  const hidden = new Map<string, number>();
  for (let at = 0; at < rows.length; at += 1) {
    const row = rows[at] as RunningRow;
    shown.push({ row, at });
    const under = folded.has(row.key) ? childrenOf(rows, at) : 0;
    if (under > 0) {
      hidden.set(row.key, under);
      at += under;
    }
  }
  return { shown, hidden };
}

export type GuideCell = "line" | "tee" | "elbow" | "space";

export function guideCells(guides: string): GuideCell[] {
  const cells: GuideCell[] = [];
  for (let at = 0; at < guides.length; at += 2) {
    const char = guides[at];
    cells.push(char === "│" || char === "|" ? "line" : char === "├" ? "tee" : char === "└" || char === "`" ? "elbow" : "space");
  }
  return cells;
}

export function RunningView({ snapshot, api, controls, showStopped, setShowStopped, who, setWho }: { snapshot: Snapshot; api: Api; controls: Controls; showStopped: boolean; setShowStopped: (on: boolean) => void; who: string; setWho: (who: string) => void }) {
  const rows = snapshot.running;
  const owners = useMemo(() => starters(rows), [rows]);
  const choices = useMemo(() => whoChoices(rows.flatMap((row, at) => (row.kind === "process" ? [owners[at] as Starter] : []))), [rows, owners]);
  const [selected, setSelected] = useState<string | undefined>();
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0 && !who) return rows;
    const text = (row: RunningRow) =>
      (row.kind === "group" ? [row.title, row.workspaceName, row.agent] : row.kind === "process" ? [row.label, row.command, row.agent] : row.kind === "container" ? [row.service, row.name, row.image] : [row.label])
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
    const keep = new Set<number>();
    rows.forEach((row, at) => {
      if (!words.every((word) => text(row).includes(word)) || !startedBy(who, owners[at] as Starter)) return;
      keep.add(at);
      let depth = row.depth;
      for (let above = at - 1; above >= 0 && depth > 0; above -= 1) {
        if ((rows[above] as RunningRow).depth < depth) {
          keep.add(above);
          depth = (rows[above] as RunningRow).depth;
        }
      }
      if (row.kind === "group") for (let below = 1; below <= childrenOf(rows, at); below += 1) if (rows[at + below]?.kind !== "process" || startedBy(who, owners[at + below] as Starter)) keep.add(at + below);
    });
    return rows.filter((_row, at) => keep.has(at));
  }, [rows, query, who, owners]);
  const theirs = who && who !== "you" ? filtered.filter((row): row is Extract<RunningRow, { kind: "process" }> => row.kind === "process" && row.alive && startedBy(who, row)) : [];

  const { shown, hidden } = useMemo(() => foldRows(filtered, query ? new Set() : folded), [filtered, folded, query]);
  const current = rows.find((row) => row.key === selected) ?? shown.find(({ row }) => row.kind === "process" || row.kind === "container")?.row ?? shown[0]?.row;
  const toggle = (key: string) => setFolded((prior) => (prior.has(key) ? new Set([...prior].filter((known) => known !== key)) : new Set([...prior, key])));

  useEffect(() => {
    const onMove = (event: Event) => {
      const by = (event as CustomEvent<number>).detail;
      const at = shown.findIndex(({ row }) => row.key === current?.key);
      const next = shown[Math.max(0, Math.min(shown.length - 1, at + by))];
      if (next) setSelected(next.row.key);
    };
    window.addEventListener("wisp-move", onMove);
    return () => window.removeEventListener("wisp-move", onMove);
  }, [shown, current?.key]);

  useEffect(() => {
    const onAct = (event: Event) => {
      const want = (event as CustomEvent<"stop" | "restart">).detail;
      if (!current) return;
      const acts = actionsFor(current);
      const act = want === "stop" ? acts.find((entry) => entry === "stop" || entry === "stop-run") : acts.find((entry) => entry === "restart" || entry === "start");
      if (act) perform(current, act, controls);
      else controls.say(`Nothing to ${want} there`);
    };
    window.addEventListener("wisp-act", onAct);
    return () => window.removeEventListener("wisp-act", onAct);
  }, [current, controls]);

  if (rows.length === 0 && !showStopped) {
    return (
      <Empty
        icon="run"
        title="Nothing is running"
        text={
          <>
            Run a pipeline from Pipelines, or with <code>wisp run</code>. What it starts shows here, live.
          </>
        }
      >
        <button className="button" onClick={() => setShowStopped(true)}>
          Show what stopped
        </button>
      </Empty>
    );
  }

  return (
    <div className="split wide">
      <aside className="side">
        <div className="side-head">
          <label className="search">
            <Icon name="search" size={14} />
            <input autoComplete="off" data-1p-ignore placeholder="Filter" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <WhoPicker choices={choices} value={who} change={setWho} />
          <label className="check side-check" title="o">
            <input type="checkbox" checked={showStopped} onChange={(event) => setShowStopped(event.target.checked)} />
            Show stopped
          </label>
          {theirs.length > 0 ? (
            <button className="button small-button" title="Stop every command it started that is still running" onClick={() => controls.act({ kind: "stop-runs", ids: theirs.map((row) => row.id) })}>
              <Icon name="stop" size={14} />
              Stop all {theirs.length}
            </button>
          ) : null}
        </div>
        <div className="side-list">
        {shown.map(({ row }) => {
          const kids = childrenOf(filtered, filtered.indexOf(row));
          const foldable = row.kind === "group" || (row.kind === "step" && row.isPipeline);
          const canFold = foldable && (kids > 0 || hidden.has(row.key));
          return (
            <div key={row.key} className={`tree-row kind-${row.kind} ${row.key === current?.key ? "on" : ""}`} onClick={() => setSelected(row.key)}>
              <span className="guides">
                {guideCells(row.guides).map((cell, at) => (
                  <span key={at} className={`guide ${cell}`} />
                ))}
              </span>
              {foldable ? (
                <button
                  className={`fold ${canFold ? "" : "blank"}`}
                  aria-label={hidden.has(row.key) ? "Open" : "Close"}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (canFold) toggle(row.key);
                  }}
                >
                  {canFold ? <Icon name={hidden.has(row.key) ? "closed" : "open"} size={14} /> : null}
                </button>
              ) : null}
              <RowIcon row={row} />
              <RowLabel row={row} />
              {hidden.has(row.key) ? <span className="dimmed">{hidden.get(row.key)} more</span> : null}
              <span className="end">
                <span className="row-state">
                  <RowState row={row} />
                </span>
                <RowActions row={row} controls={controls} small />
              </span>
            </div>
          );
        })}
          {shown.length === 0 ? (
            <Empty compact icon="search" title="Nothing matches" text={query ? `Nothing running matches "${query}".` : who ? "Nothing they started is running." : "Nothing stopped is left to show."}>
              {query || who ? (
                <button
                  className="button"
                  onClick={() => {
                    setQuery("");
                    setWho("");
                  }}
                >
                  Clear the filter
                </button>
              ) : null}
            </Empty>
          ) : null}
        </div>
      </aside>
      {current ? <Detail key={current.key} row={current} rows={rows} api={api} controls={controls} /> : null}
    </div>
  );
}

function liveDot(row: RunningRow): string {
  if (row.kind === "process") return row.waiting ? "busy" : row.alive ? "good" : row.exitCode ? "bad" : "";
  if (row.kind === "container") return row.mood.tone === "off" ? "" : row.mood.tone;
  return "";
}

function Dot({ row }: { row: RunningRow }) {
  return (
    <span className="dot-cell">
      <span className={`dot ${liveDot(row)}`} />
    </span>
  );
}

function RowIcon({ row }: { row: RunningRow }) {
  if (row.kind === "group") return <Icon name={row.agent && !row.pipeline ? agentIcon(row.agent) : "pipeline"} className="secondary" />;
  if (row.kind === "step") return row.isPipeline ? <Icon name="pipeline" className="secondary" /> : <StatusIcon status={row.state as Status} />;
  return <Dot row={row} />;
}

function RowLabel({ row }: { row: RunningRow }) {
  if (row.kind === "group") {
    return (
      <span className="grow">
        {row.title}
        {row.number ? <span className="dimmed"> #{row.number}</span> : null}
        {row.agent && row.pipeline ? (
          <span className="tag agent-tag">
            <Icon name={agentIcon(row.agent)} size={12} />
            {row.agent}
          </span>
        ) : null}
      </span>
    );
  }
  if (row.kind === "step") return <span className="grow">{row.label}</span>;
  return <span className="grow">{row.kind === "process" ? row.label : row.service}</span>;
}

function RowState({ row }: { row: RunningRow }) {
  if (row.kind === "group") {
    const { up, bad, total } = row.tally;
    if (bad > 0) return <span className="status-failed">{bad} failing</span>;
    if (total === 0) return null;
    if (up === total) return <>Up</>;
    return up > 0 ? <>{`${up} of ${total} up`}</> : <>Stopped</>;
  }
  if (row.kind === "step") {
    if (row.isPipeline) return <StatusIcon status={row.state as Status} size={14} />;
    if (row.state === "running") return <>Running</>;
    if (row.state === "waiting") return <>Waiting</>;
    if (row.state === "failed") return <span className="status-failed">Failed</span>;
    return row.durationMs >= 1000 ? <>{duration(row.durationMs)}</> : null;
  }
  if (row.kind === "process") return row.waiting ? <span className="warning">Waiting for input</span> : <>{row.alive ? upFor(row.startedAt) : "Stopped"}</>;
  return <span className={row.mood.tone === "bad" ? "status-failed" : ""}>{row.mood.word}</span>;
}

export type RowAct = "restart" | "stop" | "start" | "stop-run";

export function actionsFor(row: RunningRow): RowAct[] {
  if (row.kind === "group") return row.pipeline && row.workspace ? ["restart", "stop"] : [];
  if (row.kind === "step") {
    if (row.isPipeline && row.target) return ["restart", "stop"];
    return row.state === "running" ? ["stop-run"] : [];
  }
  if (row.kind === "process") return row.alive ? ["restart", "stop"] : ["restart"];
  return row.state === "running" ? ["restart", "stop"] : ["start"];
}

const ACT_TITLE: Record<RowAct, string> = { restart: "Restart", stop: "Stop", start: "Start", "stop-run": "Stop the run" };

export function perform(row: RunningRow, act: RowAct, controls: Controls): void {
  if (row.kind === "group" && row.workspace && row.pipeline) {
    if (act === "restart") return controls.run({ file: row.workspace, pipeline: row.pipeline, restart: true });
    if (act === "stop") return controls.stopPipeline(row.workspace, row.pipeline);
  }
  if (row.kind === "step") {
    if (row.target && act === "restart") return controls.run({ file: row.target.file, pipeline: row.target.pipeline, restart: true });
    if (row.target && act === "stop") return controls.stopPipeline(row.target.file, row.target.pipeline);
    if (act === "stop-run") return controls.act({ kind: "cancel", history: row.history });
  }
  if (row.kind === "process" && (act === "restart" || act === "stop")) return controls.act({ kind: "process", id: row.id, action: act });
  if (row.kind === "container" && act !== "stop-run") return controls.act({ kind: "container", name: row.name, action: act });
}

function titleOf(row: RunningRow, act: RowAct): string {
  if (row.kind === "process" && !row.alive && act === "restart") return "Start again";
  return ACT_TITLE[act];
}

function iconOf(act: RowAct): "restart" | "stop" | "run" {
  return act === "restart" ? "restart" : act === "start" ? "run" : "stop";
}

export function RowActions({ row, controls, small = false }: { row: RunningRow; controls: Controls; small?: boolean }) {
  const acts = actionsFor(row);
  if (acts.length === 0) return null;
  return (
    <span className={small ? "row-actions" : "buttons"} onClick={(event) => event.stopPropagation()}>
      {acts.map((act) =>
        small ? (
          <button key={act} className="ghost small" title={titleOf(row, act)} aria-label={titleOf(row, act)} onClick={() => perform(row, act, controls)}>
            <Icon name={iconOf(act)} size={14} />
          </button>
        ) : (
          <button key={act} className="button" onClick={() => perform(row, act, controls)}>
            <Icon name={iconOf(act)} size={14} />
            {titleOf(row, act)}
          </button>
        ),
      )}
    </span>
  );
}

function Detail({ row, rows, api, controls }: { row: RunningRow; rows: RunningRow[]; api: Api; controls: Controls }) {
  const [view, setView] = useState<"logs" | "info">("logs");
  const query: Record<string, string> | undefined =
    row.kind === "process" ? { run: row.id } : row.kind === "container" ? { container: row.name } : row.kind === "step" && row.hasLog && !row.isPipeline ? { history: row.history, step: String(row.index) } : undefined;
  const live = row.kind === "process" ? row.alive : row.kind === "container" ? true : row.kind === "step" ? row.state === "running" : false;
  const title = row.kind === "group" ? row.title : row.kind === "process" ? row.label : row.kind === "container" ? row.service : row.label;
  const sub = row.kind === "process" ? row.command : row.kind === "container" ? row.image : row.kind === "group" ? row.workspaceName : "";

  return (
    <section className="main detail">
      <div className="page-head">
        <div className="head-text">
          <h1>
            <RowIcon row={row} />
            {title}
            {row.kind === "group" && row.number ? <span className="dimmed">#{row.number}</span> : null}
          </h1>
          {sub ? <div className={`sub ${row.kind === "process" ? "mono" : ""}`}>{sub}</div> : null}
        </div>
        <RowActions row={row} controls={controls} />
      </div>
      {row.kind === "process" || row.kind === "container" ? (
        <div className="subtabs">
          <button className={view === "logs" ? "on" : ""} onClick={() => setView("logs")}>
            Logs
          </button>
          <button className={view === "info" ? "on" : ""} onClick={() => setView("info")}>
            Info
          </button>
        </div>
      ) : null}
      {view === "info" && (row.kind === "process" || row.kind === "container") ? (
        <Info row={row} controls={controls} />
      ) : row.kind === "group" || (row.kind === "step" && row.isPipeline) ? (
        <GroupSummary row={row} rows={rows} api={api} controls={controls} />
      ) : query ? (
        <LogView api={api} query={query} live={live} />
      ) : (
        <div className="empty small">Nothing printed.</div>
      )}
    </section>
  );
}

export function useRunGraph(api: Api, history: string | undefined, live: boolean): GraphNode[] {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  useEffect(() => {
    if (!history) return setNodes([]);
    let alive = true;
    const read = () =>
      void api
        .graph(history)
        .then((found) => alive && setNodes(found))
        .catch(() => undefined);
    read();
    const timer = live ? window.setInterval(read, 1000) : undefined;
    return () => {
      alive = false;
      if (timer) window.clearInterval(timer);
    };
  }, [api, history, live]);
  return nodes;
}

export function scopeRun(steps: GraphNode[], via: string[] | undefined): GraphNode[] {
  if (!via || via.length === 0) return steps;
  const kept = steps.flatMap((step, at) => (via.every((name, level) => step.path?.[level] === name) ? [at] : []));
  const indexOf = new Map(kept.map((at, index) => [at, index]));
  return kept.map((at) => {
    const step = steps[at] as GraphNode;
    const path = (step.path ?? []).slice(via.length);
    const { path: _path, ...rest } = step;
    return { ...rest, ...(path.length > 0 ? { path } : {}), after: step.after.flatMap((dep) => (indexOf.has(dep) ? [indexOf.get(dep) as number] : [])) };
  });
}

function GroupSummary({ row, rows, api, controls }: { row: Extract<RunningRow, { kind: "group" | "step" }>; rows: RunningRow[]; api: Api; controls: Controls }) {
  const open = controls.openRun;
  const at = rows.indexOf(row);
  const members = rows.slice(at + 1, at + 1 + childrenOf(rows, at));
  const things = members.filter((member) => member.kind === "process" || member.kind === "container");
  const running = row.kind === "step" ? row.state === "running" || row.state === "waiting" : members.some((member) => member.kind === "step" && (member.state === "running" || member.state === "waiting"));
  const whole = useRunGraph(api, row.history, running);
  const via = row.kind === "step" ? row.via : undefined;
  const steps = useMemo(() => scopeRun(whole, via), [whole, via?.join("\u0000")]);
  const top = useMemo(() => collapseRun(steps, new Set()), [steps]);
  const every = useMemo(() => runKeys(steps), [steps]);
  const { expanded, toggle, all, setAll } = useExpanded(top, every);
  const nodes = useMemo(() => collapseRun(steps, expanded), [steps, expanded]);
  return (
    <div className="stack">
      {nodes.length > 0 ? (
        <div>
          <div className="section-title">{row.kind === "step" ? "Its steps" : row.number ? `Run #${row.number}` : "Last run"}</div>
          <Graph nodes={nodes} expanded={expanded} onToggle={toggle} all={all} onAll={every.length > 0 ? setAll : undefined} onSelect={(node) => node.steps?.length && row.history && open(row.history)} />
        </div>
      ) : null}
      {things.length > 0 ? (
        <div>
          <div className="section-title">{things.some((member) => (member.kind === "process" ? !member.alive : member.state !== "running")) ? "What it started" : "Running"}</div>
          <table className="facts-table">
            <tbody>
              {things.map((member) => (
                <tr key={member.key}>
                  <td className="inline-cell">
                    <Dot row={member} />
                    {member.kind === "process" ? member.label : member.kind === "container" ? member.service : ""}
                  </td>
                  <td className="mono secondary">{member.kind === "process" ? member.command : member.kind === "container" ? member.image : ""}</td>
                  <td className="secondary right">
                    <RowState row={member} />
                  </td>
                  <td className="right actions-cell">
                    <RowActions row={member} controls={controls} small />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="secondary">Nothing of it is running.</div>
      )}
    </div>
  );
}

function Info({ row, controls }: { row: Extract<RunningRow, { kind: "process" | "container" }>; controls: Controls }) {
  const facts: [string, string][] =
    row.kind === "process"
      ? [
          ["Command", row.command],
          ["Folder", row.cwd ? tildify(row.cwd) : ""],
          ["Started", `${when(row.startedAt)}${row.agent ? `, by ${row.agent}` : ""}`],
          ["Runs in", row.where],
          ["Pipeline", row.pipeline ?? "None"],
          ["Workspace", row.workspaceName],
          ["Id", row.id],
        ]
      : [
          ["Image", row.image],
          ["Container", row.name],
          ["State", row.status],
          ["Ports", row.ports.join(", ")],
        ];
  return (
    <table className="facts-table">
      <tbody>
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              <td className="mono">
                {label === "Folder" && row.kind === "process" && row.cwd ? (
                  <span className="value-tool">
                    {value}
                    <RevealButton path={row.cwd} act={controls.act} />
                  </span>
                ) : (
                  value
                )}
              </td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}

export function LogView({ api, query, live, inline = false }: { api: Api; query: Record<string, string>; live: boolean; inline?: boolean }) {
  const [text, setText] = useState<string>();
  const [filter, setFilter] = useState("");
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const id = JSON.stringify(query);

  useEffect(() => {
    let alive = true;
    const read = () =>
      void api
        .log(query)
        .then((value) => alive && setText(value))
        .catch(() => alive && setText(""));
    read();
    const timer = live ? window.setInterval(read, 1000) : undefined;
    return () => {
      alive = false;
      if (timer) window.clearInterval(timer);
    };
  }, [api, id, live]);

  const lines = useMemo(() => {
    const all = (text ?? "").replace(/\n$/, "").split("\n").map((line, at) => ({ line, number: at + 1 }));
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length === 0 ? all : all.filter(({ line }) => words.every((word) => plain(line).toLowerCase().includes(word)));
  }, [text, filter]);

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, follow]);

  if (inline && !live && text !== undefined && text.trim() === "") return <div className="job-empty">Printed nothing.</div>;

  return (
    <div className={`log-wrap ${inline ? "inline" : ""}`}>
      <div className="log-bar">
        <label className="search">
          <Icon name="search" size={14} />
          <input autoComplete="off" data-1p-ignore placeholder="Filter lines" value={filter} onChange={(event) => setFilter(event.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={follow} onChange={(event) => setFollow(event.target.checked)} />
          Follow
        </label>
      </div>
      <div
        className="log"
        ref={box}
        onScroll={(event) => {
          const element = event.currentTarget;
          const atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
          if (atEnd !== follow) setFollow(atEnd);
        }}
      >
        {text === undefined ? (
          <div className="dimmed">Reading</div>
        ) : text.trim() === "" ? (
          <div className="dimmed">{live ? "Nothing printed yet." : "Printed nothing."}</div>
        ) : (
          lines.map(({ line, number }) => (
            <div key={number} className="line">
              {inline ? <span className="line-number">{number}</span> : null}
              <span className="line-text">
                <AnsiLine line={line} />
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { layerDag, reduceDeps } from "../../tui/components/dag.js";
import type { GraphNode } from "../protocol.js";
import { duration } from "./format.js";
import { Icon, kindIcon, type Status, StatusIcon } from "./icons.js";
import { Empty } from "./ui.js";

export const PIPELINE_MARK = /^⚡\s*/;
const SEPARATOR = " › ";

export function useTick(ms = 120): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), ms);
    return () => window.clearInterval(timer);
  }, [ms]);
  return tick;
}

interface Edge {
  from: number;
  to: number;
  path: string;
}

export function columnsOf(nodes: GraphNode[]): number[][] {
  const layer = layerDag(nodes.map((node) => ({ mark: "", label: node.label, after: node.after })));
  const columns: number[][] = [];
  layer.forEach((at, index) => {
    (columns[at] ??= []).push(index);
  });
  return columns.filter(Boolean);
}

export function toneOf(node: GraphNode): Status {
  if (node.state === "running") return "running";
  if (node.state === "waiting") return "waiting";
  if (node.cancelled) return "cancelled";
  if (node.skipped) return "skipped";
  return node.ok ? "ok" : "failed";
}

export function plainLabel(label: string): string {
  return label.replace(PIPELINE_MARK, "");
}

export const OPEN_BY_DEFAULT = 3;
export const ZOOM_MIN = 0.3;
export const ZOOM_MAX = 2;
const ZOOM_STEP = 1.2;

export function fitScale(natural: number, room: number): number {
  if (natural <= 0 || room <= 0) return 1;
  return Math.max(ZOOM_MIN, Math.min(1, room / natural));
}

export function stepZoom(scale: number, by: 1 | -1): number {
  const next = by > 0 ? scale * ZOOM_STEP : scale / ZOOM_STEP;
  return Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next)) * 100) / 100;
}

export function openByDefault(nodes: GraphNode[], limit = OPEN_BY_DEFAULT): string[] {
  if (nodes.length === 0 || nodes.length > limit) return [];
  return nodes.flatMap((node) => (node.pipeline ? [node.pipeline] : []));
}

export function useExpanded(top: GraphNode[], every: string[] = []): { expanded: ReadonlySet<string>; toggle: (key: string) => void; all: boolean; setAll: (on: boolean) => void } {
  const [chosen, setChosen] = useState<ReadonlySet<string>>();
  const [all, setAll] = useState(false);
  const auto = useMemo(() => new Set(openByDefault(top)), [top]);
  const everything = useMemo(() => new Set(every), [every]);
  const expanded = all ? everything : (chosen ?? auto);
  const toggle = (key: string) => {
    const now = all ? everything : (chosen ?? auto);
    setAll(false);
    setChosen(now.has(key) ? new Set([...now].filter((known) => known !== key)) : new Set([...now, key]));
  };
  return { expanded, toggle, all, setAll };
}

export function runKeys(steps: GraphNode[]): string[] {
  return [...new Set(steps.flatMap((step) => (step.path ?? []).map((_name, at, path) => path.slice(0, at + 1).join(SEPARATOR))))];
}

export function planKeys(nodes: GraphNode[], graphs: ReadonlyMap<string, GraphNode[]>, prefix: string[] = []): string[] {
  return nodes.flatMap((node) => {
    const name = node.pipeline;
    if (!name || prefix.includes(name)) return [];
    const inner = graphs.get(name) ?? [];
    if (inner.length === 0) return [];
    return [[...prefix, name].join(SEPARATOR), ...planKeys(inner, graphs, [...prefix, name])];
  });
}

export function collapseRun(steps: GraphNode[], expanded: ReadonlySet<string>): GraphNode[] {
  const keyOf = (step: GraphNode, at: number): { key: string; prefix?: string[] } => {
    const path = step.path ?? [];
    for (let depth = 1; depth <= path.length; depth += 1) {
      const prefix = path.slice(0, depth);
      if (!expanded.has(prefix.join(SEPARATOR))) return { key: `pipeline:${prefix.join(SEPARATOR)}`, prefix };
    }
    return { key: `step:${at}` };
  };
  const keys = steps.map(keyOf);
  const order = [...new Set(keys.map((entry) => entry.key))];
  const indexOf = new Map(order.map((key, at) => [key, at]));
  return order.map((key, index) => {
    const members = steps.flatMap((_step, at) => (keys[at]?.key === key ? [at] : []));
    const after = [...new Set(members.flatMap((at) => (steps[at] as GraphNode).after.map((dep) => indexOf.get(keys[dep]?.key ?? "") as number)))].filter((dep) => dep !== undefined && dep !== index);
    const prefix = keys[members[0] as number]?.prefix;
    if (!prefix) {
      const step = steps[members[0] as number] as GraphNode;
      const path = step.path ?? [];
      return { ...step, after, steps: members, ...(path.length > 0 ? { group: path.join(SEPARATOR) } : {}) };
    }
    const owned = members.map((at) => steps[at] as GraphNode);
    const done = owned.filter((step) => !step.state);
    const failed = done.some((step) => !step.ok && !step.skipped && !step.cancelled);
    const running = owned.some((step) => step.state === "running") || (done.length > 0 && done.length < owned.length);
    const waiting = owned.every((step) => step.state === "waiting");
    const ms = done.reduce((sum, step) => sum + (step.ms ?? 0), 0);
    return {
      label: prefix.at(-1) as string,
      kind: "pipeline",
      pipeline: prefix.join(SEPARATOR),
      members: owned.length,
      detail: [`${owned.length} step${owned.length === 1 ? "" : "s"}`, running || waiting || ms === 0 ? "" : duration(ms)].filter(Boolean).join(" · "),
      ok: !failed,
      after,
      steps: members,
      ...(prefix.length > 1 ? { group: prefix.slice(0, -1).join(SEPARATOR) } : {}),
      ...(running ? { state: "running" as const } : waiting ? { state: "waiting" as const } : {}),
      ...(!running && !waiting && !failed && done.some((step) => step.cancelled) ? { cancelled: true } : {}),
      ...(!running && !waiting && done.length > 0 && done.every((step) => step.skipped) ? { skipped: true } : {}),
    };
  });
}

export function expandPlan(nodes: GraphNode[], graphs: ReadonlyMap<string, GraphNode[]>, expanded: ReadonlySet<string>, prefix: string[] = []): GraphNode[] {
  const blocks = nodes.map((node) => {
    const name = node.pipeline;
    const key = name ? [...prefix, name].join(SEPARATOR) : undefined;
    const inner = name && key && expanded.has(key) && !prefix.includes(name) ? graphs.get(name) : undefined;
    if (!inner || inner.length === 0) return { nodes: [{ ...node, label: plainLabel(node.label), ...(key ? { pipeline: key } : {}), ...(prefix.length > 0 ? { group: prefix.join(SEPARATOR) } : {}) }], inner: false };
    return { nodes: expandPlan(inner, graphs, expanded, [...prefix, name as string]), inner: true };
  });
  const starts: number[] = [];
  let total = 0;
  for (const block of blocks) {
    starts.push(total);
    total += block.nodes.length;
  }
  const roots = blocks.map((block, at) => block.nodes.flatMap((node, offset) => (!block.inner || node.after.length === 0 ? [(starts[at] as number) + offset] : [])));
  const sinks = blocks.map((block, at) => block.nodes.flatMap((_node, offset) => (block.inner && block.nodes.some((other) => other.after.includes(offset)) ? [] : [(starts[at] as number) + offset])));
  return blocks.flatMap((block, at) => {
    const outside = (nodes[at] as GraphNode).after.flatMap((dep) => sinks[dep] ?? []);
    return block.nodes.map((node, offset) => {
      const own = block.inner ? node.after.map((dep) => (starts[at] as number) + dep) : [];
      const isRoot = roots[at]?.includes((starts[at] as number) + offset);
      return { ...node, after: [...new Set([...own, ...(isRoot ? outside : [])])] };
    });
  });
}

export function Graph({
  nodes,
  selected,
  onSelect,
  onToggle,
  expanded,
  all,
  onAll,
  plan = false,
}: {
  plan?: boolean;
  all?: boolean | undefined;
  onAll?: ((on: boolean) => void) | undefined;
  nodes: GraphNode[];
  selected?: number[] | undefined;
  onSelect?: ((node: GraphNode) => void) | undefined;
  onToggle?: ((key: string) => void) | undefined;
  expanded?: ReadonlySet<string> | undefined;
}) {
  const columns = useMemo(() => columnsOf(nodes), [nodes]);
  const deps = useMemo(() => reduceDeps(nodes.map((node) => ({ mark: "", label: node.label, after: node.after }))), [nodes]);
  const frame = useRef<HTMLDivElement>(null);
  const boxes = useRef<(HTMLDivElement | null)[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const panel = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [chosen, setChosen] = useState<number>();
  const fit = fitScale(size.width, room);
  const scale = chosen ?? fit;
  const shape = JSON.stringify(nodes.map((node) => [node.label, node.detail, node.after, node.group]));

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => {
      const origin = element.getBoundingClientRect();
      const ratio = element.offsetWidth > 0 ? origin.width / element.offsetWidth : 1;
      setSize({ width: element.offsetWidth, height: element.offsetHeight });
      const found: Edge[] = [];
      deps.forEach((from, to) => {
        for (const dep of from) {
          const source = boxes.current[dep]?.getBoundingClientRect();
          const target = boxes.current[to]?.getBoundingClientRect();
          if (!source || !target) continue;
          const x1 = (source.right - origin.left) / ratio;
          const y1 = (source.top + source.height / 2 - origin.top) / ratio;
          const x2 = (target.left - origin.left) / ratio - 4;
          const y2 = (target.top + target.height / 2 - origin.top) / ratio;
          const bend = Math.max(16, (x2 - x1) / 2);
          found.push({ from: dep, to, path: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}` });
        }
      });
      setEdges(found);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shape, deps, scale]);

  useLayoutEffect(() => {
    const outer = panel.current?.parentElement;
    if (!outer) return;
    const read = () => {
      const style = getComputedStyle(outer);
      setRoom(Math.max(0, outer.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 58));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(outer);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setChosen((prior) => stepZoom(prior ?? fit, event.deltaY < 0 ? 1 : -1));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [fit]);

  if (nodes.length === 0) return null;
  return (
    <div className="graph-panel" ref={panel}>
      <div className="zoom-bar">
        {onAll ? (
          <label className="check zoom-check" title="Show the steps of every pipeline it runs">
            <input type="checkbox" checked={Boolean(all)} onChange={(event) => onAll(event.target.checked)} />
            Open all
          </label>
        ) : null}
        <button className="ghost small" title="Zoom out" aria-label="Zoom out" disabled={scale <= ZOOM_MIN} onClick={() => setChosen(stepZoom(scale, -1))}>
          <Icon name="zoomOut" size={14} />
        </button>
        <button className="zoom-level" title="Actual size" onClick={() => setChosen(1)}>
          {Math.round(scale * 100)}%
        </button>
        <button className="ghost small" title="Zoom in" aria-label="Zoom in" disabled={scale >= ZOOM_MAX} onClick={() => setChosen(stepZoom(scale, 1))}>
          <Icon name="zoomIn" size={14} />
        </button>
        <button className={`ghost small ${chosen === undefined ? "on" : ""}`} title="Fit it all" aria-label="Fit it all" onClick={() => setChosen(undefined)}>
          <Icon name="fit" size={14} />
        </button>
      </div>
      <div className="graph-stage" style={size.width > 0 ? { minWidth: size.width * fit, minHeight: size.height * fit } : undefined}>
      <div className="graph-viewport" style={size.width > 0 ? { width: size.width * scale, height: size.height * scale } : undefined}>
      <div className="graph" ref={frame} style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }}>
        <svg className="edges" width={size.width} height={size.height} aria-hidden="true">
          <defs>
            <marker id="wisp-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 8 4 L 0 8 z" />
            </marker>
          </defs>
          {edges.flatMap((edge) => {
            const to = nodes[edge.to];
            return to && nodes[edge.from] ? [<path key={`${edge.from}-${edge.to}`} d={edge.path} className={`edge ${toneOf(to)}`} markerEnd="url(#wisp-arrow)" />] : [];
          })}
        </svg>
        {columns.map((column, at) => (
          <div className="column" key={at}>
            {column.map((index) => {
              const node = nodes[index] as GraphNode;
              const isOn = Boolean(selected && node.steps?.some((step) => selected.includes(step)));
              const toggle = node.pipeline && onToggle ? node.pipeline : undefined;
              const up = plan && node.state === "running";
              const bare = plan && !up && toneOf(node) === "waiting";
              return (
                <div
                  key={index}
                  className={`node ${up ? "up" : toneOf(node)} ${bare ? "bare" : ""} ${onSelect ? "clickable" : ""} ${isOn ? "on" : ""} ${node.group ? "inner" : ""}`}
                  ref={(element) => {
                    boxes.current[index] = element;
                  }}
                  title={node.value && node.value !== plainLabel(node.label) ? node.value : plainLabel(node.label)}
                  onClick={onSelect ? () => onSelect(node) : undefined}
                >
                  {up ? (
                    <span className="dot-cell" title="Up">
                      <span className="dot good" />
                    </span>
                  ) : bare ? null : (
                    <StatusIcon status={toneOf(node)} />
                  )}
                  <span className="node-label">
                    {node.group ? <span className="node-group">{node.group}</span> : null}
                    <span className="node-pipeline">
                      <Icon name={kindIcon(node.kind ?? (PIPELINE_MARK.test(node.label) ? "pipeline" : undefined))} size={13} className="secondary" />
                      {plainLabel(node.label)}
                    </span>
                  </span>
                  {toggle ? (
                    <button
                      className="node-toggle"
                      title={expanded?.has(toggle) ? "Fold it" : "Show its steps"}
                      aria-label={expanded?.has(toggle) ? "Fold it" : "Show its steps"}
                      onClick={(event) => {
                        event.stopPropagation();
                        onToggle?.(toggle);
                      }}
                    >
                      <Icon name={expanded?.has(toggle) ? "open" : "closed"} size={14} />
                    </button>
                  ) : null}
                  {node.detail ? <span className="node-detail">{node.detail}</span> : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      </div>
      </div>
    </div>
  );
}

export interface TimedStep {
  index: number;
  label: string;
  pipeline?: string | undefined;
  offsetMs?: number | undefined;
  durationMs: number;
  status: Status;
}

export function Timeline({ steps, running, started, selected, onSelect }: { steps: TimedStep[]; running: boolean; started: string; selected?: number | undefined; onSelect?: (index: number) => void }) {
  const now = Date.now() - Date.parse(started);
  const timed = steps.filter((step) => step.offsetMs !== undefined);
  if (timed.length === 0) return <Empty compact icon="waiting" title="No timeline for this run" text="It ran before Wisp kept when each step started. Run it again to see one." />;
  const spanOf = (step: TimedStep) => (step.status === "running" ? Math.max(step.durationMs, now - (step.offsetMs as number)) : step.durationMs);
  const end = Math.max(1, ...timed.map((step) => (step.offsetMs as number) + spanOf(step)));
  const marks = [0, 0.25, 0.5, 0.75, 1].map((part) => part * end);
  return (
    <div className="timeline">
      <div className="timeline-scale">
        <span className="timeline-name" />
        <span className="timeline-track">
          {marks.map((mark) => (
            <span key={mark} className="timeline-mark" style={{ left: `${(mark / end) * 100}%` }}>
              {duration(mark)}
            </span>
          ))}
        </span>
        <span className="timeline-took" />
      </div>
      {timed.map((step) => (
        <button key={step.index} className={`timeline-row ${selected === step.index ? "on" : ""}`} onClick={() => onSelect?.(step.index)}>
          <span className="timeline-name">
            {step.pipeline ? <span className="dimmed">{step.pipeline} / </span> : null}
            {step.label}
          </span>
          <span className="timeline-track">
            <span
              className={`timeline-bar ${step.status}`}
              style={{ left: `${((step.offsetMs as number) / end) * 100}%`, width: `max(3px, ${(spanOf(step) / end) * 100}%)` }}
              title={`Starts at ${duration(step.offsetMs as number)}, takes ${duration(spanOf(step))}`}
            />
          </span>
          <span className="timeline-took">{duration(spanOf(step))}</span>
        </button>
      ))}
      {running ? <div className="small-note">Still running</div> : null}
    </div>
  );
}

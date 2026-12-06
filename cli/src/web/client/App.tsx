import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Action, ActionAnswer, InputField, RunRequest, Snapshot } from "../protocol.js";
import { Api, Unauthorized } from "./api.js";
import { HistoryView } from "./history.js";
import { PipelinesView, type PipelinesRoute } from "./pipelines.js";
import { type Place, readPlace, type Tab, writePlace } from "./route.js";
import { stopPlan } from "./stopping.js";
import { Palette } from "./palette.js";
import { SettingsView } from "./settings.js";
import { RunningView } from "./running.js";
import { Icon } from "./icons.js";
import logo from "./logo.svg";
import { chooseTheme, chosenTheme, DEFAULT_THEME, type Theme } from "./theme.js";
import { Modal } from "./ui.js";

export type { Tab } from "./route.js";

export type Dialog =
  | { kind: "ask"; request: RunRequest; questions: string[]; inputs: InputField[] }
  | { kind: "already"; request: RunRequest; what: string }
  | { kind: "stop"; file: string; pipeline: string; needs: string[]; sharedWith: string[] };

export interface Controls {
  run(request: RunRequest): void;
  act(action: Action, done?: (answer: ActionAnswer) => void): void;
  stopPipeline(file: string, pipeline: string): void;
  say(text: string, bad?: boolean): void;
  openRun(id: string): void;
  openPipeline(file: string, pipeline: string): void;
}

const SHORTCUTS: [string, string][] = [
  ["1  2  3", "Pipelines, Running, History"],
  ["/", "on Pipelines: find a pipeline and run it; elsewhere: filter the list"],
  ["⌘ K", "find a pipeline and run it, from anywhere"],
  ["j  k", "next and previous in the list"],
  ["x  r", "on Running: stop or restart what's selected"],
  ["o", "on Running: show what stopped too"],
  ["t", "light or dark"],
  ["?", "these keys"],
  ["esc", "close a dialog"],
];

const TABS: { id: Tab; label: string }[] = [
  { id: "pipelines", label: "Pipelines" },
  { id: "running", label: "Running" },
  { id: "history", label: "History" },
];

export function App({ api }: { api: Api }) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [problem, setProblem] = useState<string>();
  const [place, setPlace] = useState<Place>(() => readPlace(window.location.hash));
  const [dialog, setDialog] = useState<Dialog>();
  const [theme, setTheme] = useState<Theme>(() => chosenTheme() ?? DEFAULT_THEME);
  const [toasts, setToasts] = useState<{ id: number; text: string; bad: boolean }[]>([]);
  const remembered = useRef<{ pipelines: PipelinesRoute; run?: string }>({ pipelines: {} });
  const [keys, setKeys] = useState(false);
  const [showStopped, setShowStopped] = useState(false);
  const [palette, setPalette] = useState(false);
  const counter = useRef(0);

  const refresh = useCallback(async () => {
    try {
      setSnapshot(await api.state(showStopped && place.tab === "running"));
      setProblem(undefined);
    } catch (error) {
      setProblem(error instanceof Unauthorized ? error.message : "Can't reach Wisp. Is `wisp ui` still running?");
    }
  }, [api, showStopped, place.tab]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const tab = place.tab;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const route: PipelinesRoute = useMemo(() => ({ ...(place.workspace ? { workspace: place.workspace } : {}), ...(place.pipeline ? { pipeline: place.pipeline } : {}), ...(place.edit ? { edit: true } : {}) }), [place.workspace, place.pipeline, place.edit]);
  if (place.tab === "pipelines") remembered.current.pipelines = route;
  if (place.tab === "history" && place.run) remembered.current.run = place.run;

  const go = useCallback((next: Place, replace = false) => {
    const hash = writePlace(next);
    if (hash !== window.location.hash) {
      const url = `${window.location.pathname}${window.location.search}${hash}`;
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
    setPlace(readPlace(hash));
  }, []);

  useEffect(() => {
    const onMove = () => setPlace(readPlace(window.location.hash));
    window.addEventListener("popstate", onMove);
    window.addEventListener("hashchange", onMove);
    if (writePlace(readPlace(window.location.hash)) !== window.location.hash) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${writePlace(readPlace(window.location.hash))}`);
    return () => {
      window.removeEventListener("popstate", onMove);
      window.removeEventListener("hashchange", onMove);
    };
  }, []);

  const setTab = useCallback(
    (next: Tab) => {
      if (next === "pipelines") {
        const { edit: _edit, ...rest } = remembered.current.pipelines;
        return go({ tab: next, ...rest });
      }
      if (next === "history") return go({ tab: next, ...(remembered.current.run ? { run: remembered.current.run } : {}) });
      go({ tab: next });
    },
    [go],
  );
  const setRoute = useCallback((next: PipelinesRoute, replace = false) => go({ tab: "pipelines", ...next }, replace), [go]);
  const setChosenRun = useCallback((id: string) => go({ tab: "history", run: id, ...(place.who ? { who: place.who } : {}) }, true), [go, place.who]);
  const setWho = useCallback((who: string) => go({ tab: place.tab, ...(place.tab === "history" && place.run ? { run: place.run } : {}), ...(who ? { who } : {}) }), [go, place.tab, place.run]);

  const say = useCallback((text: string, bad = false) => {
    const id = (counter.current += 1);
    setToasts((prior) => [...prior.filter((toast) => toast.text !== text).slice(-3), { id, text, bad }]);
    window.setTimeout(() => setToasts((prior) => prior.filter((toast) => toast.id !== id)), bad ? 8000 : 4000);
  }, []);

  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!snapshot) return;
    const notices = snapshot.notices;
    const newest = notices.at(-1)?.id ?? 0;
    if (seen.current === undefined) {
      seen.current = newest;
      return;
    }
    for (const entry of notices) if (entry.id > seen.current) say(entry.text, true);
    seen.current = Math.max(seen.current, newest);
  }, [snapshot, say]);

  const act = useCallback(
    (action: Action, done?: (answer: ActionAnswer) => void) => {
      void api
        .act(action)
        .then((answer) => {
          if (answer.message) say(answer.message, !answer.ok);
          done?.(answer);
          void refresh();
        })
        .catch((error: unknown) => say(error instanceof Error ? error.message : String(error), true));
    },
    [api, refresh, say],
  );

  const run = useCallback(
    (request: RunRequest) => {
      act({ kind: "run", request }, (answer) => {
        const result = answer.run;
        if (!result) return;
        if (result.ok) {
          setDialog(undefined);
          say(`${request.restart ? "Restarting" : "Running"} ${request.pipeline}`);
          return;
        }
        if (result.code === "ASK" && "questions" in result) return setDialog({ kind: "ask", request, questions: result.questions, inputs: result.inputs });
        if (result.code === "ALREADY_RUNNING" && "what" in result) return setDialog({ kind: "already", request, what: result.what });
        setDialog(undefined);
      });
    },
    [act, say],
  );

  const stopPipeline = useCallback(
    (file: string, pipeline: string) => {
      const { needs, sharedWith } = stopPlan(snapshot?.workspaces ?? [], file, pipeline);
      if (needs.length === 0) return act({ kind: "stop-pipeline", file, pipeline, deps: false });
      setDialog({ kind: "stop", file, pipeline, needs, sharedWith });
    },
    [act, snapshot],
  );

  const openRun = useCallback((id: string) => {
    go({ tab: "history", run: id });
  }, [go]);
  const openPipeline = useCallback((file: string, pipeline: string) => {
    go({ tab: "pipelines", workspace: file, pipeline });
  }, [go]);
  const flipTheme = useCallback(() => {
    setTheme((prior) => {
      const next: Theme = prior === "dark" ? "light" : "dark";
      chooseTheme(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        return setPalette((on) => !on);
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        if (event.key === "Escape") target.blur();
        return;
      }
      if (document.querySelector(".scrim")) return;
      const tabs: Record<string, Tab> = { "1": "pipelines", "2": "running", "3": "history" };
      if (tabs[event.key]) return setTab(tabs[event.key] as Tab);
      if (event.key === "/" && tabRef.current === "pipelines") {
        event.preventDefault();
        return setPalette(true);
      }
      if (event.key === "/") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".side .search input")?.focus();
        return;
      }
      if (event.key === "j" || event.key === "k") return void window.dispatchEvent(new CustomEvent("wisp-move", { detail: event.key === "j" ? 1 : -1 }));
      if (event.key === "t") return flipTheme();
      if (tabRef.current === "running" && (event.key === "x" || event.key === "r")) return void window.dispatchEvent(new CustomEvent("wisp-act", { detail: event.key === "x" ? "stop" : "restart" }));
      if (tabRef.current === "running" && event.key === "o") return setShowStopped((on) => !on);
      if (event.key === "?") return setKeys(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flipTheme, setTab]);

  const controls = useMemo<Controls>(() => ({ run, act, stopPipeline, say, openRun, openPipeline }), [run, act, stopPipeline, say, openRun, openPipeline]);
  const going = snapshot?.history.filter((entry) => entry.running) ?? [];
  const live = snapshot?.running.filter((row) => (row.kind === "process" && row.alive) || (row.kind === "container" && row.state === "running")).length ?? 0;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <img src={logo} alt="" width={22} height={22} />
          wisp
        </div>
        <nav className="tabs">
          {TABS.map((entry) => (
            <button key={entry.id} className={`tab ${tab === entry.id ? "on" : ""}`} onClick={() => setTab(entry.id)}>
              {entry.label}
              {entry.id === "running" && live > 0 ? <span className="count">{live}</span> : null}
            </button>
          ))}
        </nav>
        <div className="live">
          <span className={`dot ${problem ? "bad" : snapshot ? "good" : ""}`} />
          {problem ? "Disconnected" : snapshot ? `Live · v${snapshot.version}` : "Connecting"}
          <button
            className="ghost theme"
            title={theme === "dark" ? "Light theme" : "Dark theme"}
            aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
            onClick={flipTheme}
          >
            <Icon name={theme === "dark" ? "light" : "dark"} />
          </button>
          <button className="ghost" title="Keys" aria-label="Keys" onClick={() => setKeys(true)}>
            <Icon name="keys" />
          </button>
          <button className={`ghost ${tab === "settings" ? "on" : ""}`} title="Settings" aria-label="Settings" onClick={() => setTab("settings")}>
            <Icon name="settings" />
          </button>
        </div>
      </header>
      {problem ? <div className="banner bad">{problem}</div> : null}
      {going.length > 0 ? (
        <div className="running-strip">
          {going.map((entry) => {
            const done = entry.steps.filter((step) => !step.state).length;
            return (
              <button key={entry.id} className="running-item" onClick={() => openRun(entry.id)}>
                <Icon name="running" size={14} className="status-running" />
                <span>
                  {entry.pipeline}
                  {entry.number ? <span className="dimmed"> #{entry.number}</span> : null}
                </span>
                <span className="progress">
                  <span style={{ width: `${entry.steps.length > 0 ? (done / entry.steps.length) * 100 : 0}%` }} />
                </span>
                <span className="dimmed">
                  {done} of {entry.steps.length}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {snapshot?.dockerError ? (
        <div className="banner">
          <Icon name="warning" size={14} /> Docker: {snapshot.dockerError}
        </div>
      ) : null}
      <main className="body">
        {!snapshot ? (
          <div className="empty">Reading your workspaces…</div>
        ) : tab === "pipelines" ? (
          <PipelinesView snapshot={snapshot} api={api} controls={controls} route={route} go={setRoute} search={() => setPalette(true)} />
        ) : tab === "settings" ? (
          <SettingsView snapshot={snapshot} api={api} controls={controls} />
        ) : tab === "running" ? (
          <RunningView snapshot={snapshot} api={api} controls={controls} showStopped={showStopped} setShowStopped={setShowStopped} who={place.who ?? ""} setWho={setWho} />
        ) : (
          <HistoryView snapshot={snapshot} api={api} controls={controls} chosen={place.run} setChosen={setChosenRun} who={place.who ?? ""} setWho={setWho} />
        )}
      </main>
      {palette && snapshot ? (
        <Palette
          workspaces={snapshot.workspaces}
          close={() => setPalette(false)}
          run={(hit) => hit.pipeline && run({ file: hit.workspace.file, pipeline: hit.pipeline.label })}
          open={(hit) => go({ tab: "pipelines", workspace: hit.workspace.file, ...(hit.pipeline ? { pipeline: hit.pipeline.label } : {}) })}
        />
      ) : null}
      {dialog ? <DialogView dialog={dialog} close={() => setDialog(undefined)} controls={controls} /> : null}
      {keys ? (
        <Modal title="Keys" close={() => setKeys(false)}>
          <table className="facts-table keys-table">
            <tbody>
              {SHORTCUTS.map(([key, what]) => (
                <tr key={key}>
                  <td>
                    <code>{key}</code>
                  </td>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      ) : null}
      <div className="toasts">
        {toasts.map((toast) => (
          <div key={toast.id} className="toast">
            {toast.bad ? <Icon name="warning" size={14} /> : null}
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}

function DialogView({ dialog, close, controls }: { dialog: Dialog; close: () => void; controls: Controls }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    dialog.kind === "ask" ? Object.fromEntries(dialog.inputs.map((field) => [field.name, dialog.request.inputs?.[field.name] ?? field.default ?? ""])) : {},
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  if (dialog.kind === "already") {
    return (
      <Modal title={`${dialog.request.pipeline} ${dialog.what}`} close={close}>
        <p>Running it again would start it on top of itself. Restart stops it, and the pipelines it needs, then runs it fresh.</p>
        <div className="actions">
          <button className="button" autoFocus onClick={close}>
            Leave it running
          </button>
          <button className="button primary" onClick={() => controls.run({ ...dialog.request, restart: true })}>
            Restart it
          </button>
        </div>
      </Modal>
    );
  }

  if (dialog.kind === "stop") {
    return (
      <Modal title={`Stop ${dialog.pipeline}?`} close={close}>
        <p>
          It needed {dialog.needs.join(" and ")}. {dialog.needs.length === 1 ? "That keeps" : "Those keep"} running unless you stop {dialog.needs.length === 1 ? "it" : "them"} too.
        </p>
        {dialog.sharedWith.length > 0 ? (
          <p className="warning-text">
            {dialog.sharedWith.join(" and ")} {dialog.sharedWith.length === 1 ? "is" : "are"} up and {dialog.sharedWith.length === 1 ? "needs" : "need"} {dialog.needs.length === 1 ? "it" : "them"} too. Stopping {dialog.needs.length === 1 ? "it" : "them"} would break {dialog.sharedWith.length === 1 ? "it" : "them"}.
          </p>
        ) : null}
        <div className="actions">
          <button
            className="button"
            autoFocus
            onClick={() => {
              close();
              controls.act({ kind: "stop-pipeline", file: dialog.file, pipeline: dialog.pipeline, deps: false });
            }}
          >
            Only {dialog.pipeline}
          </button>
          <button
            className={`button ${dialog.sharedWith.length > 0 ? "danger" : ""}`}
            onClick={() => {
              close();
              controls.act({ kind: "stop-pipeline", file: dialog.file, pipeline: dialog.pipeline, deps: true });
            }}
          >
            Also stop {dialog.needs.join(", ")}
          </button>
        </div>
      </Modal>
    );
  }

  const submit = () => controls.run({ ...dialog.request, inputs: values, confirmed: true });
  return (
    <Modal title={`Run ${dialog.request.pipeline}`} close={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {dialog.inputs.map((field, at) => (
          <label key={field.name} className="field">
            <span>{field.ask}</span>
            {field.choices ? (
              <select autoFocus={at === 0} value={values[field.name] ?? ""} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}>
                {field.choices.map((choice) => (
                  <option key={choice}>{choice}</option>
                ))}
              </select>
            ) : (
              <input autoFocus={at === 0} value={values[field.name] ?? ""} placeholder={field.default ?? ""} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} />
            )}
          </label>
        ))}
        {dialog.questions.map((question) => (
          <p key={question} className="question">
            {question}
          </p>
        ))}
        <div className="actions">
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" autoFocus={dialog.inputs.length === 0}>
            {dialog.questions.length > 0 ? "Yes, run it" : "Run"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

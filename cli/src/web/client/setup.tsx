import { useEffect, useRef, useState } from "react";

import type { SetupDraft } from "../protocol.js";
import type { Api } from "./api.js";
import { Icon } from "./icons.js";
import { EmojiButton, Field } from "./ui.js";

export interface ProjectValues {
  dir: string;
  name: string;
  icon: string;
  notes: string;
  only: string[];
  agents: boolean;
}

export function ProjectSetup({ api, submit, close }: { api: Api; submit: (values: ProjectValues, failed: (message: string) => void) => void; close: () => void }) {
  const [path, setPath] = useState("");
  const [draft, setDraft] = useState<SetupDraft>();
  const [reading, setReading] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [name, setName] = useState("");
  const named = useRef(false);
  const [icon, setIcon] = useState("");
  const [notes, setNotes] = useState("");
  const [agents, setAgents] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string>();
  const [step, setStep] = useState<1 | 2>(1);

  useEffect(() => {
    if (!path.trim()) return setDraft(undefined);
    let alive = true;
    setReading(true);
    const timer = window.setTimeout(
      () =>
        void api
          .setup(path)
          .then((found) => {
            if (!alive) return;
            setDraft(found);
            setProblem(undefined);
            if (found.ok) {
              if (!named.current) setName(found.name);
              setChosen(new Set(found.pipelines.map((pipeline) => pipeline.label)));
            }
          })
          .finally(() => alive && setReading(false)),
      300,
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [api, path]);

  const choose = () => {
    setChoosing(true);
    void api
      .choosePath("folder")
      .then((answer) => {
        if (answer.path) setPath(answer.path);
        else if (answer.message) setProblem(answer.message);
      })
      .finally(() => setChoosing(false));
  };

  const ready = draft?.ok === true && name.trim() !== "";
  const found = draft?.ok ? draft.pipelines : [];
  const create = () => {
    if (!draft?.ok || !name.trim()) return;
    submit({ dir: draft.dir, name: name.trim(), icon: icon.trim(), notes: notes.trim(), only: [...chosen], agents }, setProblem);
  };

  if (step === 2 && draft?.ok) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <div className="step-head">
          <span className="step-count">Step 2 of 2</span>
          <span className="step-what">
            Pipelines for <strong>{name.trim()}</strong>
          </span>
        </div>
        <div className="setup-list">
          {found.map((pipeline) => {
            const on = chosen.has(pipeline.label);
            return (
              <label key={pipeline.label} className={`setup-pipeline ${on ? "on" : ""}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => setChosen((prior) => (prior.has(pipeline.label) ? new Set([...prior].filter((label) => label !== pipeline.label)) : new Set([...prior, pipeline.label])))}
                />
                <span>
                  <span className="setup-title">{pipeline.label}</span>
                  <span className="setup-steps">{pipeline.steps.join(", then ")}</span>
                </span>
              </label>
            );
          })}
        </div>
        <div className="setup-note">
          <Icon name="note" size={14} />
          Found from {draft.found.join("; ") || "the project's files"}. Untick what you don't want; you can change all of it later.
        </div>
        <div className="setup-note">
          <Icon name="trust" size={14} />
          It writes {draft.shown}/.wisp.json. Its commands wait until you review and trust them.
        </div>
        {problem ? (
          <div className="setup-note warning-text">
            <Icon name="warning" size={14} />
            {problem}
          </div>
        ) : null}
        <div className="actions">
          <button type="button" className="button" onClick={() => setStep(1)}>
            Back
          </button>
          <button type="submit" className="button primary">
            {chosen.size === 0 ? "Create it empty" : `Create with ${chosen.size === 1 ? "1 pipeline" : `${chosen.size} pipelines`}`}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        if (found.length > 0) setStep(2);
        else create();
      }}
    >
      <div className="step-head">
        <span className="step-count">{found.length > 0 ? "Step 1 of 2" : "\u00a0"}</span>
      </div>
      <Field label="Project folder" hint={draft?.ok ? `It writes ${draft.shown}/.wisp.json` : "Choose it, or paste its path"}>
        <span className="folder-row">
          <input autoFocus autoComplete="off" data-1p-ignore spellCheck={false} className="mono-input" placeholder="~/code/my-app" value={path} onChange={(event) => setPath(event.target.value)} />
          <button type="button" className="button" disabled={choosing} onClick={choose}>
            <Icon name="workspace" size={14} />
            {choosing ? "Choosing…" : "Choose…"}
          </button>
        </span>
      </Field>

      {path.trim() && reading && !draft ? <div className="setup-note">Looking through the folder</div> : null}
      {draft && !draft.ok ? (
        <div className="setup-note warning-text">
          <Icon name="warning" size={14} />
          {draft.message}
        </div>
      ) : null}
      {draft?.ok && draft.inside ? (
        <div className="setup-note">
          <Icon name="note" size={14} />
          It is inside another project, {draft.inside}. Its own file takes over for this folder.
        </div>
      ) : null}

      <div className="field">
        <label className="field-label" htmlFor="setup-name">
          Name
        </label>
        <div className="name-row">
          <EmojiButton value={icon.trim()} pick={setIcon} fallback={<Icon name="workspace" size={18} className="secondary" />} />
          <input
            id="setup-name"
            autoComplete="off"
            data-1p-ignore
            value={name}
            placeholder="From the folder"
            onChange={(event) => {
              setName(event.target.value);
              named.current = true;
            }}
          />
        </div>
      </div>
      <Field label="Notes (optional)" hint="One line on what it is for, shown under its name">
        <input autoComplete="off" data-1p-ignore value={notes} placeholder="The shop, its API and the admin" onChange={(event) => setNotes(event.target.value)} />
      </Field>

      <label className="check setup-check" title="Adds a short section to AGENTS.md (and CLAUDE.md, if there is one), so the commands agents start show here">
        <input type="checkbox" checked={agents} onChange={(event) => setAgents(event.target.checked)} />
        Tell agents to run their commands through Wisp
      </label>

      {draft?.ok && found.length === 0 ? <div className="setup-note">Nothing to run turned up here. It writes an empty file, and you add pipelines yourself.</div> : null}
      {draft?.ok && found.length > 0 ? <div className="setup-note">It found {found.length === 1 ? "1 pipeline" : `${found.length} pipelines`} to suggest. You pick them next.</div> : null}

      {problem ? (
        <div className="setup-note warning-text">
          <Icon name="warning" size={14} />
          {problem}
        </div>
      ) : null}

      <div className="actions">
        <button type="button" className="button" onClick={close}>
          Cancel
        </button>
        <button type="submit" className="button primary" disabled={!ready}>
          {found.length > 0 ? "Next" : "Create"}
        </button>
      </div>
    </form>
  );
}

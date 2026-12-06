import { type ReactNode, useCallback, useEffect, useState } from "react";

import type { SettingsChange, SettingsInfo, Snapshot } from "../protocol.js";
import type { Api } from "./api.js";
import type { Controls } from "./App.js";
import { Icon } from "./icons.js";
import { Confirm, Field, Hint, Modal, MultiSelect } from "./ui.js";

const DEFAULT = "";
const OTHER = "\u0000other";

function Row({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <label className="setting">
      <span className="setting-text">
        <span className="setting-title">{title}</span>
        <span className="setting-hint">{hint}</span>
      </span>
      <span className="setting-control">{children}</span>
    </label>
  );
}

function AppChoice({ value, editors, disabled, save }: { value: string; editors: { value: string; label: string }[]; disabled: boolean; save: (next: string) => void }) {
  const known = !value ? DEFAULT : editors.some((editor) => editor.value === value) ? value : OTHER;
  const [choice, setChoice] = useState(known);
  const [other, setOther] = useState(known === OTHER ? value : "");
  useEffect(() => setChoice(known), [known]);
  return (
    <span className="setting-stack">
      <select
        className={choice === DEFAULT ? "unset" : ""}
        disabled={disabled}
        value={choice}
        onChange={(event) => {
          setChoice(event.target.value);
          if (event.target.value !== OTHER) save(event.target.value);
        }}
      >
        <option value={DEFAULT}>the system default</option>
        {editors.map((editor) => (
          <option key={editor.value} value={editor.value}>
            {editor.label}
          </option>
        ))}
        <option value={OTHER}>another app…</option>
      </select>
      {choice === OTHER ? (
        <input
          autoComplete="off"
          data-1p-ignore
          disabled={disabled}
          placeholder="Its name on macOS, or a command on Linux and Windows"
          value={other}
          onChange={(event) => setOther(event.target.value)}
          onBlur={() => other.trim() && other.trim() !== value && save(other.trim())}
          onKeyDown={(event) => event.key === "Enter" && other.trim() && save(other.trim())}
        />
      ) : null}
    </span>
  );
}

export function SettingsView({ snapshot, api, controls }: { snapshot: Snapshot; api: Api; controls: Controls }) {
  const [info, setInfo] = useState<SettingsInfo>();
  const [adding, setAdding] = useState(false);
  const [scoping, setScoping] = useState<number>();
  const [removing, setRemoving] = useState<number>();
  const load = useCallback(() => void api.settings().then(setInfo), [api]);
  useEffect(load, [load]);

  const locked = !snapshot.canEdit;
  const change = (next: SettingsChange, done?: (ok: boolean, errors?: Record<string, string>) => void) =>
    controls.act({ kind: "settings", change: next }, (answer) => {
      load();
      done?.(answer.ok, answer.errors);
    });
  const workspaces = snapshot.workspaces.map((workspace, at) => ({ value: at, label: workspace.name, file: workspace.file }));
  const nameOf = (file: string) => snapshot.workspaces.find((workspace) => workspace.file === file)?.name ?? file;

  if (!info) return <div className="empty small">Reading your settings</div>;

  return (
    <div className="main">
      <div className="page settings-page">
        <div className="page-head">
          <div className="head-text">
            <h1>
              <Icon name="settings" className="secondary" />
              Settings
            </h1>
          </div>
        </div>
        {locked ? (
          <div className="notice">
            <Icon name="note" size={14} />
            <span className="grow">This page is read-only: it was started by a script or an agent, not from your terminal. Run <code>wisp ui</code> yourself to change settings here, or use Settings in <code>wisp</code>.</span>
          </div>
        ) : null}

        <section className="settings-section">
          <div className="section-title">Opening</div>
          <div className="settings-list">
            <Row title="Folders open in" hint="A pipeline's folder steps, like apps/api.">
              <AppChoice value={info.folder} editors={info.editors} disabled={locked} save={(folder) => change({ folder })} />
            </Row>
            <Row title="Files open in" hint="A pipeline's file steps, like docs/runbook.md.">
              <AppChoice value={info.file} editors={info.editors} disabled={locked} save={(file) => change({ file })} />
            </Row>
          </div>
        </section>

        <section className="settings-section">
          <div className="section-title">Running</div>
          <div className="settings-list">
            <Row title="Commands run" hint="Where a command that keeps running goes, like a dev server. A tmux session suits a server over SSH.">
              <select className={info.terminal ? "" : "unset"} disabled={locked} value={info.terminal} onChange={(event) => change({ terminal: event.target.value })}>
                <option value="">in the background, watched in Wisp</option>
                {info.terminals.map((terminal) => (
                  <option key={terminal.value} value={terminal.value}>
                    {terminal.label}
                  </option>
                ))}
                {info.terminal && !info.terminals.some((terminal) => terminal.value === info.terminal) ? <option value={info.terminal}>{`in a ${info.terminal} window`}</option> : null}
              </select>
            </Row>
          </div>
        </section>

        <section className="settings-section">
          <div className="section-title">Notifications</div>
          <div className="settings-list">
            <Row title="Inform me" hint="About a run you might have missed: one nobody watched, or one that took over 30 seconds.">
              <select disabled={locked} value={info.when} onChange={(event) => change({ when: event.target.value as SettingsChange["when"] })}>
                {info.whenChoices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </Row>
            <Row title="On screen" hint="A notification from your system, as well as any webhooks.">
              <span className="switch-cell">
                <input type="checkbox" className="switch" disabled={locked} checked={info.screen} onChange={(event) => change({ screen: event.target.checked })} />
              </span>
            </Row>
            <div className="setting webhooks">
              <span className="setting-text">
                <span className="setting-title">Webhooks</span>
                <span className="setting-hint">Slack, Discord, Teams and ntfy get a message they show as it is; any other address gets JSON.</span>
              </span>
              <span className="setting-control">
                <button type="button" className="button" disabled={locked} onClick={() => setAdding(true)}>
                  <Icon name="add" size={14} />
                  Add a webhook
                </button>
              </span>
            </div>
            {info.webhooks.map((hook) => (
              <div key={hook.index} className="webhook-row">
                <span className="webhook-main">
                  <span className="mono-text">{hook.shown}</span>
                  <span className={`webhook-meta ${hook.failing ? "status-failed" : ""}`}>
                    {hook.workspaces ? hook.workspaces.map(nameOf).join(", ") : "every workspace"} · {hook.delivery}
                  </span>
                </span>
                <span className="buttons">
                  <button type="button" className="ghost small" title="Which workspaces" aria-label="Which workspaces" disabled={locked} onClick={() => setScoping(hook.index)}>
                    <Icon name="edit" size={14} />
                  </button>
                  <button type="button" className="ghost small" title="Remove" aria-label="Remove" disabled={locked} onClick={() => setRemoving(hook.index)}>
                    <Icon name="remove" size={14} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {adding ? <WebhookDialog workspaces={workspaces} close={() => setAdding(false)} save={(urls, files, failed) => change({ addWebhooks: { urls, workspaces: files } }, (ok, errors) => (ok ? setAdding(false) : failed(errors ?? {})))} /> : null}
      {scoping !== undefined ? (
        <ScopeDialog
          shown={info.webhooks.find((hook) => hook.index === scoping)?.shown ?? ""}
          workspaces={workspaces}
          initial={info.webhooks.find((hook) => hook.index === scoping)?.workspaces ?? []}
          close={() => setScoping(undefined)}
          save={(files) => change({ webhookWorkspaces: { index: scoping, workspaces: files } }, (ok) => ok && setScoping(undefined))}
        />
      ) : null}
      {removing !== undefined ? (
        <Confirm
          title="Remove this webhook?"
          text="It stops getting messages. You can add it again any time."
          details={<span className="mono">{info.webhooks.find((hook) => hook.index === removing)?.shown}</span>}
          action="Remove webhook"
          danger
          close={() => setRemoving(undefined)}
          confirm={() => change({ removeWebhook: removing })}
        />
      ) : null}
    </div>
  );
}

function WebhookDialog({ workspaces, close, save }: { workspaces: { value: number; label: string; file: string }[]; close: () => void; save: (urls: string[], files: string[], failed: (errors: Record<string, string>) => void) => void }) {
  const [url, setUrl] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <Modal title="Add a webhook" close={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!url.trim()) return;
          save([url.trim()], picked.flatMap((at) => workspaces.filter((entry) => entry.value === at).map((entry) => entry.file)), setErrors);
        }}
      >
        <Field label="Address" error={errors["url0"]}>
          <input autoFocus autoComplete="off" data-1p-ignore spellCheck={false} className="mono-input" placeholder="https://hooks.slack.com/services/..." value={url} onChange={(event) => setUrl(event.target.value)} />
        </Field>
        <div className="field">
          <span className="field-label">
            For
            <Hint text="Left empty, it hears about every workspace" />
          </span>
          <MultiSelect label="Workspaces" placeholder="Every workspace" choices={workspaces} selected={picked} change={setPicked} />
        </div>
        <div className="actions">
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!url.trim()}>
            Add
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ScopeDialog({ shown, workspaces, initial, close, save }: { shown: string; workspaces: { value: number; label: string; file: string }[]; initial: string[]; close: () => void; save: (files: string[]) => void }) {
  const [picked, setPicked] = useState<number[]>(workspaces.filter((entry) => initial.includes(entry.file)).map((entry) => entry.value));
  return (
    <Modal title="Which workspaces" close={close}>
      <p className="modal-hint mono-text">{shown}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const files = picked.flatMap((at) => workspaces.filter((entry) => entry.value === at).map((entry) => entry.file));
          save(files.length === workspaces.length ? [] : files);
        }}
      >
        <div className="field">
          <span className="field-label">
            For
            <Hint text="None or all picked: every workspace" />
          </span>
          <MultiSelect label="Workspaces" placeholder="Every workspace" choices={workspaces} selected={picked} change={setPicked} />
        </div>
        <div className="actions">
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

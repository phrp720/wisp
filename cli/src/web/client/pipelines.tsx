import { useEffect, useState } from "react";

import type { PipelineInfo, Snapshot, WorkspaceInfo } from "../protocol.js";
import type { Api } from "./api.js";
import type { Controls } from "./App.js";
import { CheckPanel } from "./check.js";
import { runCommand, since, tildify } from "./format.js";
import { Icon, StatusIcon, WorkspaceIcon } from "./icons.js";
import { filterWorkspaces } from "./palette.js";
import { PipelinePage } from "./pipeline.js";
import { ProjectSetup } from "./setup.js";
import { slugify } from "../../core/text/slug.js";
import { Confirm, EmojiButton, Empty, Field, Modal, RevealButton } from "./ui.js";

export interface PipelinesRoute {
  workspace?: string;
  pipeline?: string;
  edit?: boolean;
}

export function PipelinesView({ snapshot, api, controls, route, go, search }: { snapshot: Snapshot; api: Api; controls: Controls; route: PipelinesRoute; go: (route: PipelinesRoute, replace?: boolean) => void; search: () => void }) {
  const [creating, setCreating] = useState(false);
  const [review, setReview] = useState<string>();
  const [filter, setFilter] = useState("");
  const listed = filterWorkspaces(snapshot.workspaces, filter);
  const chosen = route.workspace ?? snapshot.here;
  const workspace = snapshot.workspaces.find((entry) => entry.file === chosen) ?? snapshot.workspaces[0];
  const pipeline = workspace?.pipelines.find((entry) => entry.label === route.pipeline);

  return (
    <div className="split">
      <aside className="side">
        <div className="side-head">
          <div className="side-tools">
            <label className="search">
              <Icon name="search" size={14} />
              <input autoComplete="off" data-1p-ignore placeholder="Filter workspaces" value={filter} onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => event.key === "Escape" && setFilter("")} />
            </label>
            <button className="ghost small" title="Find a pipeline and run it (/ or ⌘K)" aria-label="Find a pipeline and run it" onClick={search}>
              <Icon name="run" size={14} />
            </button>
          </div>
          <div className="label-small side-title">
            Workspaces
            <button className="ghost small" title={snapshot.canEdit ? "New workspace" : snapshot.editNote ?? ""} disabled={!snapshot.canEdit} onClick={() => setCreating(true)}>
              <Icon name="add" size={14} />
            </button>
          </div>
        </div>
        <div className="side-list">
        {listed.length === 0 && filter ? (
          <Empty compact icon="search" title="No workspace matches" text={`Nothing for "${filter}".`}>
            <button className="button" onClick={() => setFilter("")}>
              Clear the filter
            </button>
          </Empty>
        ) : null}
        {listed.map((entry) => {
          const up = entry.pipelines.filter((item) => item.status.total > 0 && item.status.running > 0).length;
          return (
            <button key={entry.file} className={`item ${entry.file === workspace?.file ? "on" : ""}`} onClick={() => go({ workspace: entry.file })}>
              <WorkspaceIcon icon={entry.icon} />
              <span className="grow">{entry.name}</span>
              <span className="end">
                {entry.trust !== "trusted" ? <Icon name="warning" size={14} className="status-waiting" /> : null}
                {up > 0 ? (
                  <>
                    <span className="dot good" />
                    {up}
                  </>
                ) : null}
              </span>
            </button>
          );
        })}
        {snapshot.unreadable.map((entry) => (
          <div key={entry.file} className="item broken" title={entry.error}>
            {tildify(entry.file)}
          </div>
        ))}
        </div>
      </aside>
      <section className="main">
        {!workspace ? (
          <Empty
            icon="workspace"
            title="No workspaces yet"
            text={
              <>
                Run <code>wisp init</code> in a project to make one from what is there, or start a personal one here.
              </>
            }
          >
            {snapshot.canEdit ? (
              <button className="button primary" onClick={() => setCreating(true)}>
                <Icon name="add" size={14} />
                New workspace
              </button>
            ) : null}
          </Empty>
        ) : pipeline ? (
          <PipelinePage
            key={`${workspace.file}#${pipeline.label}`}
            snapshot={snapshot}
            workspace={workspace}
            pipeline={pipeline}
            api={api}
            controls={controls}
            back={() => go({ workspace: workspace.file })}
            renamed={(label, editing = true) => go({ workspace: workspace.file, pipeline: label, ...(editing ? { edit: true } : {}) }, true)}
            editing={Boolean(route.edit) && snapshot.canEdit}
            setEditing={(on) => go({ workspace: workspace.file, pipeline: pipeline.label, ...(on ? { edit: true } : {}) }, true)}
          />
        ) : (
          <WorkspacePage key={workspace.file} review={review === workspace.file} reviewed={() => setReview(undefined)} snapshot={snapshot} workspace={workspace} api={api} controls={controls} open={(label, edit) => go({ workspace: workspace.file, pipeline: label, ...(edit ? { edit: true } : {}) })} gone={() => go({})} />
        )}
      </section>
      {creating ? (
        <NewWorkspace
          api={api}
          controls={controls}
          close={() => setCreating(false)}
          done={(file, fromFolder) => {
            setCreating(false);
            if (fromFolder) setReview(file);
            go({ workspace: file });
          }}
        />
      ) : null}
    </div>
  );
}

function WorkspacePage({
  snapshot,
  workspace,
  api,
  controls,
  open,
  gone,
  review,
  reviewed,
}: {
  snapshot: Snapshot;
  workspace: WorkspaceInfo;
  api: Api;
  controls: Controls;
  open: (label: string, edit?: boolean) => void;
  gone: () => void;
  review: boolean;
  reviewed: () => void;
}) {
  const [dialog, setDialog] = useState<"check" | "add" | "details" | "delete" | undefined>(review ? "check" : undefined);
  useEffect(() => {
    if (review) reviewed();
  }, [review, reviewed]);
  const edit = snapshot.canEdit;
  return (
    <div className="page">
      <div className="page-head">
        <div className="head-text">
          <h1>
            <WorkspaceIcon icon={workspace.icon} size={20} />
            {workspace.name}
          </h1>
          {workspace.notes ? <div className="sub">{workspace.notes}</div> : null}
          <div className="ws-where">
            {workspace.repo?.url ? (
              <a className="ws-repo" href={workspace.repo.url} target="_blank" rel="noreferrer" title={`Open ${workspace.repo.url}`}>
                <Icon name={workspace.repo.host === "github.com" ? "github" : workspace.repo.host?.includes("gitlab") ? "gitlab" : "repo"} size={14} />
                {workspace.repo.name}
              </a>
            ) : null}
            {workspace.repo?.branch ? (
              <span className="ws-branch" title="The branch checked out now">
                <Icon name="branch" size={14} />
                {workspace.repo.branch}
              </span>
            ) : null}
            <RevealButton path={workspace.file} act={controls.act} label={workspace.personal ? "Personal workspace" : tildify(workspace.file.replace(/[/\\][^/\\]+$/, ""))} title={workspace.personal ? "Show its file" : "Open the project folder"} />
          </div>
        </div>
        <div className="buttons">
          <button className="button" onClick={() => setDialog("check")}>
            <Icon name="check" size={14} />
            Check
          </button>
          <button className="ghost" title={edit ? "Add a pipeline" : snapshot.editNote ?? ""} disabled={!edit} onClick={() => setDialog("add")}>
            <Icon name="add" />
          </button>
          <button className="ghost" title={edit ? "Name, icon and notes" : snapshot.editNote ?? ""} disabled={!edit} onClick={() => setDialog("details")}>
            <Icon name="edit" />
          </button>
          <button className="ghost" title={edit ? "Delete the workspace" : snapshot.editNote ?? ""} disabled={!edit} onClick={() => setDialog("delete")}>
            <Icon name="remove" />
          </button>
        </div>
      </div>
      {workspace.trust !== "trusted" ? (
        <div className="notice">
          <Icon name="warning" size={14} />
          <span className="grow">{workspace.trust === "stale" ? "This file changed since you trusted it, so its commands wait." : "This file's commands aren't allowed to run yet."}</span>
          <button className="button" onClick={() => setDialog("check")}>
            <Icon name="trust" size={14} />
            Review and trust
          </button>
        </div>
      ) : null}
      {workspace.pipelines.length === 0 ? (
        <Empty icon="pipeline" title="No pipelines yet" text="A pipeline is what it takes to start something: the database, then the API, then the app in the browser.">
          {edit ? (
            <button className="button primary" onClick={() => setDialog("add")}>
              <Icon name="add" size={14} />
              Add a pipeline
            </button>
          ) : null}
        </Empty>
      ) : (
        <div className="list">
          {workspace.pipelines.map((pipeline, at) => (
            <PipelineRow
              key={pipeline.label}
              workspace={workspace}
              pipeline={pipeline}
              open={() => open(pipeline.label)}
              controls={controls}
              move={edit ? (by) => controls.act({ kind: "edit", edit: { op: "pipeline-move", file: workspace.file, pipeline: pipeline.label, by } }) : undefined}
              first={at === 0}
              last={at === workspace.pipelines.length - 1}
            />
          ))}
        </div>
      )}
      {dialog === "check" ? <CheckPanel api={api} file={workspace.file} controls={controls} close={() => setDialog(undefined)} /> : null}
      {dialog === "add" ? (
        <PipelineDialog
          workspaceName={workspace.name}
          taken={workspace.pipelines.map((entry) => entry.label)}
          close={() => setDialog(undefined)}
          submit={(values, failed) =>
            controls.act({ kind: "edit", edit: { op: "pipeline-add", file: workspace.file, ...values } }, (answer) => {
              if (!answer.ok) return failed(answer.errors ?? {});
              setDialog(undefined);
              open(values.label, true);
            })
          }
        />
      ) : null}
      {dialog === "details" ? (
        <WorkspaceDialog
          title="Edit workspace"
          action="Save"
          initial={{ name: workspace.ownName ?? workspace.name, icon: workspace.icon ?? "", notes: workspace.notes ?? "" }}
          close={() => setDialog(undefined)}
          submit={(values, failed) =>
            controls.act({ kind: "edit", edit: { op: "workspace-details", file: workspace.file, ...values } }, (answer) => (answer.ok ? setDialog(undefined) : failed(answer.errors ?? {})))
          }
        />
      ) : null}
      {dialog === "delete" ? (
        <Confirm
          title={`Delete ${workspace.name}?`}
          text={
            workspace.personal ? (
              <>
                This removes the workspace <strong>{workspace.name}</strong> and its {plural(workspace.pipelines.length, "pipeline")}.
              </>
            ) : (
              <>
                This deletes the project's <strong>.wisp.json</strong> for good, with its {plural(workspace.pipelines.length, "pipeline")}. The rest of the project is left alone.
              </>
            )
          }
          details={
            <>
              <span className="inline-cell">
                <span className="mono">{tildify(workspace.file)}</span>
                <RevealButton path={workspace.file} act={controls.act} />
              </span>
              {workspace.pipelines.some((entry) => entry.status.running > 0) ? (
                <span className="warning-text">
                  <Icon name="warning" size={14} />
                  Some of it is running. It keeps running; stop it from Running if you want it gone too.
                </span>
              ) : null}
            </>
          }
          action="Delete workspace"
          danger
          typed={workspace.name}
          close={() => setDialog(undefined)}
          confirm={() => controls.act({ kind: "edit", edit: { op: "workspace-delete", file: workspace.file } }, (answer) => answer.ok && gone())}
        />
      ) : null}
    </div>
  );
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function WorkspaceDialog({
  title,
  hint,
  action,
  initial = { name: "", icon: "", notes: "" },
  close,
  submit,
}: {
  title: string;
  hint?: string;
  action: string;
  initial?: { name: string; icon: string; notes: string };
  close: () => void;
  submit: (values: { name: string; icon: string; notes: string }, failed: (errors: Record<string, string>) => void) => void;
}) {
  return (
    <Modal title={title} close={close}>
      {hint ? <p className="modal-hint">{hint}</p> : null}
      <WorkspaceForm action={action} initial={initial} close={close} submit={submit} />
    </Modal>
  );
}

function WorkspaceForm({
  action,
  initial,
  close,
  submit,
}: {
  action: string;
  initial: { name: string; icon: string; notes: string };
  close: () => void;
  submit: (values: { name: string; icon: string; notes: string }, failed: (errors: Record<string, string>) => void) => void;
}) {
  const [name, setName] = useState(initial.name);
  const [icon, setIcon] = useState(initial.icon);
  const [notes, setNotes] = useState(initial.notes);
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return setErrors({ name: "A workspace needs a name" });
          submit({ name: name.trim(), icon: icon.trim(), notes: notes.trim() }, setErrors);
        }}
      >
        <div className={`field ${errors["name"] ? "has-error" : ""}`}>
          <label className="field-label" htmlFor="workspace-name">
            Name
          </label>
          <div className="name-row">
            <EmojiButton value={icon.trim()} pick={setIcon} fallback={<Icon name="workspace" size={18} className="secondary" />} />
            <input id="workspace-name" autoComplete="off" data-1p-ignore autoFocus value={name} placeholder="Homelab" onChange={(event) => setName(event.target.value)} />
          </div>
          {errors["name"] ? <span className="field-error">{errors["name"]}</span> : null}
        </div>
        <Field label="Notes (optional)" hint="One line on what it is for, shown under its name">
          <input autoComplete="off" data-1p-ignore value={notes} placeholder="The servers at home" onChange={(event) => setNotes(event.target.value)} />
        </Field>
        <div className="actions">
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!name.trim()}>
            {action}
          </button>
        </div>
      </form>
    </>
  );
}

function NewWorkspace({ api, controls, close, done }: { api: Api; controls: Controls; close: () => void; done: (file: string, fromFolder: boolean) => void }) {
  const [kind, setKind] = useState<"personal" | "project">("project");
  return (
    <Modal title="New workspace" close={close}>
      <div className="segmented choice" role="group" aria-label="Kind of workspace">
        <button type="button" className={kind === "project" ? "on" : ""} onClick={() => setKind("project")}>
          From a project folder
        </button>
        <button type="button" className={kind === "personal" ? "on" : ""} onClick={() => setKind("personal")}>
          Personal
        </button>
      </div>
      {kind === "project" ? (
        <ProjectSetup
          api={api}
          close={close}
          submit={(values, failed) =>
            controls.act({ kind: "edit", edit: { op: "workspace-init", ...values } }, (answer) => {
              if (!answer.ok) return failed(answer.message ?? "It couldn't be set up");
              if (answer.file) done(answer.file, true);
            })
          }
        />
      ) : (
        <WorkspaceForm
          action="Create"
          initial={{ name: "", icon: "", notes: "" }}
          close={close}
          submit={(values, failed) =>
            controls.act({ kind: "edit", edit: { op: "workspace-create", ...values } }, (answer) => {
              if (!answer.ok) return failed(answer.errors ?? {});
              if (answer.file) done(answer.file, false);
            })
          }
        />
      )}
    </Modal>
  );
}


function PipelineDialog({ workspaceName, taken, close, submit }: { workspaceName: string; taken: string[]; close: () => void; submit: (values: { label: string; slug: string; notes: string }, failed: (errors: Record<string, string>) => void) => void }) {
  const [label, setLabel] = useState("");
  const [own, setOwn] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const slug = own.trim() || slugify(label);
  const clash = taken.some((other) => other.toLowerCase() === label.trim().toLowerCase()) ? "A pipeline here already has that name" : undefined;
  return (
    <Modal title="New pipeline" close={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!label.trim() || clash) return;
          submit({ label: label.trim(), slug: own.trim(), notes: notes.trim() }, setErrors);
        }}
      >
        <Field label="Name" hint="Short: it is what you type to run it" error={clash ?? errors["label"]}>
          <input autoComplete="off" data-1p-ignore autoFocus value={label} placeholder="Dev" onChange={(event) => setLabel(event.target.value)} />
        </Field>
        <Field label="Slug (optional)" hint="What scripts and cron lines type. Left empty, it follows the name." error={errors["slug"]}>
          <input autoComplete="off" data-1p-ignore spellCheck={false} value={own} placeholder={slugify(label) || "from the name"} onChange={(event) => {
              setOwn(event.target.value);
              setErrors(({ slug: _slug, ...rest }) => rest);
            }}
          />
        </Field>
        {slug && !clash && !errors["slug"] ? (
          <div className="slug-preview">
            Runs with <code>{runCommand(workspaceName, slug)}</code>
          </div>
        ) : null}
        <Field label="Notes (optional)" hint="One line on what it does">
          <input autoComplete="off" data-1p-ignore value={notes} placeholder="Postgres, then the API, then the app" onChange={(event) => setNotes(event.target.value)} />
        </Field>
        <div className="actions">
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!label.trim() || Boolean(clash)}>
            Create and add steps
          </button>
        </div>
      </form>
    </Modal>
  );
}

function stateOf(pipeline: PipelineInfo): { dot: string; text: string } | undefined {
  const { status } = pipeline;
  if (status.failing > 0) return { dot: "bad", text: `${status.failing} failing` };
  if (status.total === 0) return undefined;
  if (status.running === status.total) return { dot: "good", text: "Up" };
  if (status.running > 0) return { dot: "busy", text: `${status.running} of ${status.total} up` };
  return { dot: "", text: "Stopped" };
}

function PipelineRow({
  workspace,
  pipeline,
  open,
  controls,
  move,
  first,
  last,
}: {
  workspace: WorkspaceInfo;
  pipeline: PipelineInfo;
  open: () => void;
  controls: Controls;
  move: ((by: -1 | 1) => void) | undefined;
  first: boolean;
  last: boolean;
}) {
  const state = stateOf(pipeline);
  const up = pipeline.status.total > 0 && pipeline.status.running > 0;
  const blocked = pipeline.waitingForTrust > 0;
  const request = { file: workspace.file, pipeline: pipeline.label };
  const lastRun = pipeline.lastRun;

  return (
    <div className="pipe">
      <div className="pipe-row" onClick={open}>
        <Icon name="pipeline" className="secondary" />
        <div className="pipe-name">
          <div className="title">{pipeline.label}</div>
          {pipeline.notes ? <div className="notes">{pipeline.notes}</div> : null}
        </div>
        <div className="pipe-state">
          {state ? (
            <>
              <span className="dot-cell">
                <span className={`dot ${state.dot}`} />
              </span>
              {state.text}
            </>
          ) : lastRun ? (
            <>
              <StatusIcon status={lastRun.running ? "running" : lastRun.cancelled ? "cancelled" : lastRun.ok ? "ok" : "failed"} size={14} />
              {since(lastRun.startedAt)}
            </>
          ) : (
            <span className="dimmed">Never run</span>
          )}
        </div>
        <div className="buttons" onClick={(event) => event.stopPropagation()}>
          {move ? (
            <span className="row-moves">
              <button className="ghost small" title="Move up" disabled={first} onClick={() => move(-1)}>
                <Icon name="up" size={14} />
              </button>
              <button className="ghost small" title="Move down" disabled={last} onClick={() => move(1)}>
                <Icon name="open" size={14} />
              </button>
            </span>
          ) : null}
          {up ? (
            <>
              <button className="ghost" title="Restart" disabled={blocked} onClick={() => controls.run({ ...request, restart: true })}>
                <Icon name="restart" />
              </button>
              <button className="ghost" title="Stop" onClick={() => controls.stopPipeline(workspace.file, pipeline.label)}>
                <Icon name="stop" />
              </button>
            </>
          ) : null}
          <button className="ghost" title={blocked ? "Needs wisp trust first" : "Run"} disabled={blocked} onClick={() => controls.run(request)}>
            <Icon name="run" />
          </button>
        </div>
      </div>
    </div>
  );
}

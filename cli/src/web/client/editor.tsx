import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { slugify } from "../../core/text/slug.js";

import type { ActionAnswer, Edit, EditorPipeline, EditorStep, FormField, StepKindInfo } from "../protocol.js";
import type { Api } from "./api.js";
import type { Controls } from "./App.js";
import { Icon, kindIcon } from "./icons.js";
import { Confirm, Empty, Field, Hint, Modal, MultiSelect } from "./ui.js";

export function Editor({ api, controls, file, label, renamed, deleted, usedBy }: { api: Api; controls: Controls; file: string; label: string; renamed: (label: string, editing?: boolean) => void; deleted: () => void; usedBy: string[] }) {
  const [pipeline, setPipeline] = useState<EditorPipeline | null>();
  const [stepForm, setStepForm] = useState<{ step?: EditorStep; kind?: string; at?: number }>();
  const [inputForm, setInputForm] = useState<{ previous?: string; values: Record<string, string> }>();
  const [removing, setRemoving] = useState<"pipeline" | { step: number } | { input: string }>();

  const load = useCallback(() => void api.editor(file, label).then(setPipeline).catch(() => setPipeline(null)), [api, file, label]);
  useEffect(load, [load]);

  const change = (edit: Edit, done?: (answer: ActionAnswer) => void) =>
    controls.act({ kind: "edit", edit }, (answer) => {
      done?.(answer);
      if (answer.ok) load();
    });

  if (pipeline === undefined) return <div className="empty small">Reading the pipeline</div>;
  if (pipeline === null) return <Empty compact icon="warning" title="It isn't in the file any more" text="Someone changed the file, or renamed the pipeline. Go back and pick it again." />;

  const base = { file, pipeline: pipeline.label };
  return (
    <div className="editor">
      <section className="editor-section">
        <div className="section-head">
          <div className="section-title">Steps</div>
          {pipeline.steps.length > 0 ? (
            <button className="button" onClick={() => setStepForm({})}>
              <Icon name="add" size={14} />
              Add a step
            </button>
          ) : null}
        </div>
        {pipeline.steps.length === 0 ? (
          <Empty compact icon="pipeline" title="No steps yet" text="Start with a command, Docker services or another pipeline; then what to wait for and what to open.">
            <button className="button primary" onClick={() => setStepForm({})}>
              <Icon name="add" size={14} />
              Add the first step
            </button>
          </Empty>
        ) : null}
        <div className="edit-list">
          {pipeline.steps.map((step) => (
            <div key={step.index} className="edit-row clickable" onClick={() => setStepForm({ step, ...(step.kind ? { kind: step.kind } : {}) })}>
              <span className="edit-number">{step.index + 1}</span>
              <Icon name={kindIcon(step.kind)} className="secondary" />
              <div className="edit-text">
                <div>{step.text}</div>
                {step.after.length > 0 ? <div className="dimmed small-text">waits for {step.after.map((at) => pipeline.steps[at]?.name ?? `step ${at + 1}`).join(", ")}</div> : null}
              </div>
              <div className="buttons row-tools" onClick={(event) => event.stopPropagation()}>
                <button className="ghost" title="Move up" disabled={step.index === 0} onClick={() => change({ op: "step-move", ...base, index: step.index, by: -1 })}>
                  <Icon name="up" size={14} />
                </button>
                <button className="ghost" title="Move down" disabled={step.index === pipeline.steps.length - 1} onClick={() => change({ op: "step-move", ...base, index: step.index, by: 1 })}>
                  <Icon name="open" size={14} />
                </button>
                <button className="ghost" title="Edit" onClick={() => setStepForm({ step, ...(step.kind ? { kind: step.kind } : {}) })}>
                  <Icon name="edit" size={14} />
                </button>
                <button className="ghost" title="Remove" onClick={() => setRemoving({ step: step.index })}>
                  <Icon name="remove" size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="editor-section">
        <div className="section-head">
          <div className="section-title">Inputs it asks for</div>
          {pipeline.inputs.length > 0 ? (
            <button className="button" onClick={() => setInputForm({ values: { name: "", ask: "", choices: "", default: "" } })}>
              <Icon name="add" size={14} />
              Add an input
            </button>
          ) : null}
        </div>
        {pipeline.inputs.length === 0 ? (
          <Empty
            compact
            icon="keys"
            title="No inputs"
            text={
              <>
                An input is a value it asks for each run, like which environment; steps use it as <code>{"{{name}}"}</code>.
              </>
            }
          >
            <button className="button" onClick={() => setInputForm({ values: { name: "", ask: "", choices: "", default: "" } })}>
              <Icon name="add" size={14} />
              Add an input
            </button>
          </Empty>
        ) : null}
        <div className="edit-list">
          {pipeline.inputs.map((input) => (
            <div key={input.name} className="edit-row clickable" onClick={() => setInputForm({ previous: input.name, values: input.values })}>
              <code>{`{{${input.name}}}`}</code>
              <div className="edit-text secondary">
                {[input.values["ask"], input.values["choices"] ? `one of ${input.values["choices"]}` : "", input.values["default"] ? `default ${input.values["default"]}` : ""].filter(Boolean).join(" · ")}
              </div>
              <div className="buttons row-tools" onClick={(event) => event.stopPropagation()}>
                <button className="ghost" title="Edit" onClick={() => setInputForm({ previous: input.name, values: input.values })}>
                  <Icon name="edit" size={14} />
                </button>
                <button className="ghost" title="Remove" onClick={() => setRemoving({ input: input.name })}>
                  <Icon name="remove" size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="editor-section">
        <div className="section-title">Settings</div>
        <Settings pipeline={pipeline} change={change} renamed={renamed} />
      </section>

      <section className="editor-section danger-zone">
        <div className="danger-text">
          <div className="section-title">Delete this pipeline</div>
          <div className="secondary small-text">Its steps and inputs go from the file. Its past runs stay in History.</div>
        </div>
        <button className="button danger" onClick={() => setRemoving("pipeline")}>
          <Icon name="remove" size={14} />
          Delete
        </button>
      </section>

      {stepForm ? (
        <StepDialog
          api={api}
          pipeline={pipeline}
          {...(stepForm.step ? { step: stepForm.step } : {})}
          {...(stepForm.kind ? { kind: stepForm.kind } : {})}
          close={() => setStepForm(undefined)}
          save={(kind, values, after, done) => {
            const step = stepForm.step;
            const edit: Edit = step ? { op: "step-replace", ...base, index: step.index, kind, values } : { op: "step-add", ...base, kind, values };
            change(edit, (answer) => {
              done(answer);
              if (!answer.ok) return;
              const index = step ? step.index : pipeline.steps.length;
              const before = step?.after ?? [];
              if (after.join() !== before.join()) change({ op: "step-after", ...base, index, on: after });
              setStepForm(undefined);
            });
          }}
        />
      ) : null}

      {inputForm ? (
        <InputDialog
          values={inputForm.values}
          editing={inputForm.previous !== undefined}
          close={() => setInputForm(undefined)}
          save={(values, done) =>
            change({ op: "input-set", ...base, ...(inputForm.previous !== undefined ? { previous: inputForm.previous } : {}), values }, (answer) => {
              done(answer);
              if (answer.ok) setInputForm(undefined);
            })
          }
        />
      ) : null}

      {removing === "pipeline" ? (
        <Confirm
          title={`Delete ${pipeline.label}?`}
          text={
            <>
              <strong>{pipeline.label}</strong> and its {pipeline.steps.length === 1 ? "step" : `${pipeline.steps.length} steps`} go from the file. Its past runs stay in History, and what it started keeps running.
            </>
          }
          details={
            usedBy.length > 0 ? (
              <span className="warning-text">
                <Icon name="warning" size={14} />
                {usedBy.join(" and ")} {usedBy.length === 1 ? "runs" : "run"} it as a step, and will fail until you change {usedBy.length === 1 ? "it" : "them"}.
              </span>
            ) : undefined
          }
          action="Delete pipeline"
          danger
          close={() => setRemoving(undefined)}
          confirm={() => change({ op: "pipeline-delete", ...base }, (answer) => answer.ok && deleted())}
        />
      ) : removing && "step" in removing ? (
        <Confirm
          title={`Remove step ${removing.step + 1}?`}
          text="It goes from the pipeline. Steps that waited for it start without it."
          details={<span className="mono">{pipeline.steps[removing.step]?.text ?? ""}</span>}
          action="Remove step"
          danger
          close={() => setRemoving(undefined)}
          confirm={() => change({ op: "step-remove", ...base, index: removing.step })}
        />
      ) : removing && "input" in removing ? (
        <Confirm
          title={`Remove the input ${removing.input}?`}
          text="It stops being asked for."
          details={(() => {
            const users = pipeline.steps.filter((step) => Object.values(step.values).some((value) => value.includes(`{{${removing.input}}}`)));
            return users.length > 0 ? (
              <span className="warning-text">
                <Icon name="warning" size={14} />
                {users.map((step) => step.name).join(", ")} still {users.length === 1 ? "uses" : "use"} <code>{`{{${removing.input}}}`}</code>, and will be sent it as written.
              </span>
            ) : undefined;
          })()}
          action="Remove input"
          danger
          close={() => setRemoving(undefined)}
          confirm={() => change({ op: "input-remove", ...base, name: removing.input })}
        />
      ) : null}
    </div>
  );
}

function Settings({ pipeline, change, renamed }: { pipeline: EditorPipeline; change: (edit: Edit, done?: (answer: ActionAnswer) => void) => void; renamed: (label: string, editing?: boolean) => void }) {
  const [label, setLabel] = useState(pipeline.label);
  const [slug, setSlug] = useState(pipeline.slug ?? "");
  const [notes, setNotes] = useState(pipeline.notes ?? "");
  const [confirm, setConfirm] = useState(pipeline.confirm ?? "");
  useEffect(() => setLabel(pipeline.label), [pipeline.label]);
  useEffect(() => setSlug(pipeline.slug ?? ""), [pipeline.slug]);
  useEffect(() => setNotes(pipeline.notes ?? ""), [pipeline.notes]);
  useEffect(() => setConfirm(pipeline.confirm ?? ""), [pipeline.confirm]);
  const base = { file: pipeline.file, pipeline: pipeline.label };
  const sent = useRef<Partial<Record<"label" | "slug" | "notes" | "confirm", string>>>({});

  const commit = (field: "label" | "slug" | "notes" | "confirm", editing = true, then: () => void = () => undefined): void => {
    const values = { label, slug, notes, confirm };
    const saved = { label: pipeline.label, slug: pipeline.slug ?? "", notes: pipeline.notes ?? "", confirm: pipeline.confirm ?? "" };
    const next = values[field].trim();
    if (next === saved[field] || next === sent.current[field] || (field === "label" && !next)) {
      if (field === "label" && !next) setLabel(pipeline.label);
      return then();
    }
    sent.current[field] = next;
    const undo = (answer: ActionAnswer) => {
      delete sent.current[field];
      then();
      if (answer.ok) return;
      if (field === "label") setLabel(pipeline.label);
      else if (field === "slug") setSlug(saved.slug);
      else if (field === "notes") setNotes(saved.notes);
      else setConfirm(saved.confirm);
    };
    if (field === "label") return change({ op: "pipeline-rename", ...base, label: next }, (answer) => (undo(answer), answer.ok && renamed(next, editing)));
    if (field === "slug") return change({ op: "pipeline-slug", ...base, slug: next }, undo);
    if (field === "notes") return change({ op: "pipeline-notes", ...base, notes: next }, undo);
    change({ op: "pipeline-confirm", ...base, question: next }, undo);
  };
  const flush = useRef<() => void>(() => undefined);
  flush.current = () => commit("slug", false, () => commit("notes", false, () => commit("confirm", false, () => commit("label", false))));
  useEffect(() => () => flush.current(), []);

  const text = (field: "label" | "slug" | "notes" | "confirm", value: string, set: (value: string) => void, placeholder?: string) => (
    <input
      autoComplete="off"
      data-1p-ignore
      value={value}
      {...(placeholder ? { placeholder } : {})}
      onChange={(event) => set(event.target.value)}
      onBlur={() => commit(field)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );

  const row = (title: string, hint: string, control: ReactNode) => (
    <label className="setting">
      <span className="setting-text">
        <span className="setting-title">{title}</span>
        <span className="setting-hint">{hint}</span>
      </span>
      <span className="setting-control">{control}</span>
    </label>
  );

  return (
    <div className="settings-list">
      {row("Name", "What you see, and what you type to run it. Keep it short.", text("label", label, setLabel))}
      {row("Slug", "What scripts and cron lines type. Left empty, it follows the name.", text("slug", slug, setSlug, slugify(label) || "from the name"))}
      {row("Notes", "One line on what it is for, shown under its name.", text("notes", notes, setNotes, "Postgres, then the API, then the app"))}
      {row("Ask first", "A question it asks before it runs. Empty, it just runs.", text("confirm", confirm, setConfirm, "Deploy to {{env}}?"))}
      <label className="setting">
        <span className="setting-text">
          <span className="setting-title">Carry on after a failure</span>
          <span className="setting-hint">Off, it stops at the first step that fails.</span>
        </span>
        <span className="setting-control switch-cell">
          <input type="checkbox" className="switch" checked={pipeline.keepGoing} onChange={(event) => change({ op: "pipeline-keep-going", ...base, on: event.target.checked })} />
        </span>
      </label>
    </div>
  );
}

const PATHS: Record<string, "folder" | "file"> = { cwd: "folder", folder: "folder", compose: "file", file: "file" };

function StepDialog({
  api,
  pipeline,
  step,
  kind: startKind,
  close,
  save,
}: {
  api: Api;
  pipeline: EditorPipeline;
  step?: EditorStep;
  kind?: string;
  close: () => void;
  save: (kind: string, values: Record<string, string>, after: number[], done: (answer: ActionAnswer) => void) => void;
}) {
  const [kind, setKind] = useState<string | undefined>(startKind);
  const [values, setValues] = useState<Record<string, string>>(step?.values ?? {});
  const [after, setAfter] = useState<number[]>(step?.after ?? []);
  const [fields, setFields] = useState<FormField[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const asked = useRef(0);

  useEffect(() => {
    if (!kind) return;
    const id = (asked.current += 1);
    const timer = window.setTimeout(
      () =>
        void api.stepForm(kind, values).then((form) => {
          if (id !== asked.current) return;
          setFields(form.fields);
          setErrors(form.errors);
        }),
      120,
    );
    return () => window.clearTimeout(timer);
  }, [api, kind, values]);

  if (!kind) return <KindPicker kinds={pipeline.kinds} close={close} choose={setKind} />;

  const title = pipeline.kinds.find((entry) => entry.kind === kind)?.title ?? "Step";
  const others = pipeline.steps.filter((other) => other.index !== step?.index);
  const filled = { ...Object.fromEntries(fields.flatMap((field) => (field.guess && !values[field.key] ? [[field.key, field.guess]] : []))), ...values };

  return (
    <Modal title={step ? `Edit: ${title}` : title} close={close} wide>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (Object.keys(errors).length > 0) return;
          save(kind, filled, after, (answer) => answer.errors && setErrors(answer.errors));
        }}
      >
        <div className="form-grid">
          {fields.map((field, at) => (
            <Field key={field.key} label={`${field.label}${field.required ? "" : " (optional)"}`} hint={field.hint} error={tried ? errors[field.key] : undefined}>
              {field.choices ? (
                <select className={filled[field.key] ? "" : "unset"} value={filled[field.key] ?? ""} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}>
                  {!filled[field.key] ? <option value="">Choose</option> : null}
                  {field.choices.map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              ) : kind === "pipeline" && field.key === "pipeline" ? (
                <select autoFocus className={values[field.key] ? "" : "unset"} value={values[field.key] ?? ""} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}>
                  <option value="">Choose a pipeline</option>
                  {pipeline.pipelines.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              ) : PATHS[field.key] ? (
                <span className="folder-row">
                  <input autoComplete="off" data-1p-ignore spellCheck={false} autoFocus={at === 0} value={values[field.key] ?? ""} placeholder={field.placeholder ?? ""} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} />
                  <button
                    type="button"
                    className="button"
                    onClick={() =>
                      void api.choosePath(PATHS[field.key] as "folder" | "file", pipeline.file).then((answer) => {
                        if (answer.path) setValues({ ...values, [field.key]: answer.path });
                        else if (answer.message) setErrors({ ...errors, [field.key]: answer.message });
                      })
                    }
                  >
                    <Icon name={PATHS[field.key] === "folder" ? "workspace" : "file"} size={14} />
                    Choose…
                  </button>
                </span>
              ) : (
                <input autoComplete="off" data-1p-ignore autoFocus={at === 0} value={values[field.key] ?? ""} placeholder={field.placeholder ?? ""} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} />
              )}
            </Field>
          ))}
        </div>
        {others.length > 0 ? (
          <div className="field">
            <span className="field-label">
              Waits for
              <Hint text="It starts once these are done, or up" />
            </span>
            <MultiSelect
              label="Steps it waits for"
              placeholder="Nothing: it starts with the others"
              choices={others.map((other) => ({ value: other.index, label: other.name, hint: `step ${other.index + 1}` }))}
              selected={after}
              change={setAfter}
            />
          </div>
        ) : null}
        <div className="actions">
          {!step ? (
            <button type="button" className="button" onClick={() => setKind(undefined)}>
              Back
            </button>
          ) : null}
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            {step ? "Save" : "Add"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function KindPicker({ kinds, close, choose }: { kinds: StepKindInfo[]; close: () => void; choose: (kind: string) => void }) {
  const groups = [...new Set(kinds.map((entry) => entry.group))];
  return (
    <Modal title="Add a step" close={close} wide>
      {groups.map((group) => (
        <div key={group} className="kind-group">
          <div className="section-title">{group}</div>
          <div className="kinds">
            {kinds
              .filter((entry) => entry.group === group)
              .map((entry) => (
                <button key={entry.kind} className="kind" onClick={() => choose(entry.kind)}>
                  <Icon name={kindIcon(entry.kind)} className="secondary" />
                  <span>
                    <span className="kind-title">{entry.title}</span>
                    <span className="dimmed small-text">{entry.example}</span>
                  </span>
                </button>
              ))}
          </div>
        </div>
      ))}
    </Modal>
  );
}

function InputDialog({ values: start, editing, close, save }: { values: Record<string, string>; editing: boolean; close: () => void; save: (values: Record<string, string>, done: (answer: ActionAnswer) => void) => void }) {
  const [values, setValues] = useState(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: string) => (event: { target: { value: string } }) => setValues({ ...values, [key]: event.target.value });
  return (
    <Modal title={editing ? `Edit ${start["name"]}` : "Add an input"} close={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save(values, (answer) => setErrors(answer.errors ?? {}));
        }}
      >
        <Field label="Name" hint="Steps use it as {{name}}" error={errors["name"]}>
          <input autoComplete="off" data-1p-ignore autoFocus value={values["name"] ?? ""} placeholder="env" onChange={set("name")} />
        </Field>
        <Field label="Question (optional)" hint="What it asks each run">
          <input autoComplete="off" data-1p-ignore value={values["ask"] ?? ""} placeholder="Deploy where?" onChange={set("ask")} />
        </Field>
        <Field label="Choices (optional)" hint="Comma separated">
          <input autoComplete="off" data-1p-ignore value={values["choices"] ?? ""} placeholder="staging, production" onChange={set("choices")} />
        </Field>
        <Field label="Default (optional)" error={errors["default"]}>
          <input autoComplete="off" data-1p-ignore value={values["default"] ?? ""} placeholder="staging" onChange={set("default")} />
        </Field>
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

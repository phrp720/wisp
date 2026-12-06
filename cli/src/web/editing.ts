import { basename } from "node:path";

import * as edit from "../core/edit.js";
import { WispError } from "../core/errors.js";
import { forgetHistory } from "../core/history.js";
import { initFolder } from "./setup.js";
import type { ActionAnswer, Edit, EditorPipeline, FormField } from "./protocol.js";

export const EDIT_ELSEWHERE = "Editing needs a person at a terminal: start `wisp ui` from your own terminal to change pipelines here.";

const KINDS = new Set<string>(edit.STEP_KINDS.map((entry) => entry.kind));

function kindName(kind: string): edit.StepKindName {
  if (!KINDS.has(kind)) throw new Error(`"${kind}" isn't a kind of step`);
  return kind as edit.StepKindName;
}

export function stepForm(kind: string, values: Record<string, string>): { fields: FormField[]; errors: Record<string, string> } {
  const name = kindName(kind);
  const guessed = { ...Object.fromEntries(edit.STEP_FIELDS[name].flatMap((field) => {
    const guess = values[field.key] ? undefined : field.guess?.(values);
    return guess ? [[field.key, guess]] : [];
  })), ...values };
  const fields = edit.STEP_FIELDS[name]
    .filter((field) => !field.when || field.when(guessed))
    .map((field): FormField => {
      const guess = field.guess?.(values);
      return {
        key: field.key,
        label: field.label,
        hint: field.hint,
        required: field.required,
        ...(field.placeholder ? { placeholder: field.placeholder } : {}),
        ...(field.choices ? { choices: field.choices.map((choice) => ({ value: choice.value, label: choice.label })) } : {}),
        ...(guess ? { guess } : {}),
      };
    });
  const filled = { ...Object.fromEntries(fields.flatMap((field) => (field.guess && !values[field.key] ? [[field.key, field.guess]] : []))), ...values };
  return { fields, errors: edit.buildStep(name, filled).errors };
}

function stepName(step: edit.RawStep, at: number): string {
  for (const key of ["name", "label", "pipeline"]) if (typeof step[key] === "string" && step[key]) return step[key] as string;
  const said = edit.describeRawStep(step).trim();
  return said ? (said.length > 40 ? `${said.slice(0, 39)}…` : said) : `step ${at + 1}`;
}

export async function editor(file: string, pipeline: string, pipelines: string[]): Promise<EditorPipeline> {
  const raw = await edit.readPipeline(file, pipeline);
  const names = raw.steps.map(stepName);
  return {
    file,
    label: raw.label,
    ...(raw.slug ? { slug: raw.slug } : {}),
    ...(raw.notes ? { notes: raw.notes } : {}),
    keepGoing: raw.keepGoing === true,
    ...(typeof raw.confirm === "string" ? { confirm: raw.confirm } : raw.confirm === true ? { confirm: "Run it?" } : {}),
    inputs: Object.entries(raw.inputs ?? {}).map(([name, input]) => ({ name, values: edit.inputValues(name, input) })),
    steps: raw.steps.map((step, index) => {
      const kind = edit.stepKindOf(step);
      const waits = edit.afterOf(step);
      return {
        index,
        ...(kind ? { kind } : {}),
        text: edit.describeRawStep(step),
        name: names[index] as string,
        values: edit.stepValues(step),
        after: waits.flatMap((name) => {
          const found = raw.steps.findIndex((other, at) => at !== index && (other["name"] === name || other["label"] === name));
          return found >= 0 ? [found] : [];
        }),
      };
    }),
    kinds: edit.STEP_KINDS.map((entry) => ({ kind: entry.kind, group: entry.group, title: entry.title, example: entry.example })),
    pipelines: pipelines.filter((label) => label !== raw.label),
  };
}

export async function applyEdit(change: Edit): Promise<ActionAnswer> {
  switch (change.op) {
    case "workspace-create": {
      if (!change.name.trim()) return { ok: false, code: "INVALID_INPUT", message: "A workspace needs a name", errors: { name: "A workspace needs a name" } };
      const file = await edit.createPersonalWorkspace(change.name);
      if (change.icon?.trim() || change.notes?.trim()) await edit.setWorkspaceDetails(file, { name: change.name, icon: change.icon ?? "", notes: change.notes ?? "" });
      return { ok: true, message: "Workspace created", file };
    }
    case "workspace-init": {
      const file = await initFolder({ dir: String(change.dir ?? ""), name: String(change.name ?? ""), only: Array.isArray(change.only) ? change.only.filter((label): label is string => typeof label === "string") : [], ...(typeof change.icon === "string" ? { icon: change.icon } : {}), ...(typeof change.notes === "string" ? { notes: change.notes } : {}), agents: change.agents === true });
      return { ok: true, message: "Workspace created", file };
    }
    case "workspace-details":
      await edit.setWorkspaceDetails(change.file, { name: change.name, icon: change.icon, notes: change.notes });
      return { ok: true, message: "Workspace saved" };
    case "workspace-delete":
      if (basename(change.file) === ".wisp.json") await edit.deleteProjectFile(change.file);
      else await edit.removePersonalWorkspace(change.file);
      return { ok: true, message: "Workspace deleted" };
    case "pipeline-add":
      if (!change.label.trim()) return { ok: false, code: "INVALID_INPUT", message: "A pipeline needs a name", errors: { label: "A pipeline needs a name" } };
      try {
        await edit.addPipeline(change.file, change.label.trim(), change.slug?.trim() ? { slug: change.slug.trim() } : {});
      } catch (error) {
        if (error instanceof WispError && change.slug?.trim() && /^A slug | already answers to /.test(error.message)) return { ok: false, code: error.code, message: error.message, errors: { slug: error.message } };
        throw error;
      }
      if (change.notes?.trim()) await edit.setPipelineNotes(change.file, change.label.trim(), change.notes.trim());
      return { ok: true, message: "Pipeline created" };
    case "pipeline-rename":
      if (!change.label.trim()) return { ok: false, code: "INVALID_INPUT", message: "A pipeline needs a name", errors: { label: "A pipeline needs a name" } };
      await edit.renamePipeline(change.file, change.pipeline, change.label.trim());
      return { ok: true, message: "Pipeline saved" };
    case "pipeline-notes":
      await edit.setPipelineNotes(change.file, change.pipeline, change.notes);
      return { ok: true, message: "Pipeline saved" };
    case "pipeline-slug":
      await edit.setSlug(change.file, change.pipeline, change.slug);
      return { ok: true, message: "Pipeline saved" };
    case "pipeline-delete":
      await edit.removePipeline(change.file, change.pipeline);
      return { ok: true, message: "Pipeline deleted" };
    case "pipeline-move":
      await edit.movePipeline(change.file, change.pipeline, change.by === -1 ? -1 : 1);
      return { ok: true };
    case "pipeline-keep-going":
      await edit.setKeepGoing(change.file, change.pipeline, change.on);
      return { ok: true, message: "Pipeline saved" };
    case "pipeline-confirm":
      await edit.setConfirm(change.file, change.pipeline, change.question);
      return { ok: true, message: "Pipeline saved" };
    case "input-set": {
      const current = await edit.readPipeline(change.file, change.pipeline);
      const taken = Object.keys(current.inputs ?? {}).filter((name) => name !== change.previous);
      const built = edit.buildInput(change.values, taken);
      if ("errors" in built) return { ok: false, code: "INVALID_INPUT", message: "Check the input's fields", errors: built.errors };
      await edit.setInput(change.file, change.pipeline, change.previous, built.name, built.input);
      return { ok: true, message: "Input saved" };
    }
    case "input-remove":
      await edit.removeInput(change.file, change.pipeline, change.name);
      return { ok: true, message: "Input removed" };
    case "step-add":
    case "step-replace": {
      const built = edit.buildStep(kindName(change.kind), change.values);
      if (!built.step) return { ok: false, code: "INVALID_INPUT", message: "Check the step's fields", errors: built.errors };
      if (change.op === "step-add") await edit.addStep(change.file, change.pipeline, built.step, change.at);
      else await edit.replaceStep(change.file, change.pipeline, change.index, built.step);
      return { ok: true, message: change.op === "step-add" ? "Step added" : "Step saved" };
    }
    case "step-remove":
      await edit.removeStep(change.file, change.pipeline, change.index);
      return { ok: true, message: "Step removed" };
    case "step-move":
      await edit.moveStep(change.file, change.pipeline, change.index, change.by === -1 ? -1 : 1);
      return { ok: true };
    case "step-after":
      await edit.setAfter(change.file, change.pipeline, change.index, change.on.filter((at) => Number.isInteger(at)));
      return { ok: true, message: "Step saved" };
    case "history-forget": {
      const { removed, running } = await forgetHistory({ ids: change.ids });
      return { ok: true, message: running.length > 0 ? "Run kept: it is still going" : removed.length === 1 ? "Run deleted" : `${removed.length} runs deleted` };
    }
    default:
      return { ok: false, code: "INVALID_INPUT", message: "Wisp doesn't know that change" };
  }
}

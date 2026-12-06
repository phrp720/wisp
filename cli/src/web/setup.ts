import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { recordProject } from "../core/config.js";
import { WispError } from "../core/errors.js";
import { draftProject, emptyProject, writeProjectDraft } from "../core/init/scaffold.js";
import { expandHome, tildify } from "../core/paths.js";
import { findProjectFile, PROJECT_FILE } from "../core/project/index.js";
import { setupSuggestion } from "../tui/services.js";
import { setWorkspaceDetails } from "../core/edit.js";
import { writeAgentNotes } from "../core/agents.js";
import type { SetupDraft } from "./protocol.js";

export async function setupDraft(typed: string): Promise<SetupDraft> {
  const dir = resolve(expandHome(typed.trim()));
  if (!typed.trim()) return { ok: false, message: "Which folder? Type its path" };
  const found = await stat(dir).catch(() => undefined);
  if (!found?.isDirectory()) return { ok: false, message: `There is no folder at ${tildify(dir)}` };
  if (dir === resolve(homedir()) || dir === resolve("/")) return { ok: false, message: "That folder holds projects, it isn't one. Pick the project's own folder" };
  const governing = await findProjectFile(dir);
  if (governing === join(dir, PROJECT_FILE)) return { ok: false, existing: governing, message: `${tildify(dir)} is set up already: it has a ${PROJECT_FILE}` };
  const draft = await draftProject(dir);
  const suggestion = setupSuggestion(dir, draft);
  return {
    ok: true,
    dir,
    shown: tildify(dir),
    name: suggestion.name,
    found: suggestion.found,
    pipelines: suggestion.pipelines,
    ...(governing ? { inside: tildify(governing) } : {}),
  };
}

export async function initFolder(change: { dir: string; name: string; only: string[]; icon?: string; notes?: string; agents?: boolean }): Promise<string> {
  const checked = await setupDraft(change.dir);
  if (!checked.ok) throw new WispError(checked.message, "INVALID_INPUT");
  const dir = checked.dir;
  const name = change.name.trim();
  const draft = change.only.length === 0 ? emptyProject(dir, name || undefined) : await draftProject(dir, { ...(name ? { name } : {}), only: change.only });
  const file = await writeProjectDraft(draft);
  if (change.icon?.trim() || change.notes?.trim()) await setWorkspaceDetails(file, { name: name || checked.name, icon: change.icon ?? "", notes: change.notes ?? "" });
  await recordProject(file).catch(() => undefined);
  if (change.agents) await writeAgentNotes(dir);
  return file;
}


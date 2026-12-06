import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const START = "<!-- wisp:agents start -->";
const END = "<!-- wisp:agents end -->";

export const AGENT_NOTES = `${START}
## Running commands with Wisp

This project uses [Wisp](https://willowisp.dev). Start what you run through it, so the person sees it live in \`wisp ui\`, with its output, and in History afterwards:

- A one-off command (a test file, a script): \`wisp exec -- <command>\`. It prints the output and exits with the command's own code.
- Anything that keeps running (a dev server, a watcher): \`wisp exec -d --name <name> -- <command>\`. Read it with \`wisp logs <name>\`; \`wisp ps --json\` lists what is running.
- The project's own pipelines: \`wisp show --json\` lists them, \`wisp run <pipeline>\` runs one.
- Before you finish, stop what you started: \`wisp stop --session\`.

\`wisp spec\` is the whole reference.
${END}`;

export type NoteChange = "created" | "added" | "updated" | "unchanged" | "removed" | "skipped";

export interface NoteFile {
  file: string;
  change: NoteChange;
  why?: string;
}

const TARGETS = ["AGENTS.md", "CLAUDE.md"];

export async function writeAgentNotes(folder: string, options: { remove?: boolean; dryRun?: boolean } = {}): Promise<NoteFile[]> {
  const results: NoteFile[] = [];
  for (const name of TARGETS) {
    const file = join(folder, name);
    const before = await readFile(file, "utf8").catch(() => undefined);
    const { text, change, why } = noted(name, before, options.remove ?? false);
    if (text !== undefined && text !== before && !options.dryRun) await (text === "" ? rm(file, { force: true }) : writeFile(file, text, "utf8"));
    if (change !== "skipped" || before !== undefined) results.push({ file, change, ...(why ? { why } : {}) });
  }
  return results;
}

export function noted(name: string, before: string | undefined, remove: boolean): { text?: string; change: NoteChange; why?: string } {
  const at = before?.indexOf(START) ?? -1;
  const end = before?.indexOf(END, at) ?? -1;
  const has = before !== undefined && at >= 0 && end > at;
  if (remove) {
    if (!has) return { change: "skipped", why: "no Wisp section" };
    const rest = [before.slice(0, at).replace(/\s+$/, ""), before.slice(end + END.length).replace(/^\s+/, "")].filter(Boolean).join("\n\n");
    return { text: rest ? `${rest}\n` : "", change: "removed" };
  }
  if (has) {
    const text = `${before.slice(0, at)}${AGENT_NOTES}${before.slice(end + END.length)}`;
    return { text, change: text === before ? "unchanged" : "updated" };
  }
  if (before === undefined) return name === "AGENTS.md" ? { text: `${AGENT_NOTES}\n`, change: "created" } : { change: "skipped", why: "not there" };
  if (name !== "AGENTS.md" && /^@AGENTS\.md\s*$/m.test(before)) return { change: "skipped", why: "it reads AGENTS.md" };
  return { text: `${before.replace(/\n*$/, "")}\n\n${AGENT_NOTES}\n`, change: "added" };
}

import { dirname, relative } from "node:path";

import { writeAgentNotes, type NoteFile } from "../../core/agents.js";
import { WispError } from "../../core/errors.js";
import { findProjectFile } from "../../core/project/index.js";
import type { CommandDef } from "../lib/define.js";
import { emitJson } from "../lib/context.js";
import { bold, dim, green } from "../lib/format.js";
import { SPEC } from "../spec.js";

export const spec: CommandDef<{ dryRun?: boolean; json?: boolean }> = {
  name: "spec",
  // `agents`, and `wisp help agents`: the names an AI agent looks for (the AGENTS-CLI idea).
  aliases: ["agents"],
  summary: "For AI agents: the full reference; `setup` tells this project's agents to run things through Wisp",
  args: [["[action]", "setup: add a Wisp section to AGENTS.md (and CLAUDE.md, if there is one); remove: take it out"]],
  options: [
    ["--dry-run", "say what would change, writing nothing"],
    ["--json", "print { files: [{ file, change }] } as JSON"],
  ],
  examples: ["wisp help agents", "wisp spec > WISP.md", "wisp agents setup", "wisp agents remove"],

  async run([action], options) {
    if (action === undefined) {
      process.stdout.write(SPEC);
      return;
    }
    if (action !== "setup" && action !== "remove") throw new WispError(`"${action}" isn't something it does: \`wisp agents setup\` or \`wisp agents remove\``, "INVALID_INPUT");
    const file = await findProjectFile();
    const folder = file ? dirname(file) : process.cwd();
    const files = await writeAgentNotes(folder, { remove: action === "remove", dryRun: options.dryRun ?? false });
    if (options.json) return emitJson({ folder, dryRun: options.dryRun ?? false, files });
    if (files.length === 0) {
      console.log(dim("No Wisp section to take out."));
      return;
    }
    for (const entry of files) console.log(line(entry, folder, options.dryRun ?? false));
    if (action === "setup" && !options.dryRun) console.log(dim("Agents reading these files now start their commands through Wisp, where you can watch them."));
  },
};

const WORDS: Record<NoteFile["change"], [done: string, would: string]> = {
  created: ["created", "would create"],
  added: ["added the Wisp section to", "would add the Wisp section to"],
  updated: ["updated the Wisp section in", "would update the Wisp section in"],
  unchanged: ["already up to date:", "already up to date:"],
  removed: ["took the Wisp section out of", "would take the Wisp section out of"],
  skipped: ["left alone:", "would leave alone:"],
};

function line(entry: NoteFile, folder: string, dryRun: boolean): string {
  const [done, would] = WORDS[entry.change];
  const name = relative(folder, entry.file) || entry.file;
  const mark = entry.change === "skipped" || entry.change === "unchanged" ? dim("·") : green("✓");
  return `${mark} ${dryRun ? would : done} ${bold(name)}${entry.why ? dim(` (${entry.why})`) : ""}`;
}

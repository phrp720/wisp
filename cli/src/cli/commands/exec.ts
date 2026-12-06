import { basename, join } from "node:path";

import { WispError } from "../../core/errors.js";
import { interpret } from "../../core/project/index.js";
import { runPlan, type PlannedStep } from "../../core/run/index.js";
import { agentName } from "../../core/system/agent.js";
import { currentOS } from "../../core/paths.js";
import { failureOutput } from "../../core/system/processes.js";
import type { SwitchTarget, TargetResult, Workspace } from "../../core/types.js";
import { slugify } from "../../core/workspaces.js";
import { emitJson, maybeProject } from "../lib/context.js";
import type { CommandDef } from "../lib/define.js";
import { dim, green, red } from "../lib/format.js";

export interface ExecOptions {
  detach?: boolean;
  name?: string;
  json?: boolean;
}

export const exec: CommandDef<ExecOptions> = {
  name: "exec",
  summary: "Run one command and keep it: its output and result in History, in Running while it goes",
  args: [["<command...>", "the command, after --"]],
  options: [
    ["-d, --detach", "run it in the background, for a server: it shows in Running, `wisp logs` reads it"],
    ["-n, --name <name>", "what to call it; the command's first words by default"],
    ["--json", "print the result as JSON"],
  ],
  examples: [
    "wisp exec -- pnpm test auth.spec.ts    # here, with its output, kept in History",
    "wisp exec -d --name api -- pnpm dev    # in the background: wisp logs api, wisp stop api",
    'wisp exec "pnpm lint && pnpm test"     # one argument is run as written, by your shell',
  ],

  async run(words, options) {
    if (words.length === 0) throw new WispError("Say what to run: `wisp exec -- <command>`", "INVALID_INPUT");
    const command = commandLine(words);
    const label = options.name?.trim() || defaultName(words);
    const here = await maybeProject().catch(() => undefined);
    const workspace = here?.workspace ?? folderWorkspace(process.cwd());
    const detach = options.detach ?? false;
    const agent = agentName();
    const target: SwitchTarget = {
      kind: "command",
      id: `exec:${slugify(label) || "command"}`,
      label,
      value: command,
      cwd: process.cwd(),
      ...(detach ? { background: true } : { finishes: true }),
    };
    const step: PlannedStep = { key: "exec", deps: [], target, workspace, keepGoing: false, pipeline: "" };
    const json = options.json ?? false;

    const result = await runPlan(workspace, [step], {
      label,
      trigger: "exec",
      ...(agent ? { agent } : {}),
      mode: detach ? "background" : "inline",
      echo: !json,
      watched: true,
    });
    const outcome = result.targets[0] as TargetResult | undefined;
    const code = exitCode(outcome);
    const output = outcome?.log && !detach ? await failureOutput(outcome.log).catch(() => "") : "";
    if (!result.ok) process.exitCode = code ?? 1;

    if (json) {
      return emitJson({
        ok: result.ok,
        label,
        command,
        workspace: workspace.name,
        history: result.historyId ?? null,
        ...(detach ? { run: outcome?.run ?? null, ...(outcome?.note?.startsWith("already running") ? { alreadyRunning: true } : {}) } : { exitCode: code ?? (result.ok ? 0 : null), output }),
        ...(outcome?.error ? { error: outcome.error } : {}),
      });
    }

    if (detach) {
      if (!outcome?.ok) return console.error(`${red("✗")} ${label} ${dim(outcome?.error ?? "failed to start")}`);
      const again = outcome.note?.startsWith("already running") ? "was already running" : "started in the background";
      console.error(`${green("✓")} ${label} ${again} ${dim(`· \`wisp logs ${outcome.run}\` reads it · \`wisp stop ${outcome.run}\` stops it`)}`);
      return;
    }
    if (!result.ok) console.error(`${red("✗")} ${label} ${dim(`${outcome?.error ?? "failed"}${result.historyId ? ` · \`wisp history ${result.historyId}\`` : ""}`)}`);
  },
};

export function commandLine(words: string[], os = currentOS()): string {
  if (words.length === 1) return words[0] as string;
  return words.map((word) => quote(word, os)).join(" ");
}

function quote(word: string, os: string): string {
  if (/^[\w@%+=:,./~-]+$/.test(word)) return word;
  if (os === "win32") return `"${word.replace(/"/g, '\\"')}"`;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

export function defaultName(words: string[]): string {
  const parts = (words.length === 1 ? (words[0] as string).split(/\s+/) : words).filter(Boolean);
  if (parts[0] && /^(sh|bash|zsh|fish|pwsh|powershell)$/.test(parts[0]) && /^-(c|lc|Command)$/i.test(parts[1] ?? "") && parts[2]) return defaultName([parts.slice(2).join(" ")]);
  const named = parts.slice(0, parts[0] && /^(npx|pnpm|npm|yarn|bun|uv|poetry|bundle|go|cargo|make|just)$/.test(parts[0]) ? 2 : 1).join(" ");
  return (named || "command").slice(0, 40);
}

function exitCode(outcome: TargetResult | undefined): number | undefined {
  if (!outcome) return undefined;
  if (outcome.ok) return 0;
  const found = /exited with code (\d+)/.exec(outcome.error ?? "");
  return found ? Number(found[1]) : undefined;
}

function folderWorkspace(folder: string): Workspace {
  return interpret({ main: { name: basename(folder) || folder, pipelines: [] } }, { file: join(folder, ".wisp.json"), personal: false, trust: "trusted", os: currentOS() }).workspace;
}

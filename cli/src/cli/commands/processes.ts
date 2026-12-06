import { createReadStream } from "node:fs";

import { WispError } from "../../core/errors.js";
import { tildify } from "../../core/paths.js";
import {
  clearFinishedRuns,
  filterLog,
  listRuns,
  logSize,
  matchRun,
  readLog,
  restartsOf,
  stopRun,
  tail,
  type RunStatus,
} from "../../core/system/processes.js";
import { ago, bold, dim, green, plural, red, yellow } from "../lib/format.js";
import { agentSession } from "../../core/system/agent.js";
import { emitJson } from "../lib/context.js";
import type { CommandDef } from "../lib/define.js";

export const ps: CommandDef<{ all?: boolean; clear?: boolean; json?: boolean }> = {
  name: "ps",
  summary: "List the commands Wisp is running in the background",
  options: [
    ["-a, --all", "include ones that have finished"],
    ["--clear", "forget finished ones and delete their logs"],
    ["--json", "print them as JSON"],
  ],
  examples: ["wisp ps", "wisp ps --all", "wisp logs <id>", "wisp stop <id>"],

  async run(_args, options) {
    if (options.clear) {
      const count = await clearFinishedRuns();
      console.log(dim(`Cleared ${plural(count, "finished run")}.`));
      return;
    }

    const runs = await listRuns();
    const shown = options.all ? runs : runs.filter((run) => run.alive);
    const restarts = await Promise.all(shown.map(restartsOf));
    if (options.json) return emitJson(shown.map((run, at) => ({ ...run, ...restarts[at] })));

    if (shown.length === 0) {
      const finished = runs.length - runs.filter((run) => run.alive).length;
      console.log(dim(finished > 0 ? `Nothing running. ${plural(finished, "finished run")} — \`wisp ps --all\`` : "Nothing running."));
      return;
    }

    // A table, as a process manager shows one: what it is, how it is, for how long.
    const byAgent = shown.some((run) => run.agent);
    const rows = shown.map((run, at) => {
      const count = restarts[at]?.restarts ?? 0;
      return [
        run.alive && run.waiting
          ? yellow("● waiting")
          : run.alive
            ? green("● running")
            : run.exitCode === 0
              ? dim("○ finished")
              : run.exitCode !== undefined
                ? red(`○ failed (${run.exitCode})`)
                : dim("○ stopped"),
        bold(run.id),
        run.label,
        run.workspaceName,
        run.alive ? ago(run.startedAt) : "",
        count > 0 ? yellow(`${count}×`) : dim("–"),
        run.kind === "window" ? dim(run.where ?? "window") : dim("background"),
        ...(byAgent ? [run.agent ?? dim("you")] : []),
      ];
    });
    printTable(["STATUS", "ID", "NAME", "WORKSPACE", "UP", "RESTARTS", "WHERE", ...(byAgent ? ["BY"] : [])], rows);
    for (const run of shown.filter((candidate) => candidate.alive && candidate.waiting)) {
      console.log(yellow(`\n! ${run.label} is waiting for an answer: "${run.waiting}"`));
      console.log(dim("  It can't get one in the background: give it a flag like --yes, or run it in a window: --window"));
    }
    console.log(dim(`\n\`wisp logs <name> -f\` follows one · \`wisp stop <name>\` stops it`));
  },
};

/** Columns padded to their widest cell, measured without colour codes. */
function printTable(headings: string[], rows: string[][]): void {
  const visible = (text: string) => text.replace(/\u001B\[[0-9;]*m/g, "").length;
  const widths = headings.map((heading, at) => Math.max(heading.length, ...rows.map((row) => visible(row[at] ?? ""))));
  const line = (cells: string[]) => cells.map((cell, at) => cell + " ".repeat((widths[at] ?? 0) - visible(cell))).join("  ").trimEnd();
  console.log(dim(line(headings)));
  for (const row of rows) console.log(line(row));
}

export const logs: CommandDef<{ follow?: boolean; lines?: string; grep?: string; sinceRestart?: boolean }> = {
  name: "logs",
  summary: "Show what a background command has printed",
  args: [["[run]", "its id or name; omitted means the one running, if there is one"]],
  options: [
    ["-f, --follow", "keep printing as it writes"],
    ["-n, --lines <count>", "how many lines from the end", "100"],
    ["--grep <pattern>", "only lines that match it (a regular expression, case ignored)"],
    ["--since-restart", "only what it printed since it last restarted"],
  ],
  examples: ["wisp logs", "wisp logs dev -f", "wisp logs 3fa9", "wisp logs api --grep error", "wisp logs api --since-restart"],

  async run([query], options) {
    const grep = options.grep === undefined ? undefined : pattern(options.grep);
    const run = pick(query, await listRuns());
    const lines = Number.parseInt(options.lines ?? "100", 10) || 100;

    // A command in a window prints to its window; Wisp never sees that output.
    if (!run.log) {
      console.log(dim(`${run.label} runs in ${run.where ?? "a terminal window"} — its output is there.`));
      return;
    }
    const log = run.log;

    // macOS's `script` opens a log with an echoed ^D and two backspaces; not output.
    if (grep || options.sinceRestart) {
      const found = await readLog(log, { lines, ...(grep ? { grep } : {}), ...(options.sinceRestart ? { sinceRestart: true } : {}) });
      const text = found.join("\n").replace(/^\^D\u0008\u0008/, "");
      if (text) process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
    } else {
      process.stdout.write((await tail(log, lines)).replace(/^\^D\u0008\u0008/, ""));
    }
    if (!options.follow) return;

    let partial = "";
    const write = (chunk: string) => {
      if (!grep) return void process.stdout.write(chunk);
      const pieces = (partial + chunk).split("\n");
      partial = pieces.pop() ?? "";
      const matched = filterLog(pieces.join("\n"), { lines: Number.MAX_SAFE_INTEGER, grep });
      if (pieces.length > 0 && matched.length > 0) process.stdout.write(`${matched.join("\n")}\n`);
    };

    // Polled rather than watched: `fs.watch` is unreliable across filesystems, and twice a
    // second is all a log needs.
    let offset = await logSize(log);
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const size = await logSize(log);
      // Trimmed under us (a log is kept to its cap): carry on from its new end.
      if (size < offset) offset = size;
      if (size > offset) {
        await new Promise<void>((resolve, reject) => {
          createReadStream(log, { start: offset, end: size - 1 })
            .on("data", (chunk) => write(chunk.toString()))
            .on("end", resolve)
            .on("error", reject);
        });
        offset = size;
      }
    }
  },
};

function pattern(source: string): RegExp {
  try {
    return new RegExp(source, "i");
  } catch (error) {
    throw new WispError(`--grep "${source}" is not a pattern Wisp can read: ${error instanceof Error ? error.message : String(error)}`, "INVALID_INPUT", "Plain words work too: `wisp logs api --grep error`");
  }
}

export const stop: CommandDef<{ all?: boolean; session?: string | boolean; json?: boolean }> = {
  name: "stop",
  summary: "Stop a background command, and everything it started",
  args: [["[run]", "its id or name"]],
  options: [
    ["-a, --all", "stop every one that is running"],
    ["--session [id]", "stop everything an agent session started; without an id, the session running this"],
    ["--json", "print { stopped, alreadyStopped } as JSON"],
  ],
  examples: ["wisp stop dev", "wisp stop --all", "wisp stop --session    # an agent, cleaning up after itself"],

  async run([query], options) {
    const running = (await listRuns()).filter((run) => run.alive);
    const targets = options.session !== undefined ? running.filter((run) => run.session && run.session === sessionMeant(options.session)) : options.all ? running : [pick(query, running)];

    const stopped: { id: string; label: string }[] = [];
    const already: { id: string; label: string }[] = [];
    for (const run of targets) (stopRun(run) ? stopped : already).push({ id: run.id, label: run.label });
    if (options.json) return emitJson({ stopped, alreadyStopped: already });
    if (targets.length === 0) {
      console.log(dim(options.session !== undefined ? "That session has nothing running." : "Nothing running."));
      return;
    }
    for (const run of stopped) console.log(`${green("✓")} stopped ${bold(run.id)} ${run.label}`);
    for (const run of already) console.log(dim(`${run.id} ${run.label} had already stopped`));
  },
};

function sessionMeant(given: string | boolean | undefined): string {
  if (typeof given === "string" && given.trim()) return given.trim();
  const own = agentSession();
  if (!own) throw new WispError("No agent session here: name one with `--session <id>`, from `wisp ps --json`", "INVALID_INPUT");
  return own;
}

/** The run a command means: the one named, or — when only one is running — that one. */
function pick(query: string | undefined, runs: RunStatus[]): RunStatus {
  if (!query) {
    const alive = runs.filter((run) => run.alive);
    if (alive.length === 1) return alive[0] as RunStatus;
    if (runs.length === 0) throw new WispError("Wisp has not run anything in the background", "NOT_FOUND");
    throw new WispError(
      alive.length === 0 ? "Nothing is running — name a finished run, from `wisp ps --all`" : `${plural(alive.length, "command")} running — name one: ${alive.map((run) => `${run.id} (${run.label})`).join(", ")}`,
      "AMBIGUOUS",
    );
  }

  const { match, candidates } = matchRun(query, runs);
  if (match) return match;
  if (candidates.length > 1) {
    throw new WispError(`"${query}" matches several: ${candidates.map((run) => `${run.id} (${run.label})`).join(", ")}`, "AMBIGUOUS");
  }
  throw new WispError(`No run called "${query}" — see \`wisp ps --all\``, "NOT_FOUND");
}

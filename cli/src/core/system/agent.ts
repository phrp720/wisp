import { ancestry, type ProcessInfo } from "../../platform/ancestry.js";

const KNOWN: [variable: string, name: string, session?: string][] = [
  ["AMP_CURRENT_THREAD_ID", "Amp", "AMP_CURRENT_THREAD_ID"],
  ["CODEX_THREAD_ID", "Codex", "CODEX_THREAD_ID"],
  ["CLAUDECODE", "Claude Code", "CLAUDE_CODE_SESSION_ID"],
  ["GEMINI_CLI", "Gemini CLI", "GEMINI_SESSION_ID"],
  ["COPILOT_CLI", "Copilot CLI", "COPILOT_AGENT_SESSION_ID"],
  ["CURSOR_AGENT", "Cursor"],
  ["OPENCODE", "OpenCode"],
];

const WRAPPERS = /^-?(sh|bash|zsh|fish|dash|ksh|mksh|tcsh|csh|nu|xonsh|pwsh|powershell|cmd|conhost|env|timeout|nohup|sudo|doas|time|npx|npm|pnpm|yarn|bun|bunx|wisp|wisp-dev|direnv|mise|asdf)(\.exe)?$/i;

function known(env: NodeJS.ProcessEnv) {
  return KNOWN.find(([variable]) => env[variable] && env[variable] !== "0");
}

export function agentName(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env["WISP_AGENT"]?.replace(/\s+/g, " ").trim().slice(0, 40);
  if (named) return named;
  return known(env)?.[1];
}

export function agentProcess(chain: ProcessInfo[]): ProcessInfo | undefined {
  return chain.find((entry) => !WRAPPERS.test(entry.name));
}

export function processSession(chain: ProcessInfo[]): string | undefined {
  const agent = agentProcess(chain);
  return agent ? `pid-${agent.pid}${agent.startedAt ? `-${Math.floor(agent.startedAt / 1000).toString(36)}` : ""}` : undefined;
}

let fromProcesses: { value: string | undefined } | undefined;

export function agentSession(env: NodeJS.ProcessEnv = process.env, chain?: () => ProcessInfo[]): string | undefined {
  if (!agentName(env)) return undefined;
  const own = env["WISP_AGENT_SESSION"]?.trim();
  if (own) return own.slice(0, 80);
  const variable = known(env)?.[2];
  const given = variable ? env[variable]?.trim().slice(0, 80) : undefined;
  if (given) return given;
  if (chain) return processSession(chain());
  fromProcesses ??= { value: processSession(ancestry()) };
  return fromProcesses.value;
}

export function agentFields(env: NodeJS.ProcessEnv = process.env, chain?: () => ProcessInfo[]): { agent?: string; session?: string } {
  const agent = agentName(env);
  const session = agentSession(env, chain);
  return { ...(agent ? { agent } : {}), ...(session ? { session } : {}) };
}

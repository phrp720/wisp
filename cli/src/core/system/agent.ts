const KNOWN: [variable: string, name: string][] = [
  ["CLAUDECODE", "Claude Code"],
  ["GEMINI_CLI", "Gemini CLI"],
];

export function agentName(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env["WISP_AGENT"]?.replace(/\s+/g, " ").trim().slice(0, 40);
  if (named) return named;
  return KNOWN.find(([variable]) => env[variable] && env[variable] !== "0")?.[1];
}

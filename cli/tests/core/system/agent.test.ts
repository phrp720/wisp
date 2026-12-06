import { describe, expect, it } from "vitest";

import { agentFields, agentName, agentProcess, agentSession } from "../../../src/core/system/agent.js";
import { ancestry, parsePosix, parseWindows } from "../../../src/platform/ancestry.js";

describe("agentName", () => {
  it("knows the agents that say so in their environment", () => {
    expect(agentName({ CLAUDECODE: "1" })).toBe("Claude Code");
    expect(agentName({ GEMINI_CLI: "1" })).toBe("Gemini CLI");
  });

  it("takes the name an agent gives itself first, tidied and kept short", () => {
    expect(agentName({ WISP_AGENT: "  Codex \n", CLAUDECODE: "1" })).toBe("Codex");
    expect(agentName({ WISP_AGENT: "x".repeat(80) })).toHaveLength(40);
  });

  it("is nobody for a person at a terminal", () => {
    expect(agentName({})).toBeUndefined();
    expect(agentName({ CLAUDECODE: "0", WISP_AGENT: " " })).toBeUndefined();
  });
});

describe("agentSession", () => {
  it("takes the session an agent names, or the one Claude Code sets, and none for a person", () => {
    expect(agentSession({ CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "abc" })).toBe("abc");
    expect(agentSession({ WISP_AGENT: "Codex", WISP_AGENT_SESSION: " s1 ", CLAUDE_CODE_SESSION_ID: "abc" })).toBe("s1");
    expect(agentSession({ GEMINI_CLI: "1" }, () => [])).toBeUndefined();
    expect(agentSession({ CLAUDE_CODE_SESSION_ID: "abc" }, () => [{ pid: 9, ppid: 1, name: "claude" }])).toBeUndefined();
    expect(agentFields({ CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "abc" })).toEqual({ agent: "Claude Code", session: "abc" });
    expect(agentFields({})).toEqual({});
  });
});

describe("other agents", () => {
  it("knows each by what it sets, and takes the session it names", () => {
    expect(agentFields({ CODEX_THREAD_ID: "t-1" })).toEqual({ agent: "Codex", session: "t-1" });
    expect(agentFields({ AMP_CURRENT_THREAD_ID: "T-9", CLAUDECODE: "1" })).toEqual({ agent: "Amp", session: "T-9" });
    expect(agentFields({ COPILOT_CLI: "1", COPILOT_AGENT_SESSION_ID: "c" })).toEqual({ agent: "Copilot CLI", session: "c" });
    expect(agentFields({ GEMINI_CLI: "1", GEMINI_SESSION_ID: "g" })).toEqual({ agent: "Gemini CLI", session: "g" });
    expect(agentName({ CURSOR_AGENT: "1" })).toBe("Cursor");
    expect(agentName({ OPENCODE: "1" })).toBe("OpenCode");
  });

  it("falls back to the agent's own process, past the shells and wrappers that ran Wisp", () => {
    const chain = [
      { pid: 40, ppid: 30, name: "-zsh" },
      { pid: 30, ppid: 20, name: "npx" },
      { pid: 20, ppid: 10, name: "cursor-agent", startedAt: Date.parse("2026-12-06T14:02:11Z") },
      { pid: 10, ppid: 1, name: "zsh" },
    ];
    expect(agentProcess(chain)?.pid).toBe(20);
    const session = agentSession({ CURSOR_AGENT: "1" }, () => chain);
    expect(session).toMatch(/^pid-20-[0-9a-z]+$/);
    expect(agentSession({ CURSOR_AGENT: "1" }, () => chain)).toBe(session);
    expect(agentSession({ CURSOR_AGENT: "1" }, () => [{ pid: 20, ppid: 10, name: "cursor-agent", startedAt: Date.parse("2026-12-06T15:00:00Z") }])).not.toBe(session);
    expect(agentSession({ CURSOR_AGENT: "1" }, () => chain.slice(0, 2))).toBeUndefined();
  });
});

describe("the processes above Wisp", () => {
  it("reads ps on macOS and Linux, names with spaces and all", () => {
    const listed = parsePosix(" 20   10 Sun Dec  6 14:02:11 2026     /Applications/Cursor.app/Contents/MacOS/Cursor Helper (Plugin)\n 40 20 Sun Dec  6 14:05:00 2026 -zsh\nnot a line\n");
    expect(listed).toEqual([
      { pid: 20, ppid: 10, name: "Cursor Helper (Plugin)", startedAt: Date.parse("Sun Dec 6 14:02:11 2026") },
      { pid: 40, ppid: 20, name: "-zsh", startedAt: Date.parse("Sun Dec 6 14:05:00 2026") },
    ]);
    expect(ancestry(40, listed).map((entry) => entry.pid)).toEqual([40, 20]);
  });

  it("reads what PowerShell prints on Windows", () => {
    expect(parseWindows("12,8,1765029731000,codex.exe\r\n8,4,0,pwsh.exe\r\n\r\n")).toEqual([
      { pid: 12, ppid: 8, name: "codex.exe", startedAt: 1765029731000 },
      { pid: 8, ppid: 4, name: "pwsh.exe" },
    ]);
  });

  it("finds this test's own parents on a real machine", () => {
    if (process.platform === "win32") return;
    expect(ancestry().length).toBeGreaterThan(0);
  });
});

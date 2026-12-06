import { describe, expect, it } from "vitest";

import { agentName } from "../../../src/core/system/agent.js";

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

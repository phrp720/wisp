import { homedir } from "node:os";

import { describe, expect, it } from "vitest";

import { configDir, stateDir } from "../../src/core/paths.js";

describe("the test setup", () => {
  it("keeps Wisp out of your real files even when a test unsets WISP_HOME", () => {
    const before = process.env["WISP_HOME"];
    delete process.env["WISP_HOME"];
    try {
      expect(configDir().startsWith(homedir())).toBe(false);
      expect(stateDir().startsWith(homedir())).toBe(false);
    } finally {
      if (before !== undefined) process.env["WISP_HOME"] = before;
    }
  });
});

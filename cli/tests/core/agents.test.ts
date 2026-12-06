import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AGENT_NOTES, writeAgentNotes } from "../../src/core/agents.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "wisp-agents-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const read = (name: string) => readFile(join(dir, name), "utf8");

describe("telling a project's agents to use Wisp", () => {
  it("writes AGENTS.md when there is none, and leaves a missing CLAUDE.md alone", async () => {
    expect(await writeAgentNotes(dir)).toEqual([{ file: join(dir, "AGENTS.md"), change: "created" }]);
    expect(await read("AGENTS.md")).toBe(`${AGENT_NOTES}\n`);
    expect(existsSync(join(dir, "CLAUDE.md"))).toBe(false);
  });

  it("adds its section after what a file already says, and writes it once however often it runs", async () => {
    await writeFile(join(dir, "AGENTS.md"), "# Notes\n\nUse pnpm.\n");
    await writeFile(join(dir, "CLAUDE.md"), "Be brief.");
    expect((await writeAgentNotes(dir)).map((entry) => entry.change)).toEqual(["added", "added"]);
    expect(await read("AGENTS.md")).toBe(`# Notes\n\nUse pnpm.\n\n${AGENT_NOTES}\n`);
    expect((await writeAgentNotes(dir)).map((entry) => entry.change)).toEqual(["unchanged", "unchanged"]);
    expect((await read("CLAUDE.md")).split("wisp:agents start")).toHaveLength(2);
  });

  it("brings an older section up to date in place, keeping what is around it", async () => {
    await writeFile(join(dir, "AGENTS.md"), "Before\n\n<!-- wisp:agents start -->\nold words\n<!-- wisp:agents end -->\n\nAfter\n");
    expect((await writeAgentNotes(dir))[0]?.change).toBe("updated");
    expect(await read("AGENTS.md")).toBe(`Before\n\n${AGENT_NOTES}\n\nAfter\n`);
  });

  it("leaves a CLAUDE.md that only points at AGENTS.md alone", async () => {
    await writeFile(join(dir, "CLAUDE.md"), "@AGENTS.md\n");
    expect(await writeAgentNotes(dir)).toEqual([
      { file: join(dir, "AGENTS.md"), change: "created" },
      { file: join(dir, "CLAUDE.md"), change: "skipped", why: "it reads AGENTS.md" },
    ]);
    expect(await read("CLAUDE.md")).toBe("@AGENTS.md\n");
  });

  it("takes its section out again, and the file with it when nothing else was in it", async () => {
    await writeFile(join(dir, "CLAUDE.md"), "Be brief.\n");
    await writeAgentNotes(dir);
    expect((await writeAgentNotes(dir, { remove: true })).map((entry) => entry.change)).toEqual(["removed", "removed"]);
    expect(existsSync(join(dir, "AGENTS.md"))).toBe(false);
    expect(await read("CLAUDE.md")).toBe("Be brief.\n");
  });

  it("writes nothing on a dry run, but says what it would do", async () => {
    expect(await writeAgentNotes(dir, { dryRun: true })).toEqual([{ file: join(dir, "AGENTS.md"), change: "created" }]);
    expect(existsSync(join(dir, "AGENTS.md"))).toBe(false);
  });

  it("uses no em dashes, like the rest of Wisp's words", () => {
    expect(AGENT_NOTES).not.toContain("—");
  });
});

import { describe, expect, it } from "vitest";

describe("history steps", () => {
  it("say what each step did, in the words used everywhere else", async () => {
    const { describeHistoryStep } = await import("../../../src/tui/screens/history.js");
    const step = (kind: string, label: string, value = label) => ({ kind, label, value, ok: true, durationMs: 1 }) as never;
    expect(describeHistoryStep(step("wait", "port 5432"))).toBe("wait until port 5432 is open");
    expect(describeHistoryStep(step("wait", "http://localhost:3000"))).toBe("wait until http://localhost:3000 answers");
    expect(describeHistoryStep(step("link", "http://localhost:3000"))).toBe("open http://localhost:3000");
    expect(describeHistoryStep(step("command", "Payments Service dev", "pnpm dev"))).toBe("start Payments Service dev");
    expect(describeHistoryStep({ ...(step("command", "test", "pnpm test") as object), finishes: true } as never)).toBe("run test");
  });
});

describe("who started each run", () => {
  it("lists you, each agent and its sessions after the pipelines, and keeps only theirs", async () => {
    const { filterLines, fitsFilter, pipelineFilters } = await import("../../../src/tui/screens/history.js");
    const entry = (id: string, extra: Record<string, unknown> = {}) => ({ id, workspace: "/w", workspaceName: "Shop", pipeline: "Check", ok: true, startedAt: "2026-12-06T14:00:00Z", finishedAt: "2026-12-06T14:01:00Z", steps: [], ...extra }) as never;
    const entries = [entry("1"), entry("2", { agent: "Claude Code", session: "s1" }), entry("3", { agent: "Claude Code", session: "s1" })];
    const filters = pipelineFilters(entries);
    expect(filters.map((filter) => [filter.pipeline ?? filter.label ?? "all", filter.count, Boolean(filter.nested)])).toEqual([
      ["all", 3, false],
      ["Check", 3, false],
      ["You", 1, false],
      ["Claude Code", 2, false],
      [expect.stringMatching(/^Session from /), 2, true],
    ]);
    const session = filters.find((filter) => filter.nested);
    expect(entries.filter((one) => fitsFilter(session, one))).toHaveLength(2);
    expect(entries.filter((one) => fitsFilter(filters[2], one))).toHaveLength(1);
    expect(filterLines(filters, 0, 40).flatMap((line) => (line.kind === "heading" ? [line.text] : []))).toEqual(["SHOP", "STARTED BY"]);
  });

  it("adds nothing when only you ran things", async () => {
    const { pipelineFilters } = await import("../../../src/tui/screens/history.js");
    const filters = pipelineFilters([{ id: "1", workspace: "/w", workspaceName: "Shop", pipeline: "Check", ok: true, startedAt: "x", finishedAt: "x", steps: [] } as never]);
    expect(filters.some((filter) => filter.who)).toBe(false);
  });
});

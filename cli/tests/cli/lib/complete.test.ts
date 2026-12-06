import { describe, expect, it } from "vitest";

import { interpret } from "../../../src/core/project/index.js";
import { type CompletionSources, complete } from "../../../src/cli/lib/complete.js";

const read = (file: string, main: Record<string, unknown>) => interpret({ main }, { file, personal: false, trust: "trusted", os: "darwin" });
const acme = read("/dev/acme/.wisp.json", { name: "Acme", pipelines: [{ label: "Work on api", steps: [] }, { label: "Check", steps: [] }] });
const payments = read("/dev/payments/.wisp.json", { name: "Payments Service", pipelines: [{ label: "Services", steps: [] }, { label: "Test", steps: [] }] });

const sources = (here = acme): CompletionSources => ({
  here: async () => here,
  workspaces: async () => [acme, payments],
  running: async () => [{ label: "api", id: "abc123def456", workspaceName: "Acme" }],
  terminals: () => ["Ghostty", "iTerm", "tmux"],
  editors: () => ["WebStorm"],
});
const values = async (words: string[], from = sources()) => (await complete(words, from)).map((candidate) => candidate.value);

describe("tab completion", () => {
  it("offers only commands first", async () => {
    const first = await values([""]);
    expect(first).toEqual(expect.arrayContaining(["run", "init", "list", "completion", "check"]));
    expect(first).not.toContain("work-on-api");
    expect(first).not.toContain("acme");
    expect(await values(["work"])).toEqual([]);
  });

  it("offers this project's pipelines and every workspace after run, as slugs that need no quotes", async () => {
    expect(await values(["run", ""])).toEqual(expect.arrayContaining(["work-on-api", "check", "acme", "payments-service"]));
    expect(await values(["run", "pay"])).toEqual(["payments-service"]);
    expect(await values(["run", "work"])).toEqual(["work-on-api"]);
  });

  it("offers a workspace's pipelines after run and its name", async () => {
    expect(await values(["run", "payments-service", ""])).toEqual(["services", "test"]);
    expect(await values(["run", "payments", "se"])).toEqual(["services"]);
    expect(await values(["payments-service", ""])).toEqual([]);
  });

  it("knows what each command takes", async () => {
    expect(await values(["use", "payments-service", ""])).toEqual(["services", "test"]);
    expect(await values(["logs", ""])).toEqual(["api"]);
    expect(await values(["open-with", ""])).toEqual(["folder", "file", "terminal"]);
    expect(await values(["open-with", "terminal", "gh"])).toEqual(["Ghostty"]);
    expect(await values(["open-with", "folder", ""])).toEqual(["WebStorm"]);
    expect(await values(["completion", ""])).toEqual(["zsh", "bash", "fish"]);
    expect(await values(["pick", ""])).toEqual(["acme", "payments-service"]);
    expect(await values(["help", "a"])).toEqual(["agents"]);
  });

  it("offers a command's options, and none for a word that is no command", async () => {
    expect(await values(["init", "--o"])).toEqual(["--only"]);
    expect(await values(["run", "work-on-api", "--ret"])).toEqual(["--retry"]);
    expect(await values(["run", "work-on-api", "--res"])).toEqual(["--restart"]);
    expect(await values(["work-on-api", "--re"])).toEqual([]);
  });

  it("works outside any project", async () => {
    const outside = { ...sources(), here: async () => undefined };
    expect(await values(["run", ""], outside)).not.toContain("work-on-api");
    expect(await values(["run", "acme", ""], outside)).toEqual(["work-on-api", "check"]);
  });
});

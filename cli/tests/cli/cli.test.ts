import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { describe, expect, it, vi } from "vitest";

import { readArgv } from "../../src/cli/lib/argv.js";
import { COMMANDS, verbs } from "../../src/cli/lib/commands.js";
import { fail, register, usageErrorJson } from "../../src/cli/lib/define.js";
import { WispError } from "../../src/core/errors.js";
import { shortest } from "../../src/cli/lib/render.js";
import { SPEC } from "../../src/cli/spec.js";
import { VERSION } from "../../src/cli/version.js";

const argv = (...args: string[]) => ["node", "wisp", ...args];

describe("readArgv", () => {
  const commands = verbs();

  it("refuses a first word that is no command, and says how to run it as a pipeline", () => {
    expect(() => readArgv(argv("api"), commands)).toThrow(expect.objectContaining({ code: "UNKNOWN_COMMAND", message: '"api" isn\'t a command', hint: expect.stringContaining("`wisp run api`") }));
    expect(() => readArgv(argv("acme", "Work on api", "--dry-run"), commands)).toThrow(expect.objectContaining({ hint: expect.stringContaining('`wisp run acme "Work on api"`') }));
  });

  it("runs a pipeline with run, and with use as before", () => {
    expect(readArgv(argv("run", "api"), commands)).toEqual(argv("run", "api"));
    expect(readArgv(argv("use", "./infra/.wisp.json", "db"), commands)).toEqual(argv("use", "./infra/.wisp.json", "db"));
  });

  it("reads `wisp help agents` as the reference for agents, not help about a command", () => {
    expect(readArgv(argv("help", "agents"), commands)).toEqual(argv("spec"));
    expect(readArgv(argv("agents"), commands)).toEqual(argv("agents"));
    expect(readArgv(argv("help", "run"), commands)).toEqual(argv("run", "--help"));
  });

  it("reads a bare `wisp help` as the help", () => {
    expect(readArgv(argv("help"), commands)).toEqual(argv("--help"));
  });

  it("reads `wisp help all` as the help with every command", () => {
    expect(readArgv(argv("help", "all"), commands)).toEqual(argv("--help"));
  });

  it("reads bare `wisp --json` as `wisp status --json`", () => {
    expect(readArgv(argv("--json"), commands)).toEqual(argv("status", "--json"));
    expect(readArgv(argv("list", "--json"), commands)).toEqual(argv("list", "--json"));
  });

    it("leaves commands, flags and bare wisp alone", () => {
    expect(readArgv(argv("list"), commands)).toEqual(argv("list"));
    expect(readArgv(argv("--help"), commands)).toEqual(argv("--help"));
    expect(readArgv(argv(), commands)).toEqual(argv());
  });
});

describe("wisp --help", () => {
  const help = (showAll: boolean) => {
    const program = new Command("wisp");
    for (const command of COMMANDS) register(program, command, showAll);
    return program.helpInformation();
  };

  it("keeps the setup commands out of the everyday help", () => {
    expect(help(false)).toContain("history");
    expect(help(false)).not.toContain("open-with");
    expect(help(false)).not.toContain("Setup:");
  });

  it("lists them under Setup with `wisp help all`", () => {
    expect(help(true)).toContain("Setup:");
    expect(help(true)).toContain("open-with");
    expect(help(true)).toContain("completion");
  });
});

describe("commands", () => {
  it("have no names that collide", () => {
    const names = COMMANDS.flatMap((command) => [command.name, ...(command.aliases ?? [])]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("keep the everyday list short", () => {
    expect(COMMANDS.filter((command) => command.group === "everyday").map((command) => command.name)).toEqual([
      "run",
      "pick",
      "init",
      "trust",
      "list",
    ]);
  });
});

describe("shortest", () => {
  it("suggests the last word that means something and still names one pipeline", () => {
    const shop = ["Work on storefront", "Deploy", "Back up the database"].map((label) => ({ id: label, label, steps: [] }));
    expect(shortest(shop[0]!, shop)).toBe("storefront");
    expect(shortest(shop[2]!, shop)).toBe("database");
    const pipelines = ["Work on core", "Work on the app", "Work on the CLI"].map((label) => ({ id: label, label, steps: [] }));
    expect(shortest(pipelines[0]!, pipelines)).toBe("core");
    expect(shortest(pipelines[2]!, pipelines)).toBe("cli");
  });

  it("counts only whole words as a clash, and falls back to the slug", () => {
    const pipelines = ["Documentation", "Docs", "Work on api", "Work on api again"].map((label) => ({ id: label, label, steps: [] }));
    expect(shortest(pipelines[1]!, pipelines)).toBe("docs");
    expect(shortest(pipelines[2]!, pipelines)).toBe("work-on-api");
  });

  it("suggests a pipeline's own slug first", () => {
    const pipelines = [{ id: "a", label: "Start the whole stack", slug: "up", steps: [] }, { id: "b", label: "Check", slug: "check", steps: [] }];
    expect(shortest(pipelines[0]!, pipelines)).toBe("up");
    expect(shortest(pipelines[1]!, pipelines)).toBe("check");
  });

  it("suggests a command's name too, since it goes after `wisp run`", () => {
    const pipelines = ["Check", "Run the checks", "Work on api"].map((label) => ({ id: label, label, steps: [] }));
    expect(shortest(pipelines[0]!, pipelines)).toBe("check");
  });
});

describe("version", () => {
  it("matches package.json, since a compiled binary cannot read it", async () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { version: string };
    expect(VERSION).toBe(manifest.version);
  });
});

describe("spec", () => {
  it("is what docs/SPEC.md says — regenerate it with `pnpm spec`", async () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    expect(await readFile(join(root, "..", "docs", "SPEC.md"), "utf8")).toBe(SPEC);
  });

  it("mentions every command", () => {
    for (const command of COMMANDS.filter((entry) => entry.name !== "open-with")) {
      expect(SPEC).toContain(`wisp ${command.name}`);
    }
  });
});

describe("failing", () => {
  it("says so in JSON when JSON was asked for, with the code and what to try", () => {
    const printed: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((line: string) => void printed.push(line));
    const exit = vi.spyOn(process, "exit").mockImplementation(((code: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const before = process.argv;
    process.argv = ["node", "wisp", "nope", "--json"];
    try {
      expect(() => fail(new WispError("No pipeline called nope", "NO_PIPELINE"))).toThrow("exit 1");
      expect(JSON.parse(printed.join("\n"))).toEqual({
        ok: false,
        error: { code: "NO_PIPELINE", message: "No pipeline called nope", hint: "`wisp show` lists the pipelines, `wisp pick` chooses one." },
      });
    } finally {
      process.argv = before;
      log.mockRestore();
      exit.mockRestore();
    }
  });
});

describe("usage errors under --json", () => {
  it("become a JSON failure with the parser's message on one line", () => {
    expect(JSON.parse(usageErrorJson("error: unknown option '--inptu'\n(Did you mean --input?)\n"))).toEqual({
      ok: false,
      error: { code: "INVALID_INPUT", message: "unknown option '--inptu' (Did you mean --input?)", hint: "`wisp <command> --help` lists what it takes." },
    });
  });
});

import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { webState } from "../../src/web/state.js";

let dir: string;
let app: string;

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "wisp-setup-")));
  process.env["WISP_HOME"] = join(dir, "home");
  app = join(dir, "code", "shop");
  await mkdir(join(app, "node_modules"), { recursive: true });
  await mkdir(join(dir, "code", "notes"), { recursive: true });
  await mkdir(join(dir, "code", ".hidden"), { recursive: true });
  await writeFile(join(app, "package.json"), JSON.stringify({ name: "shop", scripts: { dev: "vite", test: "vitest run" } }));
});

afterEach(async () => {
  delete process.env["WISP_HOME"];
  await rm(dir, { recursive: true, force: true });
});

describe("setting up a project folder from the page", () => {
  it("asks the system for a folder or file, and says so when there is none to ask", async () => {
    expect(await webState({ cwd: dir, allowTrust: true, choosePath: async () => app }).choosePath("folder")).toEqual({ path: app });
    expect(await webState({ cwd: dir, allowTrust: true, choosePath: async () => undefined }).choosePath("folder")).toEqual({});
    expect(await webState({ cwd: dir, allowTrust: true, choosePath: async () => Promise.reject(new Error("no desktop")) }).choosePath("file")).toEqual({ message: "no desktop" });
  });

  it("gives a path inside the project relative to it, as the file expects, and starts there", async () => {
    const started: (string | undefined)[] = [];
    const state = webState({ cwd: dir, allowTrust: true, choosePath: async (_kind, from) => (started.push(from), join(app, "src", "api")) });
    expect(await state.choosePath("folder", join(app, ".wisp.json"))).toEqual({ path: join("src", "api") });
    expect(started).toEqual([app]);
    const elsewhere = webState({ cwd: dir, allowTrust: true, choosePath: async () => join(dir, "code", "notes") });
    expect(await elsewhere.choosePath("folder", join(app, ".wisp.json"))).toEqual({ path: join(dir, "code", "notes") });
  });

  it("drafts what wisp init would, then writes it, untrusted, and lists it", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    const draft = await state.setupDraft(app);
    if (!draft.ok) throw new Error(draft.message);
    expect(draft.name.toLowerCase()).toBe("shop");
    expect(draft.pipelines.length).toBeGreaterThan(0);

    const answer = await state.edit({ op: "workspace-init", dir: app, name: "Shop", icon: "🛒", notes: "the store", only: [draft.pipelines[0]?.label as string] });
    expect(answer).toMatchObject({ ok: true, file: join(app, ".wisp.json") });
    const written = JSON.parse(await readFile(join(app, ".wisp.json"), "utf8")) as { name: string; icon?: string; notes?: string; pipelines: { label: string }[] };
    expect(written).toMatchObject({ name: "Shop", icon: "🛒", notes: "the store" });
    expect(written.pipelines.map((pipeline) => pipeline.label)).toEqual([draft.pipelines[0]?.label]);
    const listed = (await state.snapshot()).workspaces.find((workspace) => workspace.file === join(app, ".wisp.json"));
    expect(listed?.trust).toBe("untrusted");

    expect(await state.setupDraft(app)).toMatchObject({ ok: false, existing: join(app, ".wisp.json") });
    expect(await state.edit({ op: "workspace-init", dir: app, name: "Shop", only: [] })).toMatchObject({ ok: false });
  });

  it("writes an empty file when nothing is picked, and refuses what isn't a project's folder", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    await state.edit({ op: "workspace-init", dir: join(dir, "code", "notes"), name: "Notes", only: [] });
    expect(JSON.parse(await readFile(join(dir, "code", "notes", ".wisp.json"), "utf8"))).toMatchObject({ name: "Notes", pipelines: [] });
    expect(await state.setupDraft(join(dir, "nowhere"))).toMatchObject({ ok: false });
    expect(await state.edit({ op: "workspace-init", dir: join(dir, "nowhere"), name: "X", only: [] })).toMatchObject({ ok: false });
  });

  it("tells the project's agents to use Wisp only when asked", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    await state.edit({ op: "workspace-init", dir: join(dir, "code", "notes"), name: "Notes", only: [] });
    await expect(readFile(join(dir, "code", "notes", "AGENTS.md"), "utf8")).rejects.toThrow();
    await state.edit({ op: "workspace-init", dir: app, name: "Shop", only: [], agents: true });
    expect(await readFile(join(app, "AGENTS.md"), "utf8")).toContain("wisp exec -d --name");
  });

  it("does nothing unless a person started the page at a terminal", async () => {
    const state = webState({ cwd: dir });
    expect(await webState({ cwd: dir, choosePath: async () => app }).choosePath("folder")).toMatchObject({ message: expect.any(String) });
    expect(await state.setupDraft(app)).toMatchObject({ ok: false });
    expect(await state.edit({ op: "workspace-init", dir: app, name: "Shop", only: [] })).toMatchObject({ ok: false, code: "NEEDS_CONFIRMATION" });
  });
});

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readProjectFile } from "../../../src/core/project/index.js";
import { worktreeClash } from "../../../src/core/run/context.js";
import { sameRepoPlace, worktreeOf } from "../../../src/core/system/git.js";
import { listRuns, startRun, stopRun } from "../../../src/core/system/processes.js";
import { trustProject, trustStateOf } from "../../../src/core/trust.js";

let dir: string;
let main: string;
let feature: string;

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, stdio: "ignore" });
const project = JSON.stringify({ name: "Shop", pipelines: [{ label: "Dev", steps: [{ run: "./serve" }] }] });

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "wisp-worktree-")));
  process.env["WISP_HOME"] = join(dir, "home");
  main = join(dir, "shop");
  feature = join(dir, "shop-feature");
  await mkdir(main);
  git(main, "init", "-q", "-b", "main");
  await writeFile(join(main, ".wisp.json"), project);
  git(main, "add", ".");
  git(main, "commit", "-qm", "init");
  git(main, "worktree", "add", "-q", "-b", "feature", feature);
});

afterEach(async () => {
  delete process.env["WISP_HOME"];
  await rm(dir, { recursive: true, force: true });
});

describe("worktrees", () => {
  it("knows a repository's main checkout and its linked worktrees, and their branches", async () => {
    const first = await worktreeOf(join(main, "src"));
    const second = await worktreeOf(feature);
    expect(first).toEqual({ repo: join(main, ".git"), top: main, branch: "main", main: true });
    expect(second).toEqual({ repo: join(main, ".git"), top: feature, branch: "feature", main: false });
    expect(await worktreeOf(join(dir, "home"))).toBeUndefined();
  });

  it("doesn't take a .git file's word for which repository it belongs to", async () => {
    const forged = join(dir, "forged");
    await mkdir(forged);
    await writeFile(join(forged, ".git"), `gitdir: ${join(main, ".git", "worktrees", "shop-feature")}\n`);
    expect(await worktreeOf(forged)).toBeUndefined();
    await writeFile(join(forged, ".git"), `gitdir: ${join(main, ".git")}\n`);
    expect(await worktreeOf(forged)).toBeUndefined();
  });

  it("matches the same file in two worktrees of one repository, and nothing else", async () => {
    expect(await sameRepoPlace(join(feature, ".wisp.json"), join(main, ".wisp.json"))).toBe(true);
    const other = join(dir, "other");
    await mkdir(other);
    git(other, "init", "-q");
    await writeFile(join(other, ".wisp.json"), project);
    expect(await sameRepoPlace(join(other, ".wisp.json"), join(main, ".wisp.json"))).toBe(false);
    await mkdir(join(feature, "apps"));
    await writeFile(join(feature, "apps", ".wisp.json"), project);
    expect(await sameRepoPlace(join(feature, "apps", ".wisp.json"), join(main, ".wisp.json"))).toBe(false);
  });

  it("trusts a worktree's file that is exactly one already trusted in another worktree, and only that", async () => {
    const theirs = join(feature, ".wisp.json");
    expect(await trustStateOf(theirs)).toBe("untrusted");
    await trustProject(join(main, ".wisp.json"));
    expect(await trustStateOf(theirs)).toBe("trusted");
    await writeFile(theirs, project.replace("./serve", "./other"));
    expect(await trustStateOf(theirs)).toBe("untrusted");
    await writeFile(theirs, project);
    await writeFile(join(feature, ".wisp.local.json"), "{}");
    expect(await trustStateOf(theirs)).toBe("untrusted");
  });

  it("names a linked worktree by its branch, and keeps the name its file gives", async () => {
    const read = await readProjectFile(join(feature, ".wisp.json"));
    expect(read.workspace.name).toBe("Shop · feature");
    expect(read.workspace.ownName).toBe("Shop");
    expect((await readProjectFile(join(main, ".wisp.json"))).workspace.name).toBe("Shop");
  });

  describe("a port another worktree already holds", () => {
    let server: Server;
    let port: number;

    beforeEach(async () => {
      server = createServer();
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      port = (server.address() as { port: number }).port;
    });

    afterEach(async () => {
      for (const run of await listRuns()) if (run.alive) stopRun(run);
      await new Promise((done) => server.close(done));
    });

    it("stops the same command starting in another worktree, naming the one that holds it", async () => {
      const ours = (await readProjectFile(join(feature, ".wisp.json"))).workspace;
      const waits = [{ file: ours.file, wait: { port, host: "localhost", timeout: 5 } }];
      expect(await worktreeClash(ours, "command:serve", waits)).toBeUndefined();
      await startRun({ label: "serve", command: "sleep 30", workspace: join(main, ".wisp.json"), workspaceName: "Shop", asset: "command:serve", invocation: { file: "/bin/sh", args: ["-c", "sleep 30"] } });
      expect(await worktreeClash(ours, "command:serve", waits)).toMatch(new RegExp(`^port ${port} is already taken by serve in Shop, another worktree`));
      expect(await worktreeClash(ours, "command:other", waits)).toBeUndefined();
      expect(await worktreeClash(ours, "command:serve", [{ file: ours.file, wait: { url: "https://example.com", timeout: 5 } }])).toBeUndefined();
    });
  });
});

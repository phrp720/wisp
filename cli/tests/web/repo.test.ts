import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { originOf, repoOf, webUrl } from "../../src/web/repo.js";

let dir: string;

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "wisp-repo-")));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("where a project's code lives", () => {
  it("turns any form of a remote into the page you would open", () => {
    expect(webUrl("git@github.com:phrp720/wisp.git")).toEqual({ url: "https://github.com/phrp720/wisp", host: "github.com", name: "phrp720/wisp" });
    expect(webUrl("https://github.com/phrp720/wisp.git")?.url).toBe("https://github.com/phrp720/wisp");
    expect(webUrl("ssh://git@gitlab.com:22/team/group/app.git")?.url).toBe("https://gitlab.com/team/group/app");
    expect(webUrl("https://token@github.com/a/b")?.url).toBe("https://github.com/a/b");
    expect(webUrl("/some/local/path")).toBeUndefined();
  });

  it("reads origin from the config, not another remote", () => {
    expect(originOf('[core]\n\tbare = false\n[remote "upstream"]\n\turl = git@github.com:x/y.git\n[remote "origin"]\n\turl = git@github.com:me/y.git\n\tfetch = +refs/heads/*\n')).toBe("git@github.com:me/y.git");
    expect(originOf("[core]\n")).toBeUndefined();
  });

  it("finds the repository above a project's folder, and its branch", async () => {
    await mkdir(join(dir, ".git"), { recursive: true });
    await writeFile(join(dir, ".git", "config"), '[remote "origin"]\n\turl = git@github.com:me/shop.git\n');
    await writeFile(join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
    await mkdir(join(dir, "apps", "web"), { recursive: true });
    expect(await repoOf(join(dir, "apps", "web"))).toEqual({ url: "https://github.com/me/shop", host: "github.com", name: "me/shop", branch: "main" });
    expect(await repoOf(join(tmpdir(), "wisp-no-repo-here"))).toBeUndefined();
  });
});

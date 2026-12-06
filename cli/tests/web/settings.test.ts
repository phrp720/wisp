import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getNotify, getOpenWithDefaults } from "../../src/core/config.js";
import { webState } from "../../src/web/state.js";

let dir: string;
const HOOK = "https://hooks.slack.com/services/T000/B000/abcdefghijklmnop";

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "wisp-settings-")));
  process.env["WISP_HOME"] = join(dir, "home");
});

afterEach(async () => {
  delete process.env["WISP_HOME"];
  await rm(dir, { recursive: true, force: true });
});

describe("settings from the page", () => {
  it("saves what opens folders and files and where commands run, as the TUI does", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    expect(await state.changeSettings({ folder: "Visual Studio Code", terminal: "tmux" })).toMatchObject({ ok: true, message: "Settings saved" });
    expect(await getOpenWithDefaults()).toEqual({ folder: "Visual Studio Code", terminal: "tmux" });
    await state.changeSettings({ folder: "" });
    expect(await getOpenWithDefaults()).toEqual({ terminal: "tmux" });
    expect(await state.settings()).toMatchObject({ folder: "", terminal: "tmux" });
  });

  it("adds a webhook, shows only its masked address, scopes and removes it", async () => {
    const state = webState({ cwd: dir, allowTrust: true });
    expect(await state.changeSettings({ addWebhooks: { urls: ["not a url"], workspaces: [] } })).toMatchObject({ ok: false, errors: { url0: expect.any(String) } });
    await state.changeSettings({ addWebhooks: { urls: [HOOK], workspaces: [] }, when: "all", screen: false });
    const shown = await state.settings();
    expect(shown).toMatchObject({ when: "all", screen: false });
    expect(shown.webhooks).toHaveLength(1);
    expect(JSON.stringify(shown)).not.toContain("abcdefghijklmnop");
    await state.changeSettings({ webhookWorkspaces: { index: 0, workspaces: ["/a/.wisp.json"] } });
    expect((await getNotify()).webhooks).toEqual([{ url: HOOK, workspaces: ["/a/.wisp.json"] }]);
    await state.changeSettings({ removeWebhook: 0 });
    expect((await getNotify()).webhooks).toEqual([]);
  });

  it("shows settings to anyone, and changes them only for a person at a terminal", async () => {
    const state = webState({ cwd: dir });
    expect(await state.settings()).toMatchObject({ when: "failures", screen: true });
    expect(await state.changeSettings({ folder: "Evil" })).toMatchObject({ ok: false, code: "NEEDS_CONFIRMATION" });
    expect(await getOpenWithDefaults()).toEqual({});
  });
});

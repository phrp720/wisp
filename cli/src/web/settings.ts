import { getNotify, getOpenWithDefaults, setNotify, setOpenWithDefaults } from "../core/config.js";
import { addWebhook, lastDelivery, maskWebhook, NOTIFY_WHEN as WHEN, readDeliveries } from "../core/notify.js";
import { detectEnvironment } from "../core/system/environment.js";
import { installedEditors } from "../core/system/editors.js";
import { getPlatform } from "../platform/index.js";
import { MULTIPLEXERS } from "../platform/terminals.js";
import type { ActionAnswer, SettingsChange, SettingsInfo } from "./protocol.js";

export async function readSettings(): Promise<SettingsInfo> {
  const environment = detectEnvironment();
  const platform = getPlatform(environment.os);
  const [opening, notify, deliveries] = await Promise.all([getOpenWithDefaults(), getNotify(), readDeliveries().catch(() => ({}))]);
  const terminals = [...platform.knownTerminals(), ...MULTIPLEXERS];
  return {
    editors: installedEditors(environment.os).map((editor) => ({ value: editor.value, label: editor.label })),
    terminals: terminals.map((name) => ({ value: name, label: (MULTIPLEXERS as readonly string[]).includes(name) ? `in a ${name} session` : `in a ${name} window` })),
    folder: opening.folder ?? "",
    file: opening.file ?? "",
    terminal: opening.terminal ?? "",
    when: notify.when,
    whenChoices: (Object.keys(WHEN) as (keyof typeof WHEN)[]).map((value) => ({ value, label: WHEN[value] })),
    screen: notify.screen,
    webhooks: notify.webhooks.map((hook, index) => {
      const delivery = lastDelivery(deliveries, hook.url);
      return {
        index,
        shown: maskWebhook(hook.url),
        ...(hook.workspaces ? { workspaces: hook.workspaces } : {}),
        delivery: !delivery ? "nothing sent yet" : delivery.ok ? "last one delivered" : `last one failed: ${delivery.problem ?? "no reason given"}`,
        ...(delivery && !delivery.ok ? { failing: true } : {}),
      };
    }),
  };
}

export async function changeSettings(change: SettingsChange): Promise<ActionAnswer> {
  const opening: { folder?: string; file?: string; terminal?: string } = {};
  for (const key of ["folder", "file", "terminal"] as const) if (typeof change[key] === "string") opening[key] = change[key];
  if (Object.keys(opening).length > 0) await setOpenWithDefaults(opening);

  if (change.when !== undefined && !(change.when in WHEN)) return { ok: false, code: "INVALID_INPUT", message: "Wisp doesn't know that choice" };
  const notify = await getNotify();
  let webhooks = notify.webhooks;
  const errors: Record<string, string> = {};
  for (const [at, url] of (change.addWebhooks?.urls ?? []).entries()) {
    if (!url.trim()) continue;
    try {
      webhooks = addWebhook(webhooks, url.trim(), change.addWebhooks?.workspaces ?? []);
    } catch (error) {
      errors[`url${at}`] = error instanceof Error ? error.message.replace(/^"[^"]*": /, "") : String(error);
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, code: "INVALID_INPUT", message: "Check the addresses", errors };
  if (change.webhookWorkspaces) {
    const { index, workspaces } = change.webhookWorkspaces;
    webhooks = webhooks.map((hook, at) => (at === index ? { url: hook.url, ...(workspaces.length > 0 ? { workspaces } : {}) } : hook));
  }
  if (typeof change.removeWebhook === "number") webhooks = webhooks.filter((_hook, at) => at !== change.removeWebhook);
  const touched = change.when !== undefined || typeof change.screen === "boolean" || webhooks !== notify.webhooks;
  if (touched) {
    await setNotify({
      ...(change.when !== undefined ? { when: change.when } : {}),
      ...(typeof change.screen === "boolean" ? { screen: change.screen } : {}),
      ...(webhooks !== notify.webhooks ? { webhooks } : {}),
    });
  }
  return { ok: true, message: "Settings saved" };
}

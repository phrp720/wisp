import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import type { RepoInfo } from "./protocol.js";

const KEPT_MS = 15_000;
const known = new Map<string, { at: number; repo: RepoInfo | undefined }>();

export function webUrl(remote: string): { url: string; host: string; name: string } | undefined {
  const text = remote.trim();
  const scp = /^[\w.-]+@([\w.-]+):(.+?)(?:\.git)?\/?$/.exec(text);
  const full = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([\w.-]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(text);
  const found = scp ?? full;
  if (!found) return undefined;
  const host = (found[1] as string).toLowerCase();
  const name = found[2] as string;
  if (!/^[\w.-]+(\/[\w.-]+)+$/.test(name)) return undefined;
  return { url: `https://${host}/${name}`, host, name };
}

async function gitDir(from: string): Promise<string | undefined> {
  let dir = resolve(from);
  for (;;) {
    const candidate = join(dir, ".git");
    const found = await stat(candidate).catch(() => undefined);
    if (found?.isDirectory()) return candidate;
    if (found?.isFile()) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(await readFile(candidate, "utf8").catch(() => ""));
      if (pointer) return resolve(dir, (pointer[1] as string).trim());
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export function originOf(config: string): string | undefined {
  const section = /\[remote "origin"\]([\s\S]*?)(?=\n\[|$)/.exec(config);
  return section ? /^\s*url\s*=\s*(.+)$/m.exec(section[1] as string)?.[1]?.trim() : undefined;
}

async function read(dir: string): Promise<RepoInfo | undefined> {
  const git = await gitDir(dir);
  if (!git) return undefined;
  const commonDir = await readFile(join(git, "commondir"), "utf8").then((text) => resolve(git, text.trim())).catch(() => git);
  const config = await readFile(join(commonDir, "config"), "utf8").catch(() => "");
  const head = await readFile(join(git, "HEAD"), "utf8").catch(() => "");
  const branch = /^ref:\s*refs\/heads\/(.+)$/m.exec(head)?.[1]?.trim();
  const origin = originOf(config);
  const web = origin ? webUrl(origin) : undefined;
  if (!web && !branch) return undefined;
  return { ...(web ?? {}), ...(branch ? { branch } : {}) };
}

export async function repoOf(dir: string, now = Date.now()): Promise<RepoInfo | undefined> {
  const cached = known.get(dir);
  if (cached && now - cached.at < KEPT_MS) return cached.repo;
  const repo = await read(dir).catch(() => undefined);
  known.set(dir, { at: now, repo });
  return repo;
}

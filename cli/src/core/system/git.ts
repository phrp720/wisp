import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface Worktree {
  repo: string;
  top: string;
  branch: string;
  main: boolean;
}

async function real(path: string): Promise<string | undefined> {
  return realpath(path).catch(() => undefined);
}

async function text(path: string): Promise<string | undefined> {
  return (await readFile(path, "utf8").catch(() => undefined))?.trim();
}

async function branchOf(gitdir: string): Promise<string> {
  const head = (await text(join(gitdir, "HEAD"))) ?? "";
  const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
  return ref ? (ref[1] as string) : head.slice(0, 7) || "detached";
}

export async function worktreeOf(from: string): Promise<Worktree | undefined> {
  let dir = resolve(from);
  for (;;) {
    const dotGit = join(dir, ".git");
    const found = await stat(dotGit).catch(() => undefined);
    if (found?.isDirectory()) {
      const repo = await real(dotGit);
      const top = await real(dir);
      if (!repo || !top) return undefined;
      return { repo, top, branch: await branchOf(dotGit), main: true };
    }
    if (found?.isFile()) return linked(dir, dotGit);
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

async function linked(dir: string, dotGit: string): Promise<Worktree | undefined> {
  const pointer = /^gitdir:\s*(.+)$/m.exec((await text(dotGit)) ?? "")?.[1]?.trim();
  if (!pointer) return undefined;
  const gitdir = await real(isAbsolute(pointer) ? pointer : resolve(dir, pointer));
  if (!gitdir) return undefined;
  const common = await text(join(gitdir, "commondir"));
  const repo = await real(common ? resolve(gitdir, common) : gitdir);
  const top = await real(dir);
  const back = await text(join(gitdir, "gitdir"));
  if (!repo || !top || !back) return undefined;
  const inside = relative(join(repo, "worktrees"), gitdir);
  if (inside.startsWith("..") || isAbsolute(inside) || inside.includes(sep)) return undefined;
  if ((await real(resolve(gitdir, back))) !== (await real(dotGit))) return undefined;
  return { repo, top, branch: await branchOf(gitdir), main: false };
}

export async function sameRepoPlace(left: string, right: string): Promise<boolean> {
  const [one, two] = await Promise.all([worktreeOf(dirname(left)), worktreeOf(dirname(right))]);
  if (!one || !two || one.repo !== two.repo || one.top === two.top) return false;
  const [a, b] = await Promise.all([real(left), real(right)]);
  return Boolean(a && b) && relative(one.top, a as string) === relative(two.top, b as string);
}

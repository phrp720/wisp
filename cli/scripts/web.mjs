import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "src", "web", "page.generated.ts");

export async function webPage() {
  const bundle = await build({
    entryPoints: [join(root, "src", "web", "client", "main.tsx")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    minify: true,
    legalComments: "none",
    define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".svg": "dataurl" },
    logLevel: "warning",
  });
  const script = bundle.outputFiles[0].text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  const style = (await readFile(join(root, "src", "web", "client", "style.css"), "utf8")).replace(/<\/(style)/gi, "<\\/$1");
  const logo = `data:image/svg+xml;base64,${(await readFile(join(root, "src", "web", "client", "logo.svg"))).toString("base64")}`;
  const html = `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Wisp</title><link rel="icon" type="image/svg+xml" href="${logo}"><style>${style}</style></head><body><div id="root"></div><script>${script}</script></body></html>`;
  return `export const PAGE = ${JSON.stringify(html)};\n`;
}

export async function writeWebPage() {
  const next = await webPage();
  const now = await readFile(target, "utf8").catch(() => "");
  if (now !== next) await writeFile(target, next);
  return target;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await writeWebPage();

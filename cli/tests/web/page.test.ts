import { describe, expect, it } from "vitest";

import { webPage } from "../../scripts/web.mjs";

describe("the web page", () => {
  it("is one self-contained document whose script can't be cut short", async () => {
    const module = await webPage();
    const html = JSON.parse(module.replace(/^export const PAGE = /, "").replace(/;\n$/, "")) as string;
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<div id="root"></div>');
    const script = html.slice(html.indexOf("<script>") + "<script>".length, html.lastIndexOf("</script>"));
    expect(script.length).toBeGreaterThan(1000);
    expect(script.toLowerCase()).not.toContain("</script");
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+stylesheet/);
  });
});

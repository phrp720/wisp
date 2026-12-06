export type Tab = "pipelines" | "running" | "history" | "settings";

export interface Place {
  tab: Tab;
  workspace?: string;
  pipeline?: string;
  edit?: boolean;
  run?: string;
  who?: string;
}

const TABS: readonly Tab[] = ["pipelines", "running", "history", "settings"];

export function readPlace(hash: string): Place {
  const [head = "", rest = ""] = hash.replace(/^#/, "").split("?", 2);
  const tab = (TABS as readonly string[]).includes(head) ? (head as Tab) : "pipelines";
  const params = new URLSearchParams(rest);
  const place: Place = { tab };
  if (tab === "pipelines") {
    const workspace = params.get("workspace");
    const pipeline = params.get("pipeline");
    if (workspace) place.workspace = workspace;
    if (workspace && pipeline) place.pipeline = pipeline;
    if (workspace && pipeline && params.get("edit") === "1") place.edit = true;
  }
  if (tab === "history") {
    const run = params.get("run");
    if (run) place.run = run;
  }
  const who = params.get("who");
  if (who && (tab === "history" || tab === "running")) place.who = who;
  return place;
}

export function writePlace(place: Place): string {
  const params = new URLSearchParams();
  if (place.tab === "pipelines" && place.workspace) {
    params.set("workspace", place.workspace);
    if (place.pipeline) params.set("pipeline", place.pipeline);
    if (place.pipeline && place.edit) params.set("edit", "1");
  }
  if (place.tab === "history" && place.run) params.set("run", place.run);
  if ((place.tab === "history" || place.tab === "running") && place.who) params.set("who", place.who);
  const query = params.toString();
  return `#${place.tab}${query ? `?${query}` : ""}`;
}

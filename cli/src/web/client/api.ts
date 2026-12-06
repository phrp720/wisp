import type { Action, ActionAnswer, CheckInfo, EditorPipeline, FormField, GraphNode, SettingsInfo, SetupDraft, Snapshot } from "../protocol.js";

const KEY = "wisp-token";

export function takeToken(): string {
  const params = new URLSearchParams(window.location.search);
  const given = params.get("token");
  if (given) {
    sessionStorage.setItem(KEY, given);
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    return given;
  }
  return sessionStorage.getItem(KEY) ?? "";
}

export class Api {
  constructor(private readonly token: string) {}

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(path, { ...init, headers: { ...(init.headers ?? {}), "x-wisp-token": this.token, ...(init.body ? { "content-type": "application/json" } : {}) } });
    if (response.status === 401) throw new Unauthorized();
    const value = (await response.json()) as T & { ok?: boolean; message?: string };
    if (!response.ok) throw new Error(value.message ?? `${response.status}`);
    return value;
  }

  choosePath(kind: "folder" | "file", project?: string): Promise<{ path?: string; message?: string }> {
    return this.call<{ path?: string; message?: string }>("/api/choose", { method: "POST", body: JSON.stringify({ kind, ...(project ? { project } : {}) }) });
  }

  setup(dir: string): Promise<SetupDraft> {
    return this.call<SetupDraft>(`/api/setup?${new URLSearchParams({ dir })}`);
  }

  settings(): Promise<SettingsInfo> {
    return this.call<SettingsInfo>("/api/settings");
  }

  state(all = false): Promise<Snapshot> {
    return this.call<Snapshot>(all ? "/api/state?all=1" : "/api/state");
  }

  async log(query: Record<string, string>): Promise<string> {
    return (await this.call<{ text: string }>(`/api/log?${new URLSearchParams(query).toString()}`)).text;
  }

  async graph(history: string): Promise<GraphNode[]> {
    return (await this.call<{ nodes: GraphNode[] }>(`/api/graph?${new URLSearchParams({ history }).toString()}`)).nodes;
  }

  async check(file: string): Promise<CheckInfo | null> {
    return (await this.call<{ check: CheckInfo | null }>(`/api/check?${new URLSearchParams({ file }).toString()}`)).check;
  }

  async editor(file: string, pipeline: string): Promise<EditorPipeline | null> {
    return (await this.call<{ pipeline: EditorPipeline | null }>(`/api/pipeline?${new URLSearchParams({ file, pipeline }).toString()}`)).pipeline;
  }

  stepForm(kind: string, values: Record<string, string>): Promise<{ fields: FormField[]; errors: Record<string, string> }> {
    return this.call("/api/step-form", { method: "POST", body: JSON.stringify({ kind, values }) });
  }

  act(action: Action): Promise<ActionAnswer> {
    return this.call<ActionAnswer>("/api/action", { method: "POST", body: JSON.stringify(action) });
  }
}

export class Unauthorized extends Error {
  constructor() {
    super("This page needs the address `wisp ui` printed, with its token.");
  }
}

export type Trust = "trusted" | "untrusted" | "stale";

export interface Snapshot {
  version: string;
  canEdit: boolean;
  editNote?: string;
  here?: string;
  workspaces: WorkspaceInfo[];
  unreadable: { file: string; error: string }[];
  running: RunningRow[];
  history: HistoryRun[];
  dockerError?: string;
  notices: { id: number; text: string }[];
}

export interface WorkspaceInfo {
  file: string;
  name: string;
  ownName?: string;
  worktree?: { branch: string; main: boolean };
  icon?: string;
  notes?: string;
  personal: boolean;
  trust: Trust;
  pipelines: PipelineInfo[];
  repo?: RepoInfo;
}

export interface GraphNode {
  label: string;
  detail?: string;
  ok: boolean;
  skipped?: boolean;
  cancelled?: boolean;
  state?: "running" | "waiting";
  after: number[];
  kind?: string;
  value?: string;
  pipeline?: string;
  path?: string[];
  ms?: number;
  steps?: number[];
  group?: string;
  members?: number;
}

export interface PipelineInfo {
  label: string;
  graph: GraphNode[];
  slug: string;
  notes?: string;
  steps: number;
  needs: string[];
  needsAll: string[];
  status: { running: number; total: number; failing: number };
  waitingForTrust: number;
  inputs?: { name: string; ask: string; choices?: string[]; default?: string; from?: string }[];
  lastRun?: { id: string; number?: number; ok: boolean; cancelled?: boolean; running?: boolean; startedAt: string; agent?: string };
}

export type Tone = "good" | "busy" | "bad" | "off";

interface RowBase {
  key: string;
  depth: number;
  guides: string;
  group?: string;
}

export type RunningRow =
  | (RowBase & {
      kind: "group";
      title: string;
      workspace?: string;
      workspaceName: string;
      pipeline?: string;
      number?: number;
      agent?: string;
      session?: string;
      history?: string;
      tally: { up: number; bad: number; total: number };
    })
  | (RowBase & {
      kind: "step";
      label: string;
      isPipeline: boolean;
      via?: string[];
      target?: { file: string; pipeline: string };
      state: "running" | "waiting" | "ok" | "failed" | "skipped";
      durationMs: number;
      history: string;
      index: number;
      hasLog: boolean;
    })
  | (RowBase & {
      kind: "process";
      id: string;
      label: string;
      command: string;
      cwd?: string;
      alive: boolean;
      waiting?: string;
      exitCode?: number;
      startedAt: string;
      agent?: string;
      session?: string;
      where: string;
      pipeline?: string;
      workspaceName: string;
      historyId?: string;
    })
  | (RowBase & {
      kind: "container";
      name: string;
      service: string;
      image: string;
      state: string;
      status: string;
      ports: string[];
      mood: { word: string; tone: Tone };
    });

export interface HistoryRun {
  id: string;
  workspace: string;
  workspaceName: string;
  pipeline: string;
  number?: number;
  ok: boolean;
  cancelled?: boolean;
  running?: boolean;
  interrupted?: boolean;
  startedAt: string;
  finishedAt: string;
  trigger?: string;
  agent?: string;
  session?: string;
  git?: { branch: string; commit: string; subject?: string };
  inputs?: Record<string, string>;
  steps: HistoryStepInfo[];
}

export interface HistoryStepInfo {
  index: number;
  kind: string;
  label: string;
  value: string;
  ok: boolean;
  skipped?: boolean;
  cancelled?: boolean;
  error?: string;
  note?: string;
  durationMs: number;
  pipeline?: string;
  via?: string[];
  offsetMs?: number;
  hasLog: boolean;
  state?: "running" | "waiting";
}

export interface InputField {
  name: string;
  ask: string;
  default?: string;
  choices?: string[];
}

export type RunAnswer =
  | { ok: true }
  | { ok: false; code: "ASK"; questions: string[]; inputs: InputField[] }
  | { ok: false; code: "ALREADY_RUNNING"; what: string }
  | { ok: false; code: string; message: string };

export interface RunRequest {
  file: string;
  pipeline: string;
  inputs?: Record<string, string>;
  confirmed?: boolean;
  restart?: boolean;
  retry?: string;
}

export interface CheckInfo {
  file: string;
  name: string;
  hash?: string;
  trust: Trust;
  personal: boolean;
  diagnostics: { level: "error" | "warning" | "note"; at: string; message: string }[];
  withheld: { kind: string; label: string; value: string; cwd?: string; reason?: string }[];
  changes?: { trustedAt: string; files: { file: string; lines: { kind: "same" | "added" | "removed"; text: string }[] }[] };
  canTrust: boolean;
  whyNot?: string;
}

export interface StepKindInfo {
  kind: string;
  group: string;
  title: string;
  example: string;
}

export interface FormField {
  key: string;
  label: string;
  hint: string;
  required: boolean;
  placeholder?: string;
  choices?: { value: string; label: string }[];
  guess?: string;
}

export interface EditorStep {
  index: number;
  kind?: string;
  text: string;
  name: string;
  values: Record<string, string>;
  after: number[];
}

export interface EditorPipeline {
  file: string;
  label: string;
  slug?: string;
  notes?: string;
  keepGoing: boolean;
  confirm?: string;
  inputs: { name: string; values: Record<string, string> }[];
  steps: EditorStep[];
  kinds: StepKindInfo[];
  pipelines: string[];
}

export interface DryRunStep {
  label: string;
  kind: string;
  value: string;
  ok: boolean;
  skipped?: boolean;
  note?: string;
  error?: string;
  pipeline?: string;
}

export type Edit =
  | { op: "workspace-create"; name: string; icon?: string; notes?: string }
  | { op: "workspace-init"; dir: string; name: string; only: string[]; icon?: string; notes?: string; agents?: boolean }
  | { op: "workspace-details"; file: string; name: string; icon: string; notes: string }
  | { op: "workspace-delete"; file: string }
  | { op: "pipeline-add"; file: string; label: string; slug?: string; notes?: string }
  | { op: "pipeline-rename"; file: string; pipeline: string; label: string }
  | { op: "pipeline-notes"; file: string; pipeline: string; notes: string }
  | { op: "pipeline-slug"; file: string; pipeline: string; slug: string }
  | { op: "pipeline-delete"; file: string; pipeline: string }
  | { op: "pipeline-move"; file: string; pipeline: string; by: -1 | 1 }
  | { op: "pipeline-keep-going"; file: string; pipeline: string; on: boolean }
  | { op: "pipeline-confirm"; file: string; pipeline: string; question: string }
  | { op: "input-set"; file: string; pipeline: string; previous?: string; values: Record<string, string> }
  | { op: "input-remove"; file: string; pipeline: string; name: string }
  | { op: "step-add"; file: string; pipeline: string; kind: string; values: Record<string, string>; at?: number }
  | { op: "step-replace"; file: string; pipeline: string; index: number; kind: string; values: Record<string, string> }
  | { op: "step-remove"; file: string; pipeline: string; index: number }
  | { op: "step-move"; file: string; pipeline: string; index: number; by: -1 | 1 }
  | { op: "step-after"; file: string; pipeline: string; index: number; on: number[] }
  | { op: "history-forget"; ids: string[] };

export type Action =
  | { kind: "edit"; edit: Edit }
  | { kind: "dry-run"; file: string; pipeline: string }
  | { kind: "trust"; file: string; hash: string }
  | { kind: "run"; request: RunRequest }
  | { kind: "stop-pipeline"; file: string; pipeline: string; deps: boolean }
  | { kind: "process"; id: string; action: "stop" | "restart" }
  | { kind: "stop-runs"; ids: string[] }
  | { kind: "container"; name: string; action: "stop" | "start" | "restart" }
  | { kind: "cancel"; history: string }
  | { kind: "reveal"; path: string }
  | { kind: "settings"; change: SettingsChange };

export interface ActionAnswer {
  ok: boolean;
  message?: string;
  code?: string;
  run?: RunAnswer;
  errors?: Record<string, string>;
  dryRun?: DryRunStep[];
  file?: string;
}


export type SetupDraft =
  | { ok: true; dir: string; shown: string; name: string; found: string[]; pipelines: { label: string; steps: string[] }[]; inside?: string }
  | { ok: false; message: string; existing?: string };

export interface RepoInfo {
  url?: string;
  host?: string;
  name?: string;
  branch?: string;
}

export interface SettingsInfo {
  editors: { value: string; label: string }[];
  terminals: { value: string; label: string }[];
  folder: string;
  file: string;
  terminal: string;
  when: string;
  whenChoices: { value: string; label: string }[];
  screen: boolean;
  webhooks: { index: number; shown: string; workspaces?: string[]; delivery: string; failing?: boolean }[];
}

export interface SettingsChange {
  folder?: string;
  file?: string;
  terminal?: string;
  when?: "failures" | "changes" | "all" | "off";
  screen?: boolean;
  addWebhooks?: { urls: string[]; workspaces: string[] };
  webhookWorkspaces?: { index: number; workspaces: string[] };
  removeWebhook?: number;
}

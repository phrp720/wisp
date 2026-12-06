import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Folder01Icon,
  Loading03Icon,
  MinusSignCircleIcon,
  PlayIcon,
  RefreshIcon,
  Search01Icon,
  SparklesIcon,
  ClaudeIcon,
  GoogleGeminiIcon,
  ChatGptIcon,
  CopilotIcon,
  StopIcon,
  WorkflowSquare03Icon,
  Alert02Icon,
  FileValidationIcon,
  InformationCircleIcon,
  SecurityCheckIcon,
  Sun03Icon,
  Moon02Icon,
  CommandLineIcon,
  ContainerIcon,
  Link04Icon,
  File01Icon,
  AppStoreIcon,
  Copy01Icon,
  Add01Icon,
  PencilEdit02Icon,
  Delete02Icon,
  ArrowUp01Icon,
  ArrowLeft01Icon,
  EyeIcon,
  Tick02Icon,
  KeyboardIcon,
  PlusSignIcon,
  MinusSignIcon,
  FitToScreenIcon,
  Cancel01Icon,
  GithubIcon,
  GitlabIcon,
  SourceCodeIcon,
  GitBranchIcon,
  Settings02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";

export const ICONS = {
  open: ArrowDown01Icon,
  closed: ArrowRight01Icon,
  failed: CancelCircleIcon,
  ok: CheckmarkCircle02Icon,
  waiting: Clock01Icon,
  workspace: Folder01Icon,
  running: Loading03Icon,
  skipped: MinusSignCircleIcon,
  run: PlayIcon,
  restart: RefreshIcon,
  search: Search01Icon,
  agent: SparklesIcon,
  claude: ClaudeIcon,
  gemini: GoogleGeminiIcon,
  openai: ChatGptIcon,
  copilot: CopilotIcon,
  stop: StopIcon,
  pipeline: WorkflowSquare03Icon,
  warning: Alert02Icon,
  check: FileValidationIcon,
  note: InformationCircleIcon,
  trust: SecurityCheckIcon,
  light: Sun03Icon,
  dark: Moon02Icon,
  command: CommandLineIcon,
  compose: ContainerIcon,
  link: Link04Icon,
  file: File01Icon,
  app: AppStoreIcon,
  copy: Copy01Icon,
  add: Add01Icon,
  edit: PencilEdit02Icon,
  remove: Delete02Icon,
  up: ArrowUp01Icon,
  back: ArrowLeft01Icon,
  preview: EyeIcon,
  done: Tick02Icon,
  keys: KeyboardIcon,
  zoomIn: PlusSignIcon,
  zoomOut: MinusSignIcon,
  fit: FitToScreenIcon,
  close: Cancel01Icon,
  github: GithubIcon,
  gitlab: GitlabIcon,
  repo: SourceCodeIcon,
  branch: GitBranchIcon,
  settings: Settings02Icon,
} satisfies Record<string, IconSvgElement>;

export type IconName = keyof typeof ICONS;

export function agentIcon(agent: string | undefined): IconName {
  const name = (agent ?? "").toLowerCase();
  if (name.includes("claude")) return "claude";
  if (name.includes("gemini")) return "gemini";
  if (name.includes("codex") || name.includes("openai") || name.includes("chatgpt")) return "openai";
  if (name.includes("copilot")) return "copilot";
  return "agent";
}

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return <HugeiconsIcon icon={ICONS[name]} size={size} strokeWidth={2} className={`icon ${name === "running" ? "spin" : ""} ${className ?? ""}`} />;
}

export type Status = "ok" | "failed" | "running" | "waiting" | "skipped" | "cancelled";

export function StatusIcon({ status, size = 16 }: { status: Status; size?: number }) {
  const name: IconName = status === "cancelled" ? "skipped" : status;
  return <Icon name={name} size={size} className={`status-${status}`} />;
}

export function kindIcon(kind: string | undefined): IconName {
  switch (kind) {
    case "command":
    case "run":
      return "command";
    case "compose":
      return "compose";
    case "wait":
      return "waiting";
    case "link":
    case "url":
      return "link";
    case "folder":
      return "workspace";
    case "file":
      return "file";
    case "app":
      return "app";
    case "pipeline":
      return "pipeline";
    default:
      return "command";
  }
}

export function WorkspaceIcon({ icon, size = 16 }: { icon?: string | undefined; size?: number }) {
  if (!icon) return <Icon name="workspace" size={size} className="secondary" />;
  return (
    <span className="ws-glyph" style={{ width: size, height: size, fontSize: size - 2 }} aria-hidden>
      {icon}
    </span>
  );
}

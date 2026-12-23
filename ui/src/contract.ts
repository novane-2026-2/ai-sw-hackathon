export type Platform =
  | "chatgpt"
  | "claude"
  | "gemini"
  | "grok"
  | "perplexity"
  | "cursor"
  | "vscode"
  | "other";
export type Source = "accessibility" | "ocr" | "manual";
export type Skill =
  | "none"
  | "goal"
  | "audience"
  | "format"
  | "constraints"
  | "preserve"
  | "concision"
  | "context"
  | "model"
  | "mcp"
  | "skills"
  | "search"
  | "automation";
export type Ref = { draftId: string; revision: number };
export type AnalyzeRequest = Ref & {
  requestId: string;
  platform: Platform;
  source: Source;
  text: string;
  context: string;
  mode: "auto" | "review" | "ask";
  choiceId: string | null;
  level: number;
  remoteAllowed: boolean;
};
export type Usage = {
  engine: "local" | "remote" | "mock";
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  basis: "measured" | "estimated" | "none";
  latencyMs: number;
};
export type Analysis = Ref & {
  requestId: string;
  status: "pass" | "clarify" | "suggest" | "tip";
  question: string | null;
  choices: { id: string; label: string }[];
  suggestionId: string | null;
  rewrite: string | null;
  tip: string;
  skill: Skill;
  usage: Usage;
};
export type GhostEvent = Ref & {
  eventId: string;
  kind:
    | "applied"
    | "copied"
    | "kept"
    | "undone"
    | "independent"
    | "retry"
    | "completed";
  skill: Skill;
};
export type Stats = {
  analyzed: number;
  applied: number;
  copied: number;
  kept: number;
  undone: number;
  independent: number;
  retries: number;
  completed: number;
  measuredCoachTokens: number;
  estimatedCoachTokens: number;
  level: number;
};
export type Failure = {
  code:
    | "BAD_REQUEST"
    | "UNAUTHORIZED"
    | "UNAVAILABLE"
    | "TIMEOUT"
    | "STALE"
    | "TARGET_CHANGED"
    | "COPY_ONLY"
    | "PERMISSION_DENIED"
    | "CANCELLED"
    | "INTERNAL";
  message: string;
  retryable: boolean;
};
export type Panel = "overlay" | "dashboard" | "settings" | "onboarding";
export type Settings = {
  paused: boolean;
  showHints: boolean;
  startAtLogin: boolean;
  autoLocal: boolean;
};
export type Draft = Ref & {
  platform: Platform;
  source: Source;
  text: string;
  canApply: boolean;
};
export type Snapshot = {
  seq: number;
  panel: Panel;
  mascot:
    | "idle"
    | "wave"
    | "reading"
    | "idea"
    | "thumbs-up"
    | "sparkle"
    | "sleep"
    | "fade";
  connection: "online" | "offline" | "demo";
  capture: "off" | "active" | "denied";
  settings: Settings;
  draft: Draft | null;
  analysis: Analysis | null;
  busy: boolean;
  undoId: string | null;
  stats: Stats;
  error: Failure | null;
};
export type Command =
  | ({ type: "review"; choiceId: string | null; remote: boolean } & Ref)
  | { type: "ask"; text: string; remote: boolean }
  | { type: "manual"; text: string }
  | ({ type: "apply" | "copy"; suggestionId: string } & Ref)
  | ({ type: "keep" | "retry" | "completed" } & Ref)
  | { type: "undo"; undoId: string }
  | { type: "panel"; panel: Panel }
  | { type: "settings"; settings: Settings }
  | { type: "startCapture" | "stopCapture" | "refreshStats" | "clearHistory" };
export type Receipt = { ok: true } | Failure;
export interface GhostBridge {
  getState(): Promise<Snapshot>;
  subscribe(listener: (state: Snapshot) => void): () => void;
  command(cmd: Command): Promise<Receipt>;
}
declare global {
  interface Window {
    ghost?: GhostBridge;
  }
}

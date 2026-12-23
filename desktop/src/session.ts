import { createHash, randomUUID } from "node:crypto";
import type { Analysis, AnalyzeRequest, Command, Draft, Failure, GhostEvent, Receipt, Snapshot, Stats } from "./contract";
import type { Approval, RemoteTarget } from "./remote";
import type { Profile } from "./profile";

export interface Api {
  readonly remoteTarget?: RemoteTarget;
  analyze(request: AnalyzeRequest, signal: AbortSignal): Promise<Analysis>;
  record(event: GhostEvent): Promise<void>;
  stats(withProfile?: (profile: Profile) => void): Promise<Stats>;
  clear(): Promise<void>;
}
export interface Editor {
  replace(before: string, after: string): Promise<boolean>;
  copy(text: string): void;
}
export function failure(code: Failure["code"], message: string): Failure {
  return { code, message, retryable: code === "UNAVAILABLE" || code === "TIMEOUT" };
}
const stale = failure("STALE", "초안이 바뀌었어요. 다시 검토해 주세요.");
const unavailable = failure("UNAVAILABLE", "로컬 서버 연결을 확인해 주세요.");
const ok = { ok: true } as const;

function emptyStats(): Stats {
  return { analyzed: 0, applied: 0, kept: 0, copied: 0, undone: 0, independent: 0,
    retries: 0, completed: 0, measuredCoachTokens: 0, estimatedCoachTokens: 0, level: 1 };
}

// Used in memory only, to reject duplicate IME events and edits reverted to the same text.
function fingerprint(text: string) {
  return createHash("sha256").update(text.normalize("NFKC").trim().replace(/\s+/gu, " ")).digest("hex");
}

export class Session {
  state: Snapshot = {
    seq: 0, panel: "overlay", connection: "offline", capture: "off", mascot: "wave",
    settings: { paused: false, autoLocal: true, showHints: true, startAtLogin: false },
    draft: null, analysis: null, error: null, busy: false, undoId: null,
    stats: emptyStats(),
  };
  private timer?: NodeJS.Timeout;
  private request?: { controller: AbortController; mode: AnalyzeRequest["mode"] };
  private original?: string;
  private editorDraft: Draft | null = null;
  private statsVersion = 0;
  private currentProfile: Profile = {};
  private editing = false;
  private clearing = false;
  private writes = new Set<Promise<void>>();
  private coached?: { revision: number; fingerprint: string; skill: Analysis["skill"]; rewrite?: string };
  private creditClosed = false;

  constructor(private api: Api, private editor: Editor, private publish: (s: Snapshot) => void) {}

  get remoteTarget() {
    return this.state.connection === "online" ? this.api.remoteTarget : undefined;
  }

  get profile() {
    return this.currentProfile;
  }

  private get canAuto() {
    const { settings, stats } = this.state;
    return !this.clearing && !settings.paused && settings.autoLocal && stats.level < 5;
  }

  update(change: Partial<Snapshot>) {
    if (change.connection === "offline") {
      this.currentProfile = {};
      this.statsVersion++;
    }
    this.state = { ...this.state, ...change, seq: this.state.seq + 1 };
    if (!this.canAuto) {
      clearTimeout(this.timer);
      if (this.request?.mode === "auto") {
        this.request.controller.abort();
        this.request = undefined;
        this.state.busy = false;
        if (this.state.mascot === "reading") this.state.mascot = "idle";
      }
    }
    this.publish(this.state);
  }

  invalidate() {
    clearTimeout(this.timer);
    this.request?.controller.abort();
    this.request = undefined;
    this.original = undefined;
    this.update({ busy: false, analysis: null, undoId: null, error: null, mascot: "idle" });
  }

  edit(text: string, composing = false) {
    this.invalidate();
    const previous = this.editorDraft;
    if (composing) {
      this.update({ draft: null });
      return;
    }
    if (!text.trim() || !previous) {
      this.coached = undefined;
      this.creditClosed = false;
    }
    if ([...text].length > 16000) {
      this.editorDraft = null;
      this.update({ draft: null, error: failure("BAD_REQUEST", "초안을 16,000자 이내로 줄여 주세요.") });
      return;
    }
    this.editorDraft = text.trim() ? {
      draftId: previous?.draftId ?? randomUUID(), revision: (previous?.revision ?? 0) + 1,
      source: "accessibility", platform: "other", text, canApply: true,
    } : null;
    this.update({ draft: this.editorDraft });
    if (this.editorDraft && this.canAuto) {
      const draft = this.editorDraft;
      this.timer = setTimeout(() => {
        if (this.canAuto && this.state.draft === draft) void this.review("auto", null);
      }, 700);
    }
  }

  async refresh() {
    if (this.clearing) return;
    const version = ++this.statsVersion;
    try {
      let profile: Profile = {};
      const stats = await this.api.stats(data => { profile = data; });
      if (version === this.statsVersion) {
        this.currentProfile = profile;
        const mascot = stats.level > this.state.stats.level ? "fade" : this.state.mascot;
        this.update({ stats, mascot });
      }
    } catch {
      if (version === this.statsVersion) this.update({ error: unavailable });
    }
  }

  private async record(kind: GhostEvent["kind"], draft: Draft, skill: Analysis["skill"]) {
    try {
      const write = this.api.record({ kind, eventId: randomUUID(), skill,
        draftId: draft.draftId, revision: draft.revision });
      this.writes.add(write);
      try { await write; } finally { this.writes.delete(write); }
      await this.refresh();
    } catch {
      if (!this.clearing) this.update({ error: failure("UNAVAILABLE", "통계를 기록할 수 없어요.") });
    }
  }

  private async clearHistory(): Promise<Receipt> {
    this.clearing = true;
    this.statsVersion++;
    this.invalidate();
    try {
      // A delayed write must finish before deletion, never after it.
      await Promise.allSettled([...this.writes]);
      await this.api.clear();
      this.currentProfile = {};
      this.coached = undefined;
      this.creditClosed = false;
      this.update({ stats: emptyStats(), mascot: "idle" });
    } catch {
      return unavailable;
    } finally {
      this.clearing = false;
    }
    await this.refresh();
    return ok;
  }

  private earnedSkill(draft: Draft, result: Analysis, choiceId: string | null) {
    // Track only the active editor task, and keep the skill of the original question.
    if (this.creditClosed || draft !== this.editorDraft || draft.source !== "accessibility") return;
    if (choiceId === null && (result.status === "clarify" || result.status === "suggest")) {
      this.coached = { revision: draft.revision, fingerprint: fingerprint(draft.text), skill: result.skill };
    }
    const prior = this.coached;
    if (prior && result.rewrite) prior.rewrite = fingerprint(result.rewrite);
    if (result.status === "pass" && prior && draft.revision > prior.revision &&
        prior.fingerprint !== fingerprint(draft.text) && prior.rewrite !== fingerprint(draft.text)) {
      this.creditClosed = true;
      this.coached = undefined;
      return prior.skill;
    }
  }

  private async review(mode: AnalyzeRequest["mode"], choiceId: string | null, remote = false) {
    const draft = this.state.draft;
    if (!draft || this.clearing || this.state.settings.paused || (mode === "auto" && !this.canAuto)) return;
    this.invalidate();
    const controller = new AbortController();
    this.request = { controller, mode };
    const request: AnalyzeRequest = {
      draftId: draft.draftId, revision: draft.revision, platform: draft.platform,
      source: draft.source, text: draft.text, requestId: randomUUID(), mode, choiceId,
      context: "", level: this.state.stats.level, remoteAllowed: remote && mode !== "auto" && choiceId === null,
    };
    this.update({ busy: true, mascot: "reading" });
    try {
      const result = await this.api.analyze(request, controller.signal);
      if (controller.signal.aborted || this.state.draft !== draft) return;
      if (result.requestId !== request.requestId || result.draftId !== draft.draftId ||
          result.revision !== draft.revision ||
          (result.usage.engine !== "local" && !(request.remoteAllowed && result.usage.engine === "remote")))
        throw new Error();
      this.request = undefined;
      const passed = result.status === "pass";
      const independent = this.earnedSkill(draft, result, choiceId);
      this.update({ analysis: result, busy: false, mascot: passed ? "thumbs-up" : "idea" });
      if (independent) await this.record("independent", draft, independent);
      else await this.refresh();
    } catch {
      if (!controller.signal.aborted) this.update({ error: unavailable, busy: false, mascot: "idle" });
    }
  }

  async command(cmd: Command, approval?: Approval): Promise<Receipt> {
    const { draft, analysis, settings, undoId } = this.state;
    if (this.editing || this.clearing) return stale;
    if ((cmd.type === "apply" || cmd.type === "undo") && this.state.panel !== "overlay") return stale;
    if ("draftId" in cmd && (!draft || cmd.draftId !== draft.draftId || cmd.revision !== draft.revision)) return stale;
    if ("remote" in cmd && cmd.remote) {
      // Approval is bound to the exact preview and expires at the next snapshot.
      if (!this.remoteTarget || this.state.panel !== "overlay" || this.state.busy ||
          !approval || approval.seq !== this.state.seq || approval.target !== this.remoteTarget ||
          approval.mode !== cmd.type || approval.level !== this.state.stats.level ||
          (cmd.type === "ask" ? approval.text !== cmd.text :
            cmd.choiceId !== null || !draft?.canApply || draft !== this.editorDraft ||
            draft.source !== "accessibility" || approval.text !== draft.text)) {
        return failure("PERMISSION_DENIED", "현재 글의 외부 검토를 다시 확인해 주세요.");
      }
    }
    switch (cmd.type) {
      case "panel":
        this.update({ panel: cmd.panel });
        return ok;
      case "settings":
        this.invalidate();
        this.update({ settings: { ...cmd.settings, startAtLogin: false } });
        return ok;
      case "refreshStats":
        await this.refresh();
        return ok;
      case "clearHistory": return this.clearHistory();
      case "startCapture":
        this.update({ capture: "denied" });
        return failure("PERMISSION_DENIED", "화면 캡처를 사용할 수 없어요.");
      case "stopCapture":
        this.update({ capture: "off" });
        return ok;
    }
    if (settings.paused) return failure("CANCELLED", "코칭이 일시정지됐어요.");
    if (cmd.type === "ask" || cmd.type === "manual") {
      this.update({ draft: { text: cmd.text, source: "manual", platform: "other",
        draftId: randomUUID(), revision: 1, canApply: false }, analysis: null, undoId: null });
      void this.review(cmd.type === "ask" ? "ask" : "review", null, cmd.type === "ask" && cmd.remote);
      return ok;
    }
    if (!draft) return stale;
    if (cmd.type === "review") {
      if (cmd.choiceId !== null && (analysis?.status !== "clarify" ||
          !analysis.choices.some(choice => choice.id === cmd.choiceId))) return stale;
      void this.review("review", cmd.choiceId, cmd.remote);
      return ok;
    }
    const skill = analysis?.skill ?? "none";
    if (cmd.type === "retry" || cmd.type === "completed" || cmd.type === "keep") {
      if (cmd.type === "keep") this.invalidate();
      void this.record(cmd.type === "keep" ? "kept" : cmd.type, draft, skill);
      return ok;
    }
    let replacement: string;
    if (cmd.type === "undo") {
      if (!undoId || cmd.undoId !== undoId || !this.original) return stale;
      replacement = this.original;
    } else if (cmd.type === "copy" || cmd.type === "apply") {
      if (!analysis?.rewrite || cmd.suggestionId !== analysis.suggestionId) return stale;
      replacement = analysis.rewrite;
      if (cmd.type === "copy") {
        this.editor.copy(replacement);
        if (draft === this.editorDraft) this.creditClosed = true;
        this.invalidate();
        void this.record("copied", draft, skill);
        return ok;
      }
    } else return stale;
    if (draft !== this.editorDraft || !draft.canApply || draft.source !== "accessibility")
      return failure("COPY_ONLY", "이 초안은 복사만 가능해요.");
    this.editing = true;
    this.invalidate();
    try {
      if (!await this.editor.replace(draft.text, replacement) || this.state.draft !== draft)
        return failure("TARGET_CHANGED", "입력창을 다시 확인해 주세요.");
      const applied = cmd.type === "apply";
      this.creditClosed = true;
      this.original = applied ? draft.text : undefined;
      this.editorDraft = { ...draft, revision: draft.revision + 1, text: replacement };
      this.update({ draft: this.editorDraft, undoId: applied ? randomUUID() : null });
      void this.record(applied ? "applied" : "undone", draft, skill);
      return ok;
    } finally {
      this.editing = false;
    }
  }
}

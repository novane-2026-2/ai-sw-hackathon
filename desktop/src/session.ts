import { randomUUID } from "node:crypto";
import type { Analysis, AnalyzeRequest, Command, Draft, Failure, GhostEvent, Receipt, Snapshot, Stats } from "./contract";

export interface Api {
  analyze(request: AnalyzeRequest, signal: AbortSignal): Promise<Analysis>;
  record(event: GhostEvent): Promise<void>;
  stats(): Promise<Stats>;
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

export class Session {
  state: Snapshot = {
    seq: 0, panel: "overlay", connection: "offline", capture: "off", mascot: "wave",
    settings: { paused: false, autoLocal: true, showHints: true, startAtLogin: false },
    draft: null, analysis: null, error: null, busy: false, undoId: null,
    stats: { analyzed: 0, applied: 0, kept: 0, copied: 0, undone: 0, independent: 0,
      retries: 0, completed: 0, measuredCoachTokens: 0, estimatedCoachTokens: 0, level: 1 },
  };
  private timer?: NodeJS.Timeout;
  private request?: AbortController;
  private original?: string;
  private editorDraft: Draft | null = null;
  private statsVersion = 0;
  private editing = false;

  constructor(private api: Api, private editor: Editor, private publish: (s: Snapshot) => void) {}

  update(change: Partial<Snapshot>) {
    this.state = { ...this.state, ...change, seq: this.state.seq + 1 };
    this.publish(this.state);
  }

  invalidate() {
    clearTimeout(this.timer);
    this.request?.abort();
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
    if (this.editorDraft && this.state.settings.autoLocal && !this.state.settings.paused) {
      this.timer = setTimeout(() => void this.review("auto", null), 700);
    }
  }

  async refresh() {
    const version = ++this.statsVersion;
    try {
      const stats = await this.api.stats();
      if (version === this.statsVersion) {
        const mascot = stats.level > this.state.stats.level ? "fade" : this.state.mascot;
        this.update({ stats, mascot });
      }
    } catch {
      if (version === this.statsVersion) this.update({ error: unavailable });
    }
  }

  private async record(kind: GhostEvent["kind"], draft: Draft, skill: Analysis["skill"]) {
    try {
      await this.api.record({ kind, eventId: randomUUID(), skill,
        draftId: draft.draftId, revision: draft.revision });
      await this.refresh();
    } catch {
      this.update({ error: failure("UNAVAILABLE", "통계를 기록할 수 없어요.") });
    }
  }

  private async review(mode: AnalyzeRequest["mode"], choiceId: string | null) {
    const draft = this.state.draft;
    if (!draft || this.state.settings.paused) return;
    this.invalidate();
    const controller = this.request = new AbortController();
    const request: AnalyzeRequest = {
      draftId: draft.draftId, revision: draft.revision, platform: draft.platform,
      source: draft.source, text: draft.text, requestId: randomUUID(), mode, choiceId,
      context: "", level: this.state.stats.level, remoteAllowed: false,
    };
    this.update({ busy: true, mascot: "reading" });
    try {
      const result = await this.api.analyze(request, controller.signal);
      if (controller.signal.aborted) return;
      if (result.requestId !== request.requestId || result.draftId !== draft.draftId ||
          result.revision !== draft.revision || result.usage.engine !== "local") throw new Error();
      const passed = result.status === "pass";
      this.update({ analysis: result, busy: false, mascot: passed ? "thumbs-up" : "idea" });
      if (passed && draft.revision > 1) await this.record("independent", draft, result.skill);
      else await this.refresh();
    } catch {
      if (!controller.signal.aborted) this.update({ error: unavailable, busy: false, mascot: "idle" });
    }
  }

  async command(cmd: Command): Promise<Receipt> {
    const { draft, analysis, settings, undoId } = this.state;
    if (this.editing) return stale;
    if ((cmd.type === "apply" || cmd.type === "undo") && this.state.panel !== "overlay") return stale;
    if ("draftId" in cmd && (!draft || cmd.draftId !== draft.draftId || cmd.revision !== draft.revision)) return stale;
    if ("remote" in cmd && cmd.remote) return failure("PERMISSION_DENIED", "로컬 분석만 지원해요.");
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
      case "clearHistory":
        this.invalidate();
        try { await this.api.clear(); } catch { return unavailable; }
        await this.refresh();
        return ok;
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
      void this.review(cmd.type === "ask" ? "ask" : "review", null);
      return ok;
    }
    if (!draft) return stale;
    if (cmd.type === "review") {
      void this.review("review", cmd.choiceId);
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

import type {
  GhostBridge,
  Snapshot,
  Command,
  Analysis,
  Receipt,
  Draft,
  Failure,
} from "./contract";
import { same } from "./bridge";
export const sample = "이 PPT 좀 줄여줘.";
const zero = {
  analyzed: 0,
  applied: 0,
  copied: 0,
  kept: 0,
  undone: 0,
  independent: 0,
  retries: 0,
  completed: 0,
  measuredCoachTokens: 0,
  estimatedCoachTokens: 0,
  level: 1,
};
const tips = [
  [
    "MCP",
    "예를 들어 이슈 목록을 요약할 때 MCP로 승인한 저장소의 이슈만 읽도록 연결해 보세요.",
  ],
  [
    "모델",
    "간단한 요약은 빠른 모델로, 여러 조건을 비교할 때는 추론 모델로 시작하세요.",
  ],
  ["검색", "최근 소식은 웹 검색을 켜고 기준일과 출처 링크를 요청하세요."],
  ["Skills", "매주 쓰는 보고서 양식과 검토 순서를 Skills에 등록해 보세요."],
  [
    "반복",
    "반복 업무는 입력 예시와 출력 양식을 고정하고 마지막에 사람이 확인하세요.",
  ],
];
export class MockBridge implements GhostBridge {
  s: Snapshot = {
    seq: 1,
    panel: "overlay",
    connection: "demo",
    capture: "off",
    mascot: "wave",
    settings: {
      paused: false,
      autoLocal: true,
      showHints: true,
      startAtLogin: false,
    },
    draft: {
      draftId: "draft-1",
      revision: 1,
      text: sample,
      source: "accessibility",
      platform: "chatgpt",
      canApply: true,
    },
    analysis: null,
    error: null,
    undoId: null,
    busy: false,
    stats: zero,
  };
  listeners = new Set<(s: Snapshot) => void>();
  prior: Draft | null = null;
  private beforeAsk: {
    draft: Draft;
    analysis: Analysis | null;
    undoId: Snapshot["undoId"];
    prior: Draft | null;
  } | null = null;
  ticket = 0;
  deny = false;
  slow = false;
  improved = false;
  subscribe = (fn: (s: Snapshot) => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getState = async () => this.s;
  emit(p: Partial<Snapshot>) {
    this.s = { ...this.s, ...p, seq: this.s.seq + 1 };
    this.listeners.forEach((f) => f(this.s));
  }
  edit(text: string, canApply = true, manual = false, auto = true) {
    this.ticket++;
    this.prior = null;
    this.beforeAsk = null;
    const { draft, analysis, settings } = this.s;
    this.improved =
      !manual &&
      draft?.draftId === "chat" &&
      (this.improved || analysis?.status === "suggest");
    const next: Draft = {
      text,
      canApply,
      platform: "chatgpt",
      source: manual ? "manual" : "accessibility",
      draftId: manual ? "manual" : "chat",
      revision: (draft?.revision ?? 0) + 1,
    };
    this.emit({
      draft: next,
      busy: false,
      error: null,
      analysis: null,
      undoId: null,
      mascot: text ? "reading" : "idle",
    });
    if (
      auto &&
      text.trim() &&
      !settings.paused &&
      (settings.autoLocal || manual) &&
      [...text].length <= 16000
    )
      this.analyze(next, null, false, true);
  }
  analyze(d: Draft, choice: string | null, ask = false, auto = false) {
    const id = ++this.ticket;
    this.emit({ busy: true, error: null, analysis: null, mascot: "reading" });
    setTimeout(
      () => {
        if (id !== this.ticket || !same(d, this.s.draft)) return;
        if (this.s.connection === "offline") {
          this.emit({
            busy: false,
            error: {
              code: "UNAVAILABLE",
              message: "서버 연결을 확인해 주세요.",
              retryable: true,
            },
          });
          return;
        }
        const a: Analysis = {
          draftId: d.draftId,
          revision: d.revision,
          requestId: String(id),
          status: "pass",
          question: null,
          choices: [],
          tip: "목적과 형식이 분명해요!",
          skill: "none",
          suggestionId: null,
          rewrite: null,
          usage: {
            engine: "mock",
            model: "demo",
            inputTokens: null,
            outputTokens: null,
            basis: "none",
            latencyMs: 0,
          },
        };
        if (ask) {
          a.status = "tip";
          a.tip =
            tips.find(([k]) => d.text.includes(k))?.[1] ??
            "목표와 원하는 출력 예시를 한 가지씩 적어 보세요.";
        } else if (/ppt/i.test(d.text) && !choice) {
          a.status = "clarify";
          a.question = "PPT에서 뭘 줄일까?";
          a.choices = [
            { id: "slides", label: "슬라이드 수" },
            { id: "body", label: "장당 글자 수" },
            { id: "time", label: "발표 시간" },
          ];
          a.tip = "줄일 대상을 명확히 정해 보세요.";
        } else if (choice || [...d.text].length < 22) {
          a.status = "suggest";
          a.suggestionId = "s" + id;
          a.skill = "preserve";
          a.rewrite =
            choice === "body"
              ? "슬라이드 수와 순서를 유지하고 각 장의 본문만 핵심 문장 위주로 짧게 줄여줘. 수치와 출처는 그대로 남겨줘."
              : choice === "slides"
                ? "핵심 수치를 유지하고 중복 슬라이드를 합쳐 장수를 줄여줘."
                : choice === "time"
                  ? "슬라이드 순서를 유지하고 발표 대본을 5분 분량으로 줄여줘."
                  : d.text + " 핵심 내용을 유지하고 세 문장으로 정리해줘.";
          a.tip =
            "바꿀 부분과 지킬 부분을 함께 쓰면 중요한 정보가 빠지는 걸 막을 수 있어요.";
        }
        const stats = { ...this.s.stats };
        stats.analyzed++;
        if (this.improved && a.status === "pass") {
          stats.independent++;
          this.improved = false;
        }
        this.emit({
          analysis: a,
          busy: false,
          stats,
          mascot:
            auto && stats.level >= 4
              ? "fade"
              : a.status === "pass"
                ? "thumbs-up"
                : "idea",
        });
      },
      this.slow ? 3000 : auto ? 800 : 320,
    );
  }
  async command(c: Command): Promise<Receipt> {
    const { draft: d, analysis: a, settings } = this.s;
    const bad = (code: Failure["code"] = "STALE"): Failure => ({
      code,
      message: "초안이나 연결 상태를 확인하고 다시 시도하세요.",
      retryable: true,
    });
    if ("draftId" in c && !same(c, d)) return bad();
    const stats = { ...this.s.stats };
    switch (c.type) {
      case "panel":
        this.emit({ panel: c.panel });
        break;
      case "settings":
        this.ticket++;
        this.emit({
          settings: c.settings,
          busy: false,
          mascot: c.settings.paused ? "sleep" : "idle",
        });
        break;
      case "startCapture":
        this.emit({ capture: this.deny ? "denied" : "active" });
        break;
      case "stopCapture":
        this.emit({ capture: "off" });
        break;
      case "clearHistory":
        this.edit("", true, false, false);
        this.emit({ stats: zero, draft: null });
        break;
      case "manual":
        this.edit(c.text, false, true);
        break;
      case "ask": {
        const saved = d && d.source !== "manual"
          ? { draft: d, analysis: a, undoId: this.s.undoId, prior: this.prior }
          : this.beforeAsk;
        this.edit(c.text, false, true, false);
        this.beforeAsk = saved;
        this.analyze(this.s.draft!, null, true);
        break;
      }
      case "review":
        if (!d || settings.paused || this.s.busy) return bad();
        this.analyze(d, c.choiceId);
        break;
      case "copy":
      case "apply":
        if (
          !d ||
          !a?.rewrite ||
          !same(a, d) ||
          a.suggestionId !== c.suggestionId ||
          this.s.busy ||
          settings.paused
        )
          return bad();
        this.improved = false;
        if (c.type === "copy") {
          await navigator.clipboard.writeText(a.rewrite);
          this.emit({
            stats: { ...this.s.stats, copied: this.s.stats.copied + 1 },
          });
          break;
        }
        if (!d.canApply) return bad("COPY_ONLY");
        this.prior = d;
        stats.applied++;
        this.emit({
          draft: { ...d, text: a.rewrite, revision: d.revision + 1 },
          analysis: null,
          undoId: "u" + this.s.seq,
          stats,
          mascot: "idle",
        });
        break;
      case "undo":
        if (!d || !this.prior || this.s.undoId !== c.undoId) return bad();
        stats.undone++;
        this.emit({
          draft: { ...this.prior, revision: d.revision + 1 },
          undoId: null,
          analysis: null,
          stats,
        });
        this.prior = null;
        break;
      case "keep":
        this.ticket++;
        if (d?.source === "manual" && this.beforeAsk) {
          const { prior, ...restored } = this.beforeAsk;
          this.prior = prior;
          this.beforeAsk = null;
          this.emit({ ...restored, busy: false, mascot: "idle" });
          break;
        }
        stats.kept++;
        this.emit({ analysis: null, busy: false, stats, mascot: "idle" });
        break;
      case "retry":
        stats.retries++;
        this.emit({ stats });
        break;
      case "completed":
        stats.completed++;
        this.emit({ stats });
        break;
    }
    return { ok: true };
  }
}

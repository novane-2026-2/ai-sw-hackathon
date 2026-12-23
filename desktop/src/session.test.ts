import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { Session, type Api } from "./session";
import type { Analysis, AnalyzeRequest, GhostEvent, Stats } from "./contract";
import { validCommand } from "./service";

function harness() {
  let writes = 0;
  let pending!: () => void;
  const stats: Stats = { analyzed: 1, applied: 0, kept: 0, copied: 0, undone: 0,
    independent: 0, retries: 0, completed: 0, measuredCoachTokens: 0, estimatedCoachTokens: 0, level: 2 };
  const api: Api = {
    stats: async () => stats, clear: async () => {}, record: async () => {},
    analyze: request => new Promise<Analysis>(resolve => {
      assert.equal(request.remoteAllowed, false);
      pending = () => resolve({
        requestId: request.requestId, draftId: request.draftId, revision: request.revision,
        status: "suggest", suggestionId: "s", rewrite: "수정", tip: "팁", skill: "goal",
        choices: [], question: null, usage: { engine: "local", model: "test", inputTokens: null,
          outputTokens: null, basis: "none", latencyMs: 0 },
      });
    }),
  };
  const session = new Session(api, {
    copy() {}, async replace() { writes++; return true; },
  }, () => {});
  session.state.settings.autoLocal = false;
  session.edit("원문");
  const { draftId, revision } = session.state.draft!;
  const apply = { type: "apply", draftId, revision, suggestionId: "s" } as const;
  const review = { type: "review", draftId, revision, choiceId: null, remote: false } as const;
  return { session, apply, review, writes: () => writes, finish: () => pending() };
}

test("reject extra replacement text, stale response and changed target", async () => {
  const h = harness();
  assert.equal(validCommand(h.apply), true);
  assert.equal(validCommand({ ...h.apply, text: "override" }), false);
  await h.session.command(h.review);
  h.session.edit("바뀜");
  h.finish();
  await setImmediate();
  assert.equal(h.session.state.analysis, null);
  await h.session.command(h.apply);
  assert.equal(h.writes(), 0);
});

test("one approval, native edit cancels undo, level rise triggers fade", async () => {
  const h = harness();
  await h.session.command(h.review);
  h.finish();
  await setImmediate();
  assert.equal(h.session.state.mascot, "fade");
  await Promise.all([h.session.command(h.apply), h.session.command(h.apply)]);
  const undoId = h.session.state.undoId!;
  assert.ok(undoId);
  h.session.edit("원문");
  await h.session.command({ type: "undo", undoId });
  assert.equal(h.writes(), 1);
});

test("manual and OCR copy-only, capture denied, remote disabled", async () => {
  const h = harness();
  const s = h.session;
  await s.command({ type: "manual", text: "시험" });
  h.finish();
  await setImmediate();
  for (const source of ["manual", "ocr"] as const) {
    const draft = { ...s.state.draft!, source };
    s.update({ draft });
    const result = await s.command({ ...h.apply, draftId: draft.draftId });
    assert.ok("code" in result && result.code === "COPY_ONLY");
  }
  assert.equal(h.writes(), 0);
  await s.command({ type: "startCapture" });
  assert.equal(s.state.capture, "denied");
  await s.command({ type: "stopCapture" });
  assert.equal(s.state.capture, "off");
  const denied = await s.command({ type: "ask", text: "질문", remote: true });
  assert.ok("code" in denied && denied.code === "PERMISSION_DENIED");
});

test("window deactivation invalidates an approved target and pending requests", async () => {
  const h = harness();
  await h.session.command(h.review);
  h.finish();
  await setImmediate();
  assert.ok(h.session.state.analysis);
  h.session.invalidate();
  await h.session.command(h.apply);
  assert.equal(h.writes(), 0);
  await h.session.command(h.review);
  h.session.invalidate();
  h.finish();
  await setImmediate();
  assert.equal(h.session.state.analysis, null);
});

function progressHarness() {
  const requests: AnalyzeRequest[] = [];
  const events: GhostEvent[] = [];
  const api: Api = {
    analyze: async req => {
      requests.push(req);
      const ask = req.mode === "ask";
      const clarify = req.text === "목표" && !req.choiceId;
      const suggest = !ask && (req.text.trim() === "고치기" || req.choiceId === "body");
      return {
        draftId: req.draftId, revision: req.revision, requestId: req.requestId,
        status: ask ? "tip" : clarify ? "clarify" : suggest ? "suggest" : "pass",
        question: clarify ? "무엇을 줄일까?" : null,
        choices: clarify ? [{ id: "body", label: "본문" }, { id: "time", label: "시간" }] : [],
        suggestionId: suggest ? "id" : null, rewrite: suggest ? "제안 내용" : null,
        tip: "코칭", skill: clarify ? "goal" : suggest ? "preserve" : ask ? "mcp" : "none",
        usage: { engine: "local", model: "test", inputTokens: null, outputTokens: null,
          basis: "none", latencyMs: 0 },
      };
    },
    stats: async () => ({ ...stats }),
    record: async event => { events.push(event); },
    clear: async () => { events.length = 0; },
  };
  const session = new Session(api, { copy() {}, replace: async () => true }, () => {});
  const stats = { ...session.state.stats };
  session.state.settings.autoLocal = false;
  function ref() {
    const { draftId, revision } = session.state.draft!;
    return { draftId, revision };
  }
  async function inspect(text?: string, choiceId: string | null = null) {
    if (text !== undefined) session.edit(text);
    const receipt = await session.command({ type: "review", ...ref(), choiceId, remote: false });
    await setImmediate();
    return receipt;
  }
  return { api, session, requests, events, stats, ref, inspect };
}

test("graduation cancels queued automatic work but preserves explicit review, choices and ask", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { session, stats, inspect, requests } = progressHarness();
  session.state.settings.autoLocal = true;
  session.edit("초안");
  stats.level = 5;
  await session.refresh();
  assert.equal(session.state.mascot, "fade");
  t.mock.timers.tick(1000);
  session.edit("목표");
  t.mock.timers.tick(1000);
  assert.equal(requests.length, 0);
  assert.ok("code" in await inspect(undefined, "body"));
  await inspect();
  assert.equal(session.state.analysis?.status, "clarify");
  await inspect(undefined, "body");
  assert.equal(session.state.analysis?.rewrite, "제안 내용");
  await session.command({ type: "ask", text: "MCP 질문", remote: false });
  await setImmediate();
  assert.deepEqual(requests.map(r => r.mode), ["review", "review", "ask"]);
  assert.ok(requests.every(r => r.level === 5 && !r.remoteAllowed));
  stats.level = 4;
  await session.refresh();
  session.edit("다시");
  t.mock.timers.tick(700);
  await setImmediate();
  assert.equal(requests.at(-1)?.mode, "auto");
});

test("graduation aborts an in-flight auto response and ignores its delayed result", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness();
  h.session.state.settings.autoLocal = true;
  h.session.edit("문장");
  t.mock.timers.tick(700);
  assert.equal(h.session.state.busy, true);
  h.session.update({ stats: { ...h.session.state.stats, level: 5 } });
  assert.equal(h.session.state.busy, false);
  h.finish();
  await setImmediate();
  assert.equal(h.session.state.analysis, null);
});

test("disabled automatic checks and pauses cannot wake the pet", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { session, inspect, requests } = progressHarness();
  session.edit("수동 검토");
  t.mock.timers.tick(1000);
  assert.equal(requests.length, 0);
  await inspect();
  const settings = { ...session.state.settings, autoLocal: true, paused: true };
  await session.command({ type: "settings", settings });
  session.edit("중지");
  t.mock.timers.tick(1000);
  const paused = await inspect();
  assert.ok("code" in paused && paused.code === "CANCELLED");
  assert.equal(requests.length, 1);
});

test("only a genuinely revised, coached editor task earns credit once, with its original skill", async () => {
  const { session, inspect, events, ref } = progressHarness();
  await inspect("첫 문장");
  await inspect("이미 잘 쓴 문장");
  assert.equal(events.length, 0);
  await inspect("목표");
  await inspect(undefined, "body");
  session.edit("", true);
  assert.equal(session.state.draft, null);
  await inspect("목표 ");
  await inspect("제안   내용 ");
  assert.equal(events.length, 0);
  await inspect("분량과 유지할 내용을 직접 적었어");
  const first = ref();
  await inspect();
  await inspect("문장을 다시 바꿈");
  await inspect("고치기");
  await inspect("직접 수정");
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { ...first, kind: "independent", skill: "goal", eventId: events[0].eventId });
  session.edit("");
  await inspect("고치기");
  await inspect("스스로 개선");
  assert.equal(events.length, 2);
  assert.notEqual(events[1].draftId, first.draftId);
  assert.equal(events[1].skill, "preserve");
});

test("apply, undo, and copy never convert an assisted task into an independent one", async () => {
  for (const action of ["apply", "copy"] as const) {
    const { session, inspect, events, ref } = progressHarness();
    await inspect("고치기");
    await session.command({ type: action, ...ref(), suggestionId: "id" });
    if (action === "apply") await session.command({ type: "undo", undoId: session.state.undoId! });
    await inspect("고치기");
    await inspect("통과");
    assert.equal(events.some(event => event.kind === "independent"), false);
  }
});

test("clear waits for in-flight writes and discards old progress and old stats", async () => {
  const { session, api, inspect, stats, events, ref } = progressHarness();
  await inspect("고치기");
  let oldStats!: (s: Stats) => void;
  api.stats = () => new Promise(resolve => { oldStats = resolve; });
  const staleRefresh = session.refresh();
  api.stats = async () => stats;
  let finishWrite!: () => void;
  api.record = event => new Promise(resolve => {
    finishWrite = () => { events.push(event); resolve(); };
  });
  await session.command({ type: "keep", ...ref() });
  const cleared = session.command({ type: "clearHistory" });
  assert.ok("code" in await session.command({ type: "keep", ...ref() }));
  finishWrite();
  assert.deepEqual(await cleared, { ok: true });
  oldStats({ ...stats, level: 5 });
  await staleRefresh;
  api.record = async event => { events.push(event); };
  await inspect("통과");
  assert.equal(events.length, 0);
  assert.equal(session.state.stats.level, 1);
});

import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { Session, type Api } from "./session";
import type { Analysis, Stats } from "./contract";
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

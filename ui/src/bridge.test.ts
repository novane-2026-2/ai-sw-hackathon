import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { watch } from "./bridge";
import { MockBridge, sample } from "./mock";
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
it("drops duplicate events and late initial state, unsubscribes", async () => {
  const m = new MockBridge(),
    seen: number[] = [];
  const off = watch(m, (s) => seen.push(s.seq), vi.fn());
  m.emit({});
  m.listeners.forEach((f) => f(m.s));
  await Promise.resolve();
  off();
  m.emit({});
  expect(seen).toEqual([2]);
  expect(m.listeners.size).toBe(0);
});
it.each([true, false])(
  "PPT approval and copy-only guard canApply=%s",
  async (canApply) => {
    const m = new MockBridge();
    m.edit(sample, canApply);
    vi.runAllTimers();
    expect(m.s.analysis?.choices.map((c) => c.id)).toEqual([
      "slides",
      "body",
      "time",
    ]);
    const { draftId, revision } = m.s.draft!;
    await m.command({
      draftId,
      revision,
      type: "review",
      choiceId: "body",
      remote: false,
    });
    vi.runAllTimers();
    expect(m.s.draft?.text).toBe(sample);
    const a = m.s.analysis!;
    expect(a.skill).toBe("preserve");
    const cmd = {
      draftId,
      revision,
      type: "apply" as const,
      suggestionId: a.suggestionId!,
    };
    await m.command(cmd);
    expect(m.s.draft?.text).toBe(canApply ? a.rewrite : sample);
    expect(m.s.mascot).not.toBe("sparkle");
    expect(await m.command(cmd)).toMatchObject({
      code: canApply ? "STALE" : "COPY_ONLY",
    });
    if (canApply) {
      await m.command({ type: "undo", undoId: m.s.undoId! });
      expect(m.s.draft?.text).toBe(sample);
    }
  },
);
it("discards stale reply after new input", () => {
  const m = new MockBridge();
  m.slow = true;
  m.edit(sample);
  m.slow = false;
  m.edit("대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.");
  vi.runAllTimers();
  expect(m.s.analysis?.status).toBe("pass");
  expect(m.s.stats.analyzed).toBe(1);
});
it("provides MCP example separately", async () => {
  const m = new MockBridge();
  await m.command({
    type: "ask",
    text: "MCP는 언제 쓰면 좋아?",
    remote: false,
  });
  vi.runAllTimers();
  expect(m.s.analysis).toMatchObject({
    status: "tip",
    rewrite: null,
    tip: expect.stringContaining("이슈"),
  });
});
it("returns from model guidance to the unmodified draft and suggestion", async () => {
  const m = new MockBridge();
  m.edit(sample);
  vi.runAllTimers();
  const { draft, analysis } = m.s;
  await m.command({ type: "ask", text: "어떤 모델이 좋아?", remote: false });
  vi.runAllTimers();
  const { draftId, revision } = m.s.draft!;
  await m.command({ type: "keep", draftId, revision });
  expect(m.s.draft).toEqual(draft);
  expect(m.s.analysis).toEqual(analysis);
  expect(m.s.stats.kept).toBe(0);
});
it("stops capture and clears history", async () => {
  const m = new MockBridge();
  await m.command({ type: "startCapture" });
  expect(m.s.capture).toBe("active");
  await m.command({ type: "stopCapture" });
  expect(m.s.capture).toBe("off");
  m.edit(sample);
  await m.command({ type: "clearHistory" });
  vi.runAllTimers();
  expect(m.s.draft).toBeNull();
  expect(m.s.analysis).toBeNull();
});

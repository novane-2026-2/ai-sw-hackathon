import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { Session, type Api } from "./session";
import { isolateProvider, type Approval } from "./remote";
import type { AnalyzeRequest, Command } from "./contract";

function setup(enabled = true, forceRemote = false) {
  const requests: AnalyzeRequest[] = [];
  const api: Api = {
    remoteTarget: enabled ? "configured" : undefined,
    stats: async () => ({ ...session.state.stats }),
    clear: async () => {}, record: async () => {},
    analyze: async req => {
      requests.push(req);
      return {
        draftId: req.draftId, revision: req.revision, requestId: req.requestId,
        status: "pass", question: null, choices: [], suggestionId: null, rewrite: null, skill: "none", tip: "",
        usage: { engine: req.remoteAllowed || forceRemote ? "remote" : "local",
          model: "demo", inputTokens: null, outputTokens: null, basis: "none", latencyMs: 0 },
      };
    },
  };
  const session = new Session(api, { copy() {}, replace: async () => true }, () => {});
  session.update({ connection: "online" });
  session.state.settings.autoLocal = false;
  session.edit("본문");
  const { draftId, revision, text } = session.state.draft!;
  const review = { type: "review", draftId, revision, choiceId: null, remote: true } as const;
  const grant = (changes: Partial<Approval> = {}): Approval => ({
    seq: session.state.seq, text, target: "configured", mode: "review", level: 1, ...changes,
  });
  return { session, requests, review, grant };
}

test("provider settings are removed before a renderer can inherit them", () => {
  for (const pet of [true, false]) for (const flag of ["0", "true", "1"]) {
    const env = { GHOST_ENABLE_REMOTE: flag, GHOST_ONEWAY: "1", GHOST_LLM_MODEL: "demo", GHOST_LLM_OTHER: "other", HOME: "home" };
    const isolated = isolateProvider(env, pet);
    assert.deepEqual(env, { HOME: "home" });
    assert.deepEqual(isolated, pet && flag === "1" ? { GHOST_ENABLE_REMOTE: "1", GHOST_LLM_MODEL: "demo" } : {});
  }
});

test("remote requires both server capability and exact one-click approval", async () => {
  const disabled = setup(false);
  assert.ok("code" in await disabled.session.command(disabled.review, disabled.grant()));
  assert.equal(disabled.requests.length, 0);
  const { session, review, requests, grant } = setup();
  for (const invalid of [undefined, grant({ mode: "ask" }), grant({ seq: 0 }), grant({ level: 2 }),
    grant({ target: "openai" }), grant({ text: "다른 글" })]) {
    assert.ok("code" in await session.command(review, invalid));
  }
  assert.ok("code" in await session.command({ ...review, choiceId: "body" }, grant()));
  const approved = grant();
  assert.deepEqual(await session.command(review, approved), { ok: true });
  await setImmediate();
  assert.equal(session.state.analysis?.usage.engine, "remote");
  assert.ok("code" in await session.command(review, approved));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].context, "");
  assert.equal(requests[0].remoteAllowed, true);
  assert.equal(requests[0].text, approved.text);
  const stale = grant();
  session.invalidate();
  assert.ok("code" in await session.command(review, stale));
  await session.command({ ...review, remote: false });
  await setImmediate();
  assert.equal(requests[1].remoteAllowed, false);
});

test("ask requires its own consent and does not authorize automatic follow-ups", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { session, requests, grant } = setup();
  const ask: Command = { type: "ask", text: "MCP 질문", remote: true };
  assert.ok("code" in await session.command(ask, grant()));
  assert.deepEqual(await session.command(ask, grant({ mode: "ask", text: ask.text })), { ok: true });
  await setImmediate();
  session.state.settings.autoLocal = true;
  session.edit("새 본문");
  t.mock.timers.tick(700);
  await setImmediate();
  assert.deepEqual(requests.map(r => [r.mode, r.remoteAllowed, r.text]), [
    ["ask", true, ask.text], ["auto", false, "새 본문"],
  ]);
});

test("local-only command rejects a remote result", async () => {
  const { session, review } = setup(true, true);
  await session.command({ ...review, remote: false });
  await setImmediate();
  assert.equal(session.state.analysis, null);
  assert.equal(session.state.error?.code, "UNAVAILABLE");
});

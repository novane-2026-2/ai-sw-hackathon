// 이사 권유 판단(ui/src/pet/handoff.mjs). 측정값이 있으면 숫자로, 없으면 횟수로 짐작한다.
const test = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const load = () => import(pathToFileURL(join(__dirname, "../../ui/src/pet/handoff.mjs")).href);

const raw = (over = {}) => JSON.stringify({ draftId: "d", state: "latest", used: 100_000, max: 1_000_000, messages: 1000, conversation: 1, ...over });
const drafts = (h, n, from = h.emptyMoves, place = "Claude 앱") => {
  let s = from;
  for (let i = 1; i <= n; i++) s = h.trackMoves(s, { draftId: i === n ? "d" : "x" + i, revision: 1, source: "accessibility" }, place);
  return s;
};

test("기준 경계: 대화 100k, 전체 50%, 강하게 75%", async () => {
  const h = await load();
  const one = drafts(h, 1), many = drafts(h, 9);
  const at = (over, s = one) => h.nudgeFor(s, h.parseUsage(raw(over)));
  assert.equal(at({ messages: 99_999, used: 499_999 }), null);
  assert.equal(at({ messages: 99_999, used: 499_999 }, many), null, "기준보다 낮으면 횟수로도 권하지 않는다");
  assert.deepEqual([at({ messages: 100_000 }).by, at({ messages: 100_000 }).strong], ["usage", false]);
  assert.equal(at({ used: 500_000 }).strong, false);
  assert.equal(at({ used: 749_999 }).strong, false);
  assert.equal(at({ used: 750_000 }).strong, true);
  const text = h.nudgeText(at({ used: 323_400, messages: 150_800 }));
  assert.match(text.body, /150k 토큰 · 전체의 32%/);
  assert.doesNotMatch(text.title + text.body, /짐작/);
  assert.notEqual(h.nudgeText(at({ used: 800_000 })).title, text.title);
});

test("없음·모름·못 찾음·오래된 값이면 5회 기준을 쓰고 횟수로 짐작했다고 밝힌다", async () => {
  const h = await load();
  for (const state of [null, "unknown", "notfound", "earlier"]) {
    const usage = state && h.parseUsage(raw({ state, messages: 900_000, used: 900_000 }));
    assert.equal(h.nudgeFor(drafts(h, 4), usage), null);
    const n = h.nudgeFor(drafts(h, 5), usage);
    assert.equal(n.by, "count");
    assert.match(h.nudgeText(n).title, /횟수로 짐작/);
    assert.equal(/\/context/.test(h.nudgeText(n).body), state === "notfound" || state === "earlier");
  }
});

test("읽는 중이면 기다리고, 다른 초안의 늦은 값은 쓰지 않는다", async () => {
  const h = await load();
  assert.equal(h.nudgeFor(drafts(h, 5), h.parseUsage(raw({ state: "pending" }))), null);
  assert.equal(h.nudgeFor(drafts(h, 1), h.parseUsage(raw({ draftId: "old", used: 900_000 }))), null);
});

test("한 대화에 한 번만: 다른 앱에 다녀오면 다시 권하지 않고, 새 대화에서는 다시 센다", async () => {
  const h = await load();
  const c1 = h.parseUsage(raw({ messages: 200_000 }));
  let s = h.markNudged(h.trackConversation(drafts(h, 1), c1));
  assert.equal(h.nudgeFor(s, c1), null);
  s = drafts(h, 1, s, "ChatGPT 앱");
  s = h.trackConversation(drafts(h, 1, s), c1);
  assert.equal(h.nudgeFor(s, c1), null);
  const c2 = h.parseUsage(raw({ messages: 200_000, conversation: 2 }));
  s = h.trackConversation(s, c2);
  assert.equal(s.count, 1);
  assert.equal(h.nudgeFor(s, c2).by, "usage");
  s = h.trackConversation(h.markNudged(s), c1);
  assert.equal(h.nudgeFor(s, c1), null, "첫 대화로 돌아와도 다시 권하지 않는다");
  // 대화 번호를 알기 전에 횟수로 권한 것도 그 대화의 한 번으로 친다.
  const early = h.trackConversation(h.markNudged(drafts(h, 5)), c1);
  assert.deepEqual([early.nudged, early.seen], [true, [1]]);
});

test("횟수로 권한 뒤 기준보다 낮은 값이 나오면 권유를 거둔다", async () => {
  const h = await load();
  const s = drafts(h, 5), n = h.nudgeFor(s, null);
  assert.equal(h.outdated(n, s, h.parseUsage(raw())), true);
  assert.equal(h.outdated(n, s, h.parseUsage(raw({ messages: 200_000 }))), false);
  assert.equal(!!h.outdated(null, s, h.parseUsage(raw())), false);
});

test("형식이 다른 값은 측정값으로 쓰지 않는다", async () => {
  const h = await load();
  for (const bad of [undefined, "", "null", "{", "[]", JSON.stringify({ state: "latest" })]) assert.equal(h.parseUsage(bad), null);
  for (const over of [{ used: "1" }, { max: 0 }, { messages: null }, { used: -1 }, { state: "?" }]) assert.equal(h.parseUsage(raw(over)).state, "unknown");
});

import test from "node:test";
import assert from "node:assert/strict";
import { advisorName, advisorPreview, sameAdvisorPreview, canCopyAfterRefusal, opacity, position, levelOf,
  practicePlan, remotePreview, samePreview, visibleAdvice } from "../src/pet/policy.mjs";

test("pet approval is exact, including time, location, provider and copy-only drafts", () => {
  const draft = {draftId:"d", revision:1, source:"accessibility", text:"  합성\n초안 ", canApply:false};
  const state = {seq:2, connection:"online", settings:{paused:false}, stats:{level:2}, busy:false, draft};
  for (const target of ["openai", "google", "ollama"]) {
    const check = (update = {}, where = "Claude 앱") => advisorPreview({...state, ...update}, target, where);
    const first = check();
    assert.ok(advisorName(target));
    assert.deepEqual(first, {draftId:"d", revision:1, text:draft.text, target, seq:2, level:2, place:"Claude 앱"});
    assert.ok(sameAdvisorPreview(first, check()));
    assert.ok(!sameAdvisorPreview(first, check({}, "ChatGPT 웹")));
    assert.ok(!sameAdvisorPreview(first, {...first, target:"other"}));
    for (const delta of [{seq:3}, {stats:{level:4}}, {connection:"offline"}, {busy:true},
      {settings:{paused:true}}, {draft:null}, ...[{revision:2},{draftId:"e"},{text:draft.text.trim()},
        {source:"manual"},{source:"ocr"},{text:" "},{text:"a".repeat(16001)}].map(fields => ({draft:{...draft, ...fields}}))]) {
      assert.equal(sameAdvisorPreview(first, check(delta)), false);
    }
  }
  for (const bad of [undefined, null, "oneway", "configured", "https://example.invalid", "__proto__"]) {
    assert.equal(advisorPreview(state, bad, "Claude 앱"), null);
  }
});

test("copy recovery requires the live suggestion and a read-only draft", () => {
  const ref = {draftId:"d", revision:1};
  const draft = {...ref, canApply:false, source:"accessibility"};
  const analysis = {...ref, status:"suggest", suggestionId:"s", rewrite:"수정한 합성 예시"};
  const state = {draft, analysis, error:{code:"COPY_ONLY"}, busy:false, settings:{paused:false}};
  assert.equal(canCopyAfterRefusal(state), true);
  for (const delta of [{draft:null}, {analysis:null}, {busy:true}, {settings:{paused:true}},
    {error:{code:"TARGET_CHANGED"}}, {draft:{...draft, canApply:true}}, {draft:{...draft, revision:2}},
    {analysis:{...analysis, draftId:"stale"}}, {analysis:{...analysis, status:"tip"}}]) {
    assert.equal(canCopyAfterRefusal({...state, ...delta}), false);
  }
});

test("growth prioritizes repeated misses and caps the plan at three topics", () => {
  const rows = practicePlan({
    goal:[4,0,1,0], format:[0,3,0,1], preserve:[6,0,0,0], audience:[1,2,0,0], mcp:[8,0,2,0],
  });
  assert.deepEqual(rows.map(r => [r.label, r.level, r.misses]),
    [["결과 형식", 1, 3], ["독자", 1, 2], ["목표", 3, 0]]);
  assert.ok(rows[0].goal.includes("형식"));
  assert.deepEqual(practicePlan(null), []);
});

test("personal coaching limits only automatic feedback for that skill", () => {
  const profile = { goal:[8,0,0,0], format:[0,0,1,3], preserve:[0,2,0,4] };
  const show = (skill, status = "suggest", explicit = false, level = 1) =>
    visibleAdvice({skill, status}, level, explicit, true, profile);
  assert.equal(show("goal"), false);
  assert.equal(show("goal", "tip"), true);
  assert.equal(show("goal", "suggest", true), true);
  assert.equal(show("audience"), true);
  assert.equal(show("format"), false);
  assert.equal(show("format", "clarify"), true);
  assert.equal(show("preserve", "suggest", false, 4), true);
  assert.equal(show("preserve", "suggest", false, 5), false);
  assert.equal(show("preserve", "suggest", true, 5), true);
  assert.equal(visibleAdvice({skill:"preserve",status:"suggest"},1,false,false,profile), false);
});

test("external preview binds the exact draft, mode, provider and level", () => {
  const draft = { text: "첫 줄\n둘째 줄 ", source: "accessibility", canApply: true, draftId: "d", revision: 4 };
  const snapshot = { draft, connection: "online", settings: { paused: false }, stats: {level: 5} };
  const preview = remotePreview(snapshot, false, draft.text, "openai");
  assert.equal(preview.text, draft.text);
  assert.deepEqual(preview.command, { type: "review", draftId: "d", revision: 4, remote: true, choiceId: null });
  const ask = remotePreview(snapshot, true, "도움", "configured");
  assert.deepEqual(ask.command, { type: "ask", text: "도움", remote: true });
  assert.ok(!samePreview(preview, ask));
  for (const target of [null, "unknown"]) assert.equal(remotePreview(snapshot, true, "도움", target), null);
  for (const update of [
    {connection:"demo"}, {settings:{paused:true}}, {stats:{level:3}},
    {draft:{...draft, revision:5}}, {draft:{...draft, source:"ocr"}},
  ]) assert.ok(!samePreview(preview, remotePreview({...snapshot,...update}, false, draft.text, "openai")));
  assert.equal(remotePreview(snapshot, false, draft.text.trim(), "openai"), null);
  assert.ok(!samePreview(preview, remotePreview(snapshot, false, draft.text, "configured")));
});

test("speech stays above the head, with the tail centred on the sprite", () => {
  for (const [width, height] of [[396,640],[360,480],[1280,800]]) {
    for (const x of [-100,64,200,320,2000]) for (const y of [-50,95,340,1500]) {
      for (const headroom of [4,12,30]) {
        const w = Math.min(348,width - 24), h = height - 180;
        const p = position(width,height,{x,y},w,h,headroom);
        assert.ok(p.top >= 0 && p.left >= 0 && p.left + w <= width);
        assert.equal(p.left + p.tail, p.petLeft + 64);
        assert.ok(p.top + h + 10 <= p.petTop + headroom);
        assert.ok(p.petTop + 128 <= height);
        assert.ok(p.petLeft >= 0 && p.petLeft + 128 <= width);
      }
    }
  }
});

test("fade out gradually, always restore full opacity on interaction", () => {
  assert.equal(levelOf(null), 1);
  assert.equal(levelOf({level:6}), 1);
  for (let level=2; level<=5; level++) {
    assert.ok(opacity(level, false) < opacity(level-1, false));
    assert.equal(opacity(level, true), 1);
  }
  assert.ok(opacity(5, false) > 0);
});

test("hint policy is quieter with experience and keeps manual review available", () => {
  const auto = (level, status) => visibleAdvice({status}, level, false, true);
  assert.equal(auto(1, "pass"), true);
  assert.equal(auto(3, "pass"), false);
  assert.equal(auto(3, "suggest"), true);
  assert.equal(auto(4, "suggest"), false);
  assert.equal(auto(4, "clarify"), true);
  assert.equal(auto(5, "clarify"), false);
  assert.equal(visibleAdvice({status:"suggest"},5,true,false), true);
  assert.equal(visibleAdvice({status:"tip",skill:"context"},4,false,false), true);
  assert.equal(visibleAdvice(null,1,true,true), false);
});

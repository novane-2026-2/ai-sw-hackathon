import test from "node:test";
import assert from "node:assert/strict";
import { advisorName, advisorPreview, sameAdvisorPreview, canCopyAfterRefusal, opacity, position, levelOf,
  practicePlan, remotePreview, samePreview, visibleAdvice } from "../src/pet/policy.mjs";
import { NUDGE_AFTER, canNudge, emptyMoves, shouldNudge, trackMoves } from "../src/pet/handoff.mjs";
import { BUBBLE, clampBubble, defaultBubble, layoutBubble, TEXT_SCALE, clampTextScale, passedBySelf,
  diffSpans, hasChange, resultName, resultTally, graduationView } from "../src/pet/view.mjs";

test("move nudge counts new drafts per target and suggests only once", () => {
  const draft = (id, rev = 1, source = "accessibility") => ({ draftId: id, revision: rev, source, platform: "chatgpt" });
  let s = emptyMoves;
  assert.equal(trackMoves(s, draft("m", 1, "manual"), "Claude 앱"), s); // 직접 질문은 세지 않는다
  assert.equal(trackMoves(s, null, "Claude 앱"), s);                    // 초안이 없으면 그대로
  s = trackMoves(s, draft("a"), "Claude 앱");
  assert.equal(s.count, 1);
  assert.equal(trackMoves(s, draft("a", 2), "Claude 앱").count, 1);     // 같은 초안의 개정은 새 글이 아니다
  for (let i = 2; i <= NUDGE_AFTER; i++) s = trackMoves(s, draft("d" + i), "Claude 앱");
  assert.equal(s.count, NUDGE_AFTER);
  assert.ok(shouldNudge(s));
  s = { ...s, nudged: true };
  assert.equal(shouldNudge(s), false);                                 // 한 번 권하면 다시 권하지 않는다
  assert.deepEqual(trackMoves(s, draft("x"), "ChatGPT 웹"),             // 대상이 바뀌면 새 대화로 보고 다시 센다
    { count: 1, target: "ChatGPT 웹", key: "x", nudged: false });
});

test("the ghost never nudges first when graduated, paused or auto-bubbles off", () => {
  const base = { settings: { paused: false, showHints: true }, stats: { level: 2 } };
  assert.ok(canNudge(base));
  assert.equal(canNudge({ ...base, settings: { paused: true, showHints: true } }), false);
  assert.equal(canNudge({ ...base, settings: { paused: false, showHints: false } }), false);
  assert.equal(canNudge({ ...base, stats: { level: 5 } }), false);
  assert.equal(canNudge(null), false);
  assert.equal(canNudge({ settings: null, stats: { level: 1 } }), false);
});

test("user bubble size is clamped to the monitor (small laptop, 125% / 150% zoom)", () => {
  assert.deepEqual(defaultBubble(), { width: 400, height: 456 });            // 처음 폭 400
  // 넉넉한 화면: 기본값 그대로.
  assert.deepEqual(clampBubble(defaultBubble(), { width: 1920, height: 1040 }), { width: 400, height: 456 });
  // 작은 노트북(1366×768, 작업표시줄 제외 ≈728), 100% 배율.
  assert.deepEqual(clampBubble(defaultBubble(), { width: 1366, height: 728 }), { width: 400, height: 456 });
  // 아주 큰 값을 정해도 화면을 넘지 않는다.
  assert.deepEqual(clampBubble({ width: 9000, height: 9000 }, { width: 1366, height: 728 }),
    { width: 1346, height: 580 });
  // 같은 노트북, 125%(≈1093×582) / 150%(≈911×485) 배율 — 폭 400 유지, 높이는 화면에 맞춰 준다.
  assert.deepEqual(clampBubble(defaultBubble(), { width: 1093, height: 582 }), { width: 400, height: 434 });
  assert.deepEqual(clampBubble(defaultBubble(), { width: 911, height: 485 }), { width: 400, height: 337 });
  // 최소(320)보다 화면이 작으면 화면을 우선한다(화면을 넘지 않게).
  assert.deepEqual(clampBubble(defaultBubble(), { width: 300, height: 300 }), { width: 280, height: 152 });
});

test("bubble opens into the roomy side, tail points at the ghost, sprite stays put", () => {
  const D = defaultBubble();
  const win = { width: 1366, height: 728 };
  const near = (r) => r.tail >= 0 && r.tail <= r.width;   // 꼬리는 말풍선 안의 가로 위치(0..width)
  // 네 모서리 + 위아래 중간에서 유령 위치(petLeft/petTop)는 anchor-64 로 고정, 말풍선은 화면 안.
  for (const [ax, ay] of [[64, 64], [1302, 64], [64, 664], [1302, 664], [683, 80], [683, 648], [683, 364]]) {
    const r = layoutBubble(win, { x: ax, y: ay }, D);
    assert.ok(r.left >= BUBBLE.edge && r.left + r.width <= win.width - BUBBLE.edge); // 좌우 화면 안
    assert.ok(r.height >= 1 && r.nearY >= 0 && r.nearY <= win.height);
    assert.ok(near(r));
    assert.ok(["up", "down"].includes(r.dir));
  }
  // 위가 좁으면 아래로, 아래가 좁으면 위로.
  assert.equal(layoutBubble(win, { x: 683, y: 80 }, D).dir, "down");
  assert.equal(layoutBubble(win, { x: 683, y: 648 }, D).dir, "up");
  // 가운데는 위를 먼저 쓰되, 전체 높이가 안 되면 그 공간에 맞춰 줄인다.
  const mid = layoutBubble(win, { x: 683, y: 364 }, D);
  assert.equal(mid.dir, "up");
  assert.ok(mid.height < D.height);

  // 유령 위치는 말풍선과 무관하게 anchor 를 따른다(열림/방향이 바뀌어도 안 움직인다).
  assert.deepEqual([mid.petLeft, mid.petTop], [683 - 64, 364 - 64]);

  // 좁은 화면: 폭이 화면에 맞춰 줄고, 좌우로 넘치지 않는다.
  const narrow = layoutBubble({ width: 360, height: 300 }, { x: 180, y: 150 }, D);
  assert.ok(narrow.width <= 360 - 2 * BUBBLE.edge);
  assert.ok(narrow.left >= BUBBLE.edge && narrow.left + narrow.width <= 360 - BUBBLE.edge);
  assert.ok(narrow.height < D.height);

  // 왼쪽/오른쪽 끝: 꼬리가 유령 쪽(좌/우)으로 치우쳐 붙는다.
  const leftEdge = layoutBubble(win, { x: 64, y: 364 }, D);
  const rightEdge = layoutBubble(win, { x: 1302, y: 364 }, D);
  assert.ok(leftEdge.tail < leftEdge.width / 2);
  assert.ok(rightEdge.tail > rightEdge.width / 2);
});

test("suggestion highlights only the changed parts; plain text is left for apply/copy", () => {
  // 짧은 글: 바뀐 토큰만 changed=true.
  const before = "이 PPT 좀 줄여줘.";
  const after = "이 발표 자료의 분량을 5분에 맞게 줄여줘.";
  const spans = diffSpans(before, after);
  assert.equal(spans.map(s => s.text).join(""), after);          // 조각을 이으면 제안문 그대로
  assert.ok(hasChange(spans));
  assert.ok(spans.some(s => s.changed && s.text.includes("발표")));
  assert.ok(spans.some(s => !s.changed && s.text.includes("줄여줘")));

  // 바뀐 게 없으면 강조하지 않는다.
  assert.equal(hasChange(diffSpans("같은 글", "같은 글")), false);

  // 1,000자 글: 앞부분만 더해도 강조는 더한 부분에만, 나머지는 공통.
  const base = "가".repeat(1000);
  const grown = "먼저, " + base;
  const big = diffSpans(base, grown);
  assert.equal(big.map(s => s.text).join(""), grown);
  assert.equal(big[0].changed, true);
  assert.equal(big[0].text, "먼저, ");
  assert.ok(big.slice(1).every(s => !s.changed));                 // 1,000자 공통 부분은 강조 없음
});

test("result labels name the outcome without inventing the pass-clean count", () => {
  assert.equal(resultName("self"), "직접 고쳤어");
  assert.equal(resultName("used"), "제안을 썼어");
  assert.equal(resultName("enough"), "이대로 충분해");
  const rows = resultTally({ independent: 4, applied: 2, copied: 1 });
  assert.deepEqual(rows.map(r => [r.label, r.count]),
    [["직접 고쳤어", 4], ["제안을 썼어", 3], ["이대로 충분해", null]]);  // 집계 못 하는 값은 지어내지 않는다
});

test("bubble text size stays within range and defaults sensibly", () => {
  assert.equal(clampTextScale(1), 1);
  assert.equal(clampTextScale(1.2), 1.2);
  assert.equal(clampTextScale(9), TEXT_SCALE.max);          // 위로 넘치면 최대
  assert.equal(clampTextScale(0.1), TEXT_SCALE.min);        // 아래로 넘치면 최소
  assert.equal(clampTextScale(NaN), TEXT_SCALE.default);    // 값이 없으면 기본
  assert.equal(clampTextScale(undefined), TEXT_SCALE.default);
});

test("'직접 고쳤어' only when advice was given and the user self-fixed a later revision", () => {
  const advised = { draftId: "d1", revision: 2, text: "회비 명단 정리", suggestion: "회비 납부 명단을 엑셀 표로 정리해줘" };
  // 지적(rev2) 뒤 사용자가 글을 고쳐 rev3 통과 → 직접 고침.
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 3, text: "회비 납부 명단을 표로 정리" }, null), true);
  // 지적이 없었으면 아니다(처음부터 통과).
  assert.equal(passedBySelf(null, { draftId: "d1", revision: 3, text: "아무 글" }, null), false);
  // 같은/이전 개정이면 아니다.
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 2, text: "회비 명단 정리" }, null), false);
  // 다른 초안이면 아니다.
  assert.equal(passedBySelf(advised, { draftId: "d2", revision: 5, text: "다른 글" }, null), false);
  // 그 개정이 제안 적용으로 통과한 것이면 "직접 고침"이 아니다.
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 3, text: "회비 납부 명단을 표로 정리" }, { draftId: "d1", revision: 3 }), false);
  // 적용 뒤 또 직접 고쳐(rev4) 통과하면 직접 고침이다.
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 4, text: "회비 납부 명단을 표로 정리" }, { draftId: "d1", revision: 3 }), true);
});

test("'직접 고쳤어' needs the text itself to change, not just a new revision", () => {
  const advised = { draftId: "d1", revision: 2, text: "엑셀로 정리해줘", suggestion: "회비 납부 명단을 엑셀 표로 정리해줘" };
  // 글은 그대로인데 사진만 지워 개정만 올라간 경우 → 직접 고침이 아니다.
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 3, text: "엑셀로 정리해줘" }, null), false);
  // 공백만 바뀐 경우도 바뀐 것으로 보지 않는다.
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 3, text: "  엑셀로   정리해줘 " }, null), false);
  // 글 내용이 실제로 바뀌면 직접 고침이다.
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 3, text: "엑셀 표로 회비 명단 정리해줘" }, null), true);
});

test("'직접 고쳤어' excludes copy-pasting the GHOST suggestion", () => {
  const advised = { draftId: "d1", revision: 2, text: "엑셀로 정리", suggestion: "회비 납부 명단을 엑셀 표로 정리해줘" };
  // 제안을 그대로 복사해 붙여 통과 → 직접 고침이 아니다(공백 차이는 무시).
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 3, text: "회비 납부 명단을 엑셀 표로 정리해줘" }, null), false);
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 3, text: " 회비 납부 명단을 엑셀 표로 정리해줘 " }, null), false);
  // 제안을 받아 더 손본(제안과 다른) 글은 직접 고침이다.
  assert.equal(passedBySelf(advised, { draftId: "d1", revision: 3, text: "회비 납부 명단을 엑셀 표로 깔끔히 정리해줘" }, null), true);
});

test("graduation view shows stage, next stage and a criteria checklist", () => {
  const mid = graduationView(3);
  assert.equal(mid.graduated, false);
  assert.equal(mid.current[0], "스스로 다듬기");
  assert.equal(mid.next[0], "졸업 준비");
  assert.equal(mid.why, "이제 도움 없이도 잘 쓰니까, 먼저 끼어들지 않을게.");
  assert.ok(mid.criteria.length >= 2);
  const grad = graduationView(5);
  assert.equal(grad.graduated, true);
  assert.equal(grad.next, null);
  assert.equal(graduationView(0).level, 1);   // 범위를 벗어나면 1단계로 본다
});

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

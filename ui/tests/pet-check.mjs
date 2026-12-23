import test from "node:test";
import assert from "node:assert/strict";
import { opacity, position, levelOf, visibleAdvice } from "../src/pet/policy.mjs";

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

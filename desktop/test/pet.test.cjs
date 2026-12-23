const test = require("node:test");
const assert = require("node:assert/strict");
const { home, layout, point, regions, contains } = require("../dist/desktop/src/pet-geometry.js");

test("dragged sprite remains on the selected display, including negative origins", () => {
  for (const area of [
    { x: -1920, y: -450, width: 1920, height: 1040 },
    { x: 0, y: 32, width: 1366, height: 736 },
    { x: 300, y: 0, width: 360, height: 480 },
  ]) {
    for (const p of [home(area), {x: -5000,y: -3000}, {x: 8000,y: 9000}]) {
      const { bounds, center, offset } = layout(area, p);
      assert.ok(contains(area, bounds));
      assert.ok(bounds.x + bounds.width <= area.x + area.width);
      assert.ok(bounds.y + bounds.height <= area.y + area.height);
      assert.ok(offset.x >= 64 && offset.x <= bounds.width - 64);
      assert.ok(offset.y >= 64 && offset.y <= bounds.height - 76);
      assert.deepEqual(center, {x: bounds.x + offset.x, y: bounds.y + offset.y});
      assert.deepEqual(layout(area, center).bounds, bounds);
    }
  }
});

test("ignore pointer events outside the sprite and its bubble", () => {
  const area = { x: 40, y: 38, width: 396, height: 640 };
  const sprite = { x: 140, y: 480, width: 114, height: 111 };
  const speech = { x: 25, y: 210, width: 346, height: 250 };
  assert.deepEqual(regions([sprite, speech], area), [sprite, speech]);
  assert.ok(contains(sprite, {x:140,y:480}));
  assert.ok(!contains(sprite, {x:254,y:480}));
  assert.ok(![sprite,speech].some(r => contains(r, {x:190,y:470})));
  for (const bad of [null, [], [null], [sprite,speech,speech], [{...speech,x:-1}],
    [{...sprite,height:200}], [{...sprite,width:0}], [{...sprite,width:0.1}]]) {
    assert.equal(regions(bad, area), null);
  }
  assert.equal(point({x: Infinity, y:0}), false);
  assert.equal(point({x: "0", y:0}), false);
});

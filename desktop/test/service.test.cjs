const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { Service } = require("../dist/desktop/src/service.js");

test("occupied port, process loss, authenticated recovery and shutdown", async t => {
  const occupied = createServer();
  occupied.listen(0, "127.0.0.1");
  await once(occupied, "listening");
  t.after(() => occupied.close());
  process.env.GHOST_PORT = String(occupied.address().port);
  process.env.GHOST_DATA_DIR = mkdtempSync(join(tmpdir(), "ghost-service-test-"));
  const states = [];
  const service = new Service(resolve(__dirname, "../.."), online => states.push(online));
  t.after(() => service.stop());
  async function waitFor(count) {
    for (let i = 0; i < 250 && states.length < count; i++) await delay(100);
    assert.equal(states.length, count);
  }
  service.start();
  await waitFor(1);
  assert.deepEqual(states, [true]);
  assert.notEqual(service.port, occupied.address().port);
  assert.equal((await service.stats()).analyzed, 0);
  const first = service.child;
  service.start();
  assert.equal(service.child, first);
  first.stdin.end();
  await waitFor(3);
  assert.deepEqual(states, [true, false, true]);
  assert.notEqual(service.child, first);
  assert.equal((await service.stats()).analyzed, 0);
  service.stop();
  await waitFor(4);
  assert.equal(service.child, undefined);
  assert.equal(occupied.listening, true);
});

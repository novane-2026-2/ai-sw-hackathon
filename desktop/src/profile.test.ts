import test from "node:test";
import assert from "node:assert/strict";
import { parseProfile } from "./profile";
import { Session, type Api } from "./session";
import type { Stats } from "./contract";

test("profile header admits only v1 skill counters", () => {
  const profile = { goal: [8, 0, 3, 2], preserve: [0, 1, 0, 0] };
  assert.deepEqual(parseProfile(JSON.stringify(profile)), profile);
  for (const value of [
    null, "null", "[]", "bad", '{"__proto__":[1,2,3,4]}', '{"none":[1,2,3,4]}',
    '{"skills/xlsx":[2,1,2,3]}', '{"goal":[9,0,0,0]}', '{"goal":[1,0,1.5,1]}',
    '{"goal":[1,-1,0,0]}', '{"goal":[1,1,2,9007199254740992]}', '{"goal":[0,0,0,"text"]}',
    '{"goal":[0,0]}', '{"goal":[0,1,2,3],"draft":"text"}', " ".repeat(1537),
  ]) assert.deepEqual(parseProfile(value), {});
});

test("stats and profile stay paired across out-of-order refresh, disconnect and clear", async () => {
  let finish!: (stats: Stats) => void;
  const api: Api = {
    stats: receive => {
      receive?.({ goal: [2, 1, 0, 0] });
      return new Promise(resolve => { finish = resolve; });
    },
    analyze: async () => { throw new Error("unexpected analysis"); },
    record: async () => {}, clear: async () => {},
  };
  const session = new Session(api, { copy() {}, replace: async () => false }, snapshot => {
    assert.equal("profile" in snapshot, false);
    assert.equal("profile" in snapshot.stats, false);
  });
  const delayed = api.stats;
  const stale = session.refresh();
  const stats = { ...session.state.stats, level: 2 };
  api.stats = async receive => {
    receive?.({ format: [6, 0, 1, 0] });
    return stats;
  };
  await session.refresh();
  finish({ ...stats, level: 5 });
  await stale;
  assert.deepEqual(session.profile, { format: [6, 0, 1, 0] });
  assert.equal(session.state.stats.level, 2);
  session.update({ connection: "offline" });
  assert.deepEqual(session.profile, {});
  session.update({ connection: "online" });
  await session.refresh();
  api.stats = delayed;
  const pending = session.refresh();
  api.stats = async () => session.state.stats;
  await session.command({ type: "clearHistory" });
  finish(stats);
  await pending;
  assert.deepEqual(session.profile, {});
  assert.equal(session.state.stats.level, 1);
});

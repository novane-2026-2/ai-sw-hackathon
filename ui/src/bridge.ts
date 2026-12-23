import type { GhostBridge, Snapshot, Ref } from "./contract";
export const same = (a: Ref | null, b: Ref | null) =>
  !!a && !!b && a.draftId === b.draftId && a.revision === b.revision;
export function watch(
  api: GhostBridge,
  on: (s: Snapshot) => void,
  fail: () => void,
) {
  let seq = -1,
    live = true;
  function accept(s: Snapshot) {
    if (live && s.seq > seq) {
      seq = s.seq;
      on(s);
    }
  }
  const off = api.subscribe(accept);
  api.getState().then(accept, () => {
    if (live && seq < 0) fail();
  });
  return () => {
    live = false;
    off();
  };
}

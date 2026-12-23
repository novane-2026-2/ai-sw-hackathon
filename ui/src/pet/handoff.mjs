// 유령이 "새 대화로 이사"를 한 번 권하기 위한 아주 작은 상태.
// 같은 대상(입력창이 있는 앱)에서 새 초안을 다룬 "횟수"만 메모리로 센다.
// 실제 대화 길이나 토큰을 재지 않는다 — 횟수는 그런 것처럼 쓰지 않는다.
import { levelOf } from "./policy.mjs";

export const NUDGE_AFTER = 5; // 같은 대상에서 이만큼 새 초안을 다루면 한 번 권한다.

export const emptyMoves = { count: 0, target: "", key: "", nudged: false };

// 새 스냅샷의 초안을 보고 횟수 상태를 갱신한다(부수효과 없음).
export function trackMoves(state, draft, target) {
  if (!draft || draft.source === "manual") return state;
  const to = target || draft.platform || "";
  if (to !== state.target) return { count: 1, target: to, key: draft.draftId, nudged: false };
  if (draft.draftId === state.key) return state; // 같은 초안의 개정만 — 새로 다룬 게 아니다.
  return { ...state, count: state.count + 1, key: draft.draftId };
}

// 아직 권한 적 없고 횟수가 기준을 넘었나?
export function shouldNudge(state) {
  return !state.nudged && state.count >= NUDGE_AFTER;
}

// 유령이 "먼저" 권해도 되는 상태인가?
// 졸업(Lv.5)·일시정지·자동 말풍선 끔이면 먼저 권하지 않는다.
// (사용자가 직접 '대화 이사'를 누르는 길은 이 조건과 무관하게 열려 있다.)
export function canNudge(snapshot) {
  const settings = snapshot?.settings;
  return !!settings && !settings.paused && settings.showHints !== false &&
    levelOf(snapshot.stats) < 5;
}

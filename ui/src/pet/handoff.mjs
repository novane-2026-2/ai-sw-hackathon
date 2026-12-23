// 유령이 "새 대화로 이사"를 한 번 권하기 위한 아주 작은 상태.
// 같은 대상(입력창이 있는 앱)에서 새 초안을 다룬 "횟수"만 메모리로 센다.
// Claude 앱에서 직접 보낸 /context 결과가 읽히면 그 숫자로 권하고, 없으면 횟수로 짐작한다.
// 횟수는 대화 길이를 잰 것처럼 쓰지 않는다. 읽은 글자 수로 토큰을 추정하지 않는다.
import { levelOf } from "./policy.mjs";

export const NUDGE_AFTER = 5; // 같은 대상에서 이만큼 새 초안을 다루면 한 번 권한다.

// /context 의 마지막 측정값 기준: 대화가 이만큼 쌓이거나 전체를 이만큼 쓰면 권한다.
export const USAGE_MESSAGES = 100_000, USAGE_PERCENT = 50, USAGE_STRONG_PERCENT = 75;

export const emptyMoves = { count: 0, target: "", key: "", nudged: false };

// 새 스냅샷의 초안을 보고 횟수 상태를 갱신한다(부수효과 없음).
export function trackMoves(state, draft, target) {
  if (!draft || draft.source === "manual") return state;
  const to = target || draft.platform || "";
  // seen: 이미 권한 대화 번호. 다른 앱에 다녀와도 같은 대화에서 다시 권하지 않는다.
  if (to !== state.target) return { count: 1, target: to, key: draft.draftId, nudged: false, ...(state.seen && { seen: state.seen }) };
  if (draft.draftId === state.key) return state; // 같은 초안의 개정만 — 새로 다룬 게 아니다.
  return { ...state, count: state.count + 1, key: draft.draftId };
}

// 아직 권한 적 없고 횟수가 기준을 넘었나?
export function shouldNudge(state) {
  return !state.nudged && state.count >= NUDGE_AFTER;
}

// preload 가 <html data-ghost-usage> 로 알려 준 값. 형식이 다르면 없는 것으로 본다.
export function parseUsage(raw) {
  let v;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v.draftId !== "string") return null;
  const conversation = Number.isSafeInteger(v.conversation) ? v.conversation : null;
  const base = { draftId: v.draftId, state: "unknown", conversation };
  if (["pending", "notfound", "earlier"].includes(v.state)) return { ...base, state: v.state };
  const count = n => Number.isSafeInteger(n) && n >= 0;
  if (v.state !== "latest" || !count(v.used) || !count(v.messages) || !count(v.max) || !v.max) return base;
  return { ...base, state: "latest", messages: v.messages, percent: v.used * 100 / v.max };
}

// 읽은 결과로 대화를 가른다. 같은 앱에서 다른 대화로 옮겼으면 횟수를 새로 세고, 이미 권한 대화면 다시 권하지 않는다.
export function trackConversation(state, usage) {
  if (usage?.conversation == null || usage.draftId !== state.key || usage.conversation === state.conversation) return state;
  const known = state.seen?.includes(usage.conversation) ?? false;
  if (state.conversation == null) { // 이 앱에서 처음 알았다. 지금까지의 횟수와 권유는 이 대화의 것으로 본다.
    return markSeen({ ...state, conversation: usage.conversation, nudged: state.nudged || known });
  }
  return { ...state, conversation: usage.conversation, count: 1, nudged: known };
}

export function markNudged(state) {
  return markSeen({ ...state, nudged: true });
}
function markSeen(state) {
  if (!state.nudged || state.conversation == null || state.seen?.includes(state.conversation)) return state;
  return { ...state, seen: [...(state.seen ?? []), state.conversation] };
}

// 지금 권할 것. null 이면 권하지 않는다.
//  - 마지막 측정값이 있으면 그것만 본다(기준보다 낮으면 횟수로도 권하지 않는다).
//  - 읽는 중이면 기다린다. 없거나 모르거나 오래된 값이면 횟수로 짐작한다.
export function nudgeFor(state, usage) {
  if (state.nudged) return null;
  const mine = usage?.draftId === state.key ? usage : null;
  if (mine?.state === "pending") return null;
  if (mine?.state === "latest") {
    if (mine.messages < USAGE_MESSAGES && mine.percent < USAGE_PERCENT) return null;
    return { by: "usage", strong: mine.percent >= USAGE_STRONG_PERCENT, messages: mine.messages, percent: mine.percent };
  }
  return shouldNudge(state) ? { by: "count", ask: mine?.state === "notfound" || mine?.state === "earlier" } : null;
}

// 떠 있는 권유를 거둬야 하나? 횟수로 짐작해 권한 뒤에 기준보다 낮은 측정값이 나온 경우다.
export function outdated(nudge, state, usage) {
  return nudge?.by === "count" && usage?.draftId === state.key && usage.state === "latest" &&
    usage.messages < USAGE_MESSAGES && usage.percent < USAGE_PERCENT;
}

export function nudgeText(nudge) {
  if (nudge.by === "usage") {
    const size = "대화 " + Math.floor(nudge.messages / 1000) + "k 토큰 · 전체의 " + Math.floor(nudge.percent) + "%";
    return {
      title: nudge.strong ? "대화가 거의 찼어! 지금 새 대화로 옮기는 게 좋아." : "대화가 꽤 길어졌어. 새 대화로 옮겨 볼까?",
      body: size + " (직접 보낸 /context 결과). 옮기면 지금까지 정한 걸 깔끔하게 이어갈 수 있어.",
    };
  }
  return {
    title: "횟수로 짐작 · 여기서 여러 번 새로 물어봤네. 새 대화로 옮겨 볼까?",
    body: "대화 길이를 잰 건 아니고 새로 물어본 횟수로 짐작했어." +
      (nudge.ask ? " 정확히 알고 싶으면 /context를 직접 보내 줘." : " 옮기면 지금까지 정한 걸 깔끔하게 이어갈 수 있어."),
  };
}

// 유령이 "먼저" 권해도 되는 상태인가?
// 졸업(Lv.5)·일시정지·자동 말풍선 끔이면 먼저 권하지 않는다.
// (사용자가 직접 '대화 이사'를 누르는 길은 이 조건과 무관하게 열려 있다.)
export function canNudge(snapshot) {
  const settings = snapshot?.settings;
  return !!settings && !settings.paused && settings.showHints !== false &&
    levelOf(snapshot.stats) < 5;
}

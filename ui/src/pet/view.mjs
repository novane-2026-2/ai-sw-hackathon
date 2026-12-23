// 순수 뷰 로직(테스트 가능): 말풍선 크기 맞추기, 수정 전후 비교, 결과 이름표, 졸업 체크리스트.
// DOM 을 건드리지 않는다 — pet.mjs 가 이 값들을 받아 화면을 그린다.
import { stages } from "./policy.mjs";

// ---- 말풍선 크기와 배치 ----------------------------------------------------
// 오버레이 창은 "유령이 있는 모니터의 작업 영역 전체"를 덮는다. 유령은 그 안 어디든 놓을 수 있고,
// 말풍선은 넓은 쪽(위/아래)으로 열리며 좁으면 그 공간에 맞춰 줄어든다. 아래는 모두 순수 함수다.
export const BUBBLE = Object.freeze({
  minW: 320, defaultW: 400, minH: 300, defaultH: 456,
  edge: 10,     // 화면 가장자리에서 띄우는 여백
  overlap: 14,  // 말풍선 가까운 변이 유령 머리와 겹치는 정도(꼬리 자리)
  half: 64,     // 유령 그림 반지름(128/2)
  tail: 22,     // 꼬리가 말풍선 좌우 끝에서 유지하는 거리
});

const clamp = (v, lo, hi) => Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)));

// 사용자가 정한 말풍선 크기를 모니터 안으로만 제한한다(세부 배치는 layoutBubble 이 한다).
// 최소 크기를 지키되 화면이 더 작으면 화면을 우선한다.
export function clampBubble(desired, viewport) {
  const fit = (want, min, reserve, screen) => {
    const max = Math.max(1, Math.floor(screen || 0) - reserve);
    const lo = Math.min(min, max);
    return clamp(Number.isFinite(want) ? want : min, lo, max);
  };
  // 세로는 유령(128)과 꼬리 자리가 들어갈 만큼 남겨 둔다.
  return {
    width: fit(desired?.width, BUBBLE.minW, 2 * BUBBLE.edge, viewport?.width),
    height: fit(desired?.height, BUBBLE.minH, 2 * BUBBLE.half + 2 * BUBBLE.edge, viewport?.height),
  };
}

export const defaultBubble = () => ({ width: BUBBLE.defaultW, height: BUBBLE.defaultH });

// 말풍선 배치. win=창(=작업 영역) 크기, anchor=유령 중심(창 좌표), desired=사용자가 정한 크기.
//  - 위 공간이 desired 높이만큼 있으면 위로, 아니면 아래로 연다.
//  - 둘 다 부족하면 더 넓은 쪽으로 열고 그 공간에 맞춰 높이를 줄인다.
//  - 좌우는 화면 밖으로 나가지 않게 안쪽으로 민다(폭이 화면보다 크면 줄인다).
//  - 꼬리(tail)는 늘 유령을 가리키고, dir 로 위/아래를 바꾼다.
// 높이는 상한(usedH)만 정한다. 실제 말풍선 높이는 내용에 따라 더 짧을 수 있어, 렌더러가
// 가까운 변(nearY)에 맞춰 붙인다. 유령 위치(petLeft/petTop)는 말풍선과 무관하게 고정된다.
export function layoutBubble(win, anchor, desired) {
  const { edge, overlap, half, tail: TAIL } = BUBBLE;
  const W = Math.max(1, win?.width || 0), H = Math.max(1, win?.height || 0);
  const cx = clamp(anchor?.x ?? 0, half, W - half);
  const cy = clamp(anchor?.y ?? 0, half, H - half);
  const spriteTop = cy - half, spriteBottom = cy + half;
  const width = clamp(desired?.width ?? BUBBLE.minW, 1, W - 2 * edge);
  const left = clamp(cx - width / 2, edge, W - edge - width);
  const tail = clamp(cx - left, TAIL, width - TAIL);
  const roomUp = (spriteTop + overlap) - edge;
  const roomDown = (H - edge) - (spriteBottom - overlap);
  const wantH = desired?.height ?? BUBBLE.minH;
  const dir = roomUp >= wantH ? "up" : roomDown >= wantH ? "down" : roomUp >= roomDown ? "up" : "down";
  const room = dir === "up" ? roomUp : roomDown;
  const height = clamp(Math.min(wantH, room), 1, Math.max(1, room));
  const nearY = dir === "up" ? spriteTop + overlap : spriteBottom - overlap;
  return { dir, petLeft: cx - half, petTop: cy - half, left, width, height, tail, nearY };
}

// ---- 말풍선 글씨 크기 ------------------------------------------------------
// 사용자가 조절하는 본문 글씨 배율(0.85~1.4). 저장값을 범위 안으로 맞춘다.
export const TEXT_SCALE = Object.freeze({ min: 0.85, max: 1.4, step: 0.1, default: 1 });
export function clampTextScale(value) {
  const v = Number.isFinite(value) ? value : TEXT_SCALE.default;
  return Math.round(Math.min(Math.max(v, TEXT_SCALE.min), TEXT_SCALE.max) * 100) / 100;
}

// ---- "직접 고쳤어" 판정 ----------------------------------------------------
// 지적(suggest/clarify)을 받은 뒤, 사용자가 "직접 고쳐" 더 뒤 개정에서 통과했는가?
// advised 는 지적 당시의 { draftId, revision, text(지적받은 글), suggestion(GHOST 제안·없으면 null) }.
// 아래 경우는 "직접 고침"이 아니다(졸업 계산과는 무관하다):
//   - 글이 그대로인 개정(예: 사진만 지워 개정만 올라감) — 개정 번호만 보지 않고 글이 실제로 바뀌었는지 본다.
//   - GHOST 제안을 적용(쓰기)해 통과한 개정(applied 가 그 개정).
//   - GHOST 제안을 그대로 복사해 붙인 글(통과 글이 제안과 같음).
const normText = s => (typeof s === "string" ? s : "").replace(/\s+/g, " ").trim();
export function passedBySelf(advised, draft, applied) {
  if (!advised || !draft || advised.draftId !== draft.draftId) return false;
  if (!(draft.revision > advised.revision)) return false;
  if (applied && applied.draftId === draft.draftId && applied.revision === draft.revision) return false;
  const now = normText(draft.text);
  if (now === normText(advised.text)) return false;              // 글이 실제로 바뀌지 않았다
  if (advised.suggestion != null && now === normText(advised.suggestion)) return false; // 제안을 그대로 붙였다
  return true;
}

// ---- 수정 전후 비교 --------------------------------------------------------
// 원문(before)과 제안(after)을 토큰 단위로 비교해, 제안에서 "새로 생기거나 바뀐" 조각만 표시한다.
// 반환: [{text, changed}] — changed=true 조각만 강조한다(색과 함께 표시도 쓴다).
// 강조는 보여주기용일 뿐이다. 적용·복사에는 강조가 없는 원래 제안문(엔진의 suggestionId)을 쓴다.
const tokenize = s => s.match(/\s+|[^\s]+/g) ?? [];
export function diffSpans(before, after) {
  if (before && after?.startsWith(before) && after.length > before.length) {
    return [{ text: before, changed: false }, { text: after.slice(before.length), changed: true }];
  }
  const a = tokenize(before ?? ""), b = tokenize(after ?? "");
  const n = a.length, m = b.length;
  // 최장 공통 부분수열(LCS) 길이표. 공통이 아닌 제안 토큰이 "바뀐 부분"이다.
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const spans = [];
  const push = (text, changed) => {
    if (!text) return;
    const last = spans[spans.length - 1];
    if (last && last.changed === changed) last.text += text;
    else spans.push({ text, changed });
  };
  let i = 0, j = 0;
  while (j < m) {
    if (i < n && a[i] === b[j]) { push(b[j], false); i++; j++; }
    else if (i < n && dp[i + 1][j] >= dp[i][j + 1]) i++;   // 원문에만 있던 토큰(삭제) — 제안엔 안 보임
    else { push(b[j], true); j++; }                         // 제안에만 있는(새·바뀐) 토큰
  }
  return spans;
}

// 공백만 다른 경우 등 바뀐 게 없으면(전부 공통) 강조할 필요가 없다.
export const hasChange = spans => spans.some(s => s.changed && s.text.trim());

// ---- 결과 이름표 -----------------------------------------------------------
// 한 초안의 결과 이름.
//   self  = 직접 고쳐서 통과,  used = 제안을 적용/복사,  enough = 지적 없이 통과
export function resultName(kind) {
  return { self: "직접 고쳤어", used: "제안을 썼어", enough: "이대로 충분해" }[kind] ?? "";
}

// 성장 기록의 결과 모음. "이대로 충분해"는 지금 누적값으로 알 수 없어 숫자를 지어내지 않는다(count:null).
// 처음부터 잘 쓴 글과 코칭이 필요 없는 질문은 엔진이 아직 구분하지 못하므로 하나로 둔다.
export function resultTally(stats) {
  const n = v => (Number.isFinite(v) ? v : 0);
  const s = stats ?? {};
  return [
    { key: "self", label: resultName("self"), note: "직접 고쳐서 통과한 초안", count: n(s.independent) },
    { key: "used", label: resultName("used"), note: "제안을 적용하거나 복사한 초안", count: n(s.applied) + n(s.copied) },
    { key: "enough", label: resultName("enough"), note: "지적 없이 통과(아직 집계 전)", count: null },
  ];
}

// ---- 졸업 체크리스트 -------------------------------------------------------
export const GRADUATE_WHY = "이제 도움 없이도 잘 쓰니까, 먼저 끼어들지 않을게.";

// 지금 단계와 다음 단계, 졸업 기준 체크리스트.
// 지금 받는 값은 전체 누적이라 "최근 20개" 비율을 정확히 알 수 없다 → 진행 숫자를 지어내지 않는다.
// 체크 표시는 졸업(Lv.5)일 때만 채운다. 그 전에는 "무엇이 필요한지"만 보여 준다.
export function graduationView(level) {
  const lv = Number.isInteger(level) && level >= 1 && level <= 5 ? level : 1;
  const graduated = lv === 5;
  return {
    level: lv,
    graduated,
    current: stages[lv - 1],
    next: graduated ? null : stages[lv],
    why: GRADUATE_WHY,
    criteria: [
      "최근 과제에서 직접 고친 초안이 15개 이상",
      "그중 직접 고친 비율이 80% 이상",
      "제안을 적용·복사한 초안은 ‘직접 고침’에 넣지 않아요",
    ],
  };
}

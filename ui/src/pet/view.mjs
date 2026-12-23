// 순수 뷰 로직(테스트 가능): 말풍선 크기 맞추기, 수정 전후 비교, 결과 이름표, 졸업 체크리스트.
// DOM 을 건드리지 않는다 — pet.mjs 가 이 값들을 받아 화면을 그린다.
import { stages } from "./policy.mjs";

// ---- 말풍선 크기 -----------------------------------------------------------
// 말풍선(내용 영역)의 크기. 오버레이 "창"은 여기에 여백(캐릭터·꼬리·그림자)을 더한 크기다.
//   창 폭  = 말풍선 폭  + marginW
//   창 높이 = 말풍선 높이 + marginH   (아래쪽 캐릭터 자리)
export const BUBBLE = Object.freeze({
  minW: 320, defaultW: 400, minH: 300, defaultH: 456, marginW: 28, marginH: 184,
});

// 말풍선 목표 크기를 화면(작업 영역) 안으로 맞춘다.
// 최소 크기를 지키되, 화면이 그보다 작으면 화면을 우선한다 — 어떤 경우에도 화면을 넘지 않는다.
export function clampBubble(desired, viewport) {
  const fit = (want, min, margin, screen) => {
    const max = Math.max(1, Math.floor(screen || 0) - margin);
    const lo = Math.min(min, max);
    const w = Number.isFinite(want) ? want : min;
    return Math.round(Math.min(Math.max(w, lo), max));
  };
  return {
    width: fit(desired?.width, BUBBLE.minW, BUBBLE.marginW, viewport?.width),
    height: fit(desired?.height, BUBBLE.minH, BUBBLE.marginH, viewport?.height),
  };
}

export const windowForBubble = b => ({ width: b.width + BUBBLE.marginW, height: b.height + BUBBLE.marginH });
export const bubbleForWindow = w => ({ width: w.width - BUBBLE.marginW, height: w.height - BUBBLE.marginH });
export const defaultBubble = () => ({ width: BUBBLE.defaultW, height: BUBBLE.defaultH });

// ---- 수정 전후 비교 --------------------------------------------------------
// 원문(before)과 제안(after)을 토큰 단위로 비교해, 제안에서 "새로 생기거나 바뀐" 조각만 표시한다.
// 반환: [{text, changed}] — changed=true 조각만 강조한다(색과 함께 표시도 쓴다).
// 강조는 보여주기용일 뿐이다. 적용·복사에는 강조가 없는 원래 제안문(엔진의 suggestionId)을 쓴다.
const tokenize = s => s.match(/\s+|[^\s]+/g) ?? [];
export function diffSpans(before, after) {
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

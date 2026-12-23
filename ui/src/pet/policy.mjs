export const stages = [
  ["첫걸음", "프롬프트에 어떤 조건이 필요한지 함께 살펴보자."],
  ["익숙해지는 중", "짧은 설명 위주로, 꼭 필요한 것만 물어볼게."],
  ["스스로 다듬기", "고칠 수 있는 부분을 먼저 힌트로 알려 줄게."],
  ["졸업 준비", "결과가 크게 달라지는 질문이 있을 때만 알려 줄게."],
  ["GHOST 졸업장", "이제 먼저 끼어들지 않을게. 필요할 때 나를 눌러 줘!"],
];

export function levelOf(stats) {
  const value = stats?.level;
  return Number.isInteger(value) && value >= 1 && value <= 5 ? value : 1;
}

export function visibleAdvice(result, level, explicit, hints) {
  if (!result) return false;
  if (explicit || (result.status === "tip" && ["context", "constraints"].includes(result.skill))) return true;
  if (!hints || level >= 5) return false;
  return level < 3 || result.status === "clarify" || (level === 3 && result.status !== "pass");
}

export function opacity(level, active) {
  return active ? 1 : [1, 0.9, 0.76, 0.57, 0.36][level - 1];
}

// Keep the tail over the character even at the left and right screen edges.
// Opening a tall speech bubble may lift the anchor's lower limit temporarily.
export function position(width, height, anchor, bubbleWidth, bubbleHeight, headroom) {
  const clamp = (v, min, max) => Math.round(Math.min(Math.max(min, max), Math.max(min, v)));
  const cx = clamp(anchor.x, 64, width - 64);
  const y = clamp(anchor.y, 64, height - 76);
  const top = Math.max(y - 64, bubbleHeight ? bubbleHeight + 22 - headroom : 0);
  const left = clamp(cx - bubbleWidth / 2, 12, width - bubbleWidth - 12);
  return { petLeft: cx - 64, petTop: top, left, top: top + headroom - bubbleHeight - 10,
    tail: clamp(cx - left, 22, bubbleWidth - 22) };
}

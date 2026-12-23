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

// A preview lives only while it is open. Ask uses its own text and never
// acquires edit rights to the prompt editor.
export function remotePreview(snapshot, ask, text, target) {
  const d = snapshot?.draft;
  if ((target !== "configured" && target !== "openai") || snapshot?.connection !== "online" ||
      snapshot.settings.paused || !text.trim() || [...text].length > 16000 ||
      (!ask && (!d?.canApply || d.source !== "accessibility" || text !== d.text))) return null;
  const command = ask ? { type: "ask", text, remote: true }
    : { type: "review", draftId: d.draftId, revision: d.revision, choiceId: null, remote: true };
  return { text, target, mode: command.type, level: levelOf(snapshot.stats), command };
}

export function samePreview(a, b) {
  return !!a && !!b && a.mode === b.mode && a.target === b.target && a.level === b.level &&
    a.text === b.text && a.command.draftId === b.command.draftId && a.command.revision === b.command.revision;
}

// An overlay approval is separate from asking a question. A readable but
// copy-only composer may be reviewed without granting write access to it.
export function advisorName(target) {
  switch (target) {
    case "ollama": return "이 PC의 Ollama";
    case "google": return "Google AI Studio";
    case "openai": return "OpenAI";
    default: return null;
  }
}

// Only recover a refused write for the exact suggestion still shown. In
// particular an undo failure or a changed target must not resurrect a proposal.
export function canCopyAfterRefusal(state) {
  const draft = state?.draft, a = state?.analysis;
  return state?.error?.code === "COPY_ONLY" && !state.busy && !state.settings?.paused &&
    draft?.source === "accessibility" && draft.canApply === false &&
    a?.status === "suggest" && !!a.suggestionId && !!a.rewrite &&
    a.draftId === draft.draftId && a.revision === draft.revision;
}

export function advisorPreview(state, target, place) {
  const draft = state?.draft;
  if (!advisorName(target) || !place?.trim() || state?.connection !== "online" || state.busy ||
      state.settings?.paused !== false || draft?.source !== "accessibility" ||
      !draft.draftId || !Number.isSafeInteger(draft.revision) || draft.revision < 1 ||
      !draft.text?.trim() || [...draft.text].length > 16000) return null;
  return {draftId:draft.draftId, revision:draft.revision, text:draft.text,
    level:levelOf(state.stats), target, place, seq:state.seq};
}

export function sameAdvisorPreview(previous, current) {
  return !!previous && !!current &&
    ["draftId","revision","text","target","place","level","seq"].every(k => previous[k] === current[k]);
}

const practice = {
  goal: ["목표", "바꿀 대상과 원하는 결과를 한 문장에 담아 봐."],
  audience: ["독자", "누가 읽을지 한 단어로 적어 봐."],
  format: ["결과 형식", "표, 목록, 문단 중 필요한 형식을 골라 봐."],
  constraints: ["제약 조건", "분량이나 기한처럼 꼭 지킬 조건을 적어 봐."],
  preserve: ["원문 보존", "바꿀 부분과 반드시 남길 부분을 구분해 봐."],
  concision: ["간결함", "같은 뜻으로 반복한 부탁을 하나 줄여 봐."],
  context: ["맥락", "참고 자료와 요청을 구분해서 적어 봐."],
  model: ["모델 선택", "속도와 검토 깊이 중 중요한 쪽을 골라 봐."],
  mcp: ["MCP", "읽기와 쓰기 중 필요한 권한만 골라 봐."],
  skills: ["스킬 활용", "완성된 결과를 판단할 기준을 먼저 정해 봐."],
  search: ["검색", "확인할 출처와 기준일을 정해 봐."],
  automation: ["자동화", "반복할 일과 직접 승인할 일을 나눠 봐."],
};

function skillLevel(progress) {
  return 1 + Math.floor(progress / 2);
}

export function practicePlan(profile) {
  const rows = [];
  for (const [key, [label, goal]] of Object.entries(practice)) {
    const counts = profile?.[key];
    if (!counts) continue;
    const [progress, misses, accepted, dismissed] = counts;
    rows.push({ label, goal, level: skillLevel(progress), misses, decisions: accepted + dismissed });
  }
  rows.sort((a,b) => b.misses - a.misses || a.level - b.level || b.decisions - a.decisions);
  return rows.slice(0, 3);
}

export function visibleAdvice(result, level, explicit, hints, profile = {}) {
  if (!result) return false;
  if (explicit || (result.status === "tip" && ["context", "constraints", "goal"].includes(result.skill))) return true;
  const [progress, misses, accepted, dismissed] = profile[result.skill] ?? [0, 0, 0, 0];
  const effective = Math.max(level, skillLevel(progress));
  if (!hints || effective >= 5) return false;
  if (result.status === "clarify" || misses >= 2) return true;
  if (dismissed >= 3 && accepted / (accepted + dismissed) <= .25) return false;
  return effective < 3 || (effective === 3 && result.status !== "pass");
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

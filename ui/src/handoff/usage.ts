export const detailedRequest = `이 대화를 새 대화에서 이어가려고 해. 지금까지의 내용을 모르는 AI가 바로 이어서 할 수 있게 인수인계 글을 써줘.
1. 목표와 지금 상황
2. 정한 것과 그 이유, 쓰지 않기로 한 방법
3. 꼭 지킬 조건과 내가 원하는 답변 방식
4. 끝난 일, 진행 중인 일, 남은 일
5. 필요한 파일, 링크, 정확한 이름과 숫자
6. 새 대화에서 가장 먼저 할 일 하나
확인하지 못한 것은 "확인 필요"라고 적고, 없는 내용은 지어내지 마.
비밀번호, 키, 개인정보는 빼줘. 새 대화에 바로 붙여 넣을 수 있게 인수인계 글만 출력해줘.`;

export const thresholds = { messages: 100_000, used: 50, urgent: 75 };
export const demoPreviewTurn = 8;

// Only estimate the complete outgoing handoff, never the conversation.
export function estimateHandoff(text: string): number | null {
  return text.trim() ? Math.ceil(Array.from(text).length * 0.8) : null;
}

const amount = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[ \t]*[km])?`;
const quantity = new RegExp("^" + amount + "$", "i");

export function tokenNumber(raw: string): number | null {
  const value = raw.trim().toLowerCase();
  if (!quantity.test(value)) return null;
  const unit = value.endsWith("m") ? 1_000_000 : value.endsWith("k") ? 1_000 : 1;
  const n = Number(value.replace(/[,\sKMkm]/g, "")) * unit;
  if (unit === 1 && value.includes(".")) return null;
  return Number.isSafeInteger(Math.round(n)) ? Math.round(n) : null;
}

const pair = new RegExp(
  "(" + amount + ")" + String.raw`[ \t]*(?:tokens?|used)?[ \t]*/[ \t]*` + "(" + amount + ")(?![\\d.])", "i");
const messagesRow = new RegExp(
  String.raw`(?:\bmessages\b|대화 토큰)[\s:：|│┃*]+(` + amount + ")(?![\\d.]|[ \\t]*%)", "i");
const totalRow = new RegExp(
  String.raw`(?:\btokens?\b|전체 토큰|사용 토큰)[ \t:：|│┃*]+(` + amount + ")(?![\\d.]|[ \\t]*%)", "i");

export function parseUsage(raw: string) {
  const text = raw.replace(/\x1b\[[0-9;]*m/g, "");
  const lines = text.split(/\r?\n/);
  const heading = lines.find(line => /context window|컨텍스트|전체 토큰|사용 토큰|\btokens?\b/i.test(line)
    && !/^\s*[│|]?\s*messages\b/i.test(line) && (pair.test(line) || totalRow.test(line)))
    ?? lines.find(line => /context window|컨텍스트/i.test(line) && /%/.test(line)) ?? "";
  const both = heading.match(pair);
  const used = heading.match(/(\d+(?:\.\d+)?)\s*%\s*(left|remaining|남음)?/i);
  const percent = used && Number(used[1]) <= 100 ? (used[2] ? 100 - Number(used[1]) : Number(used[1])) : null;
  return {
    total: both?.[1] ?? heading.match(totalRow)?.[1] ?? "",
    capacity: both?.[2] ?? "",
    messages: text.match(messagesRow)?.[1] ?? "",
    percent,
  };
}

export type Usage = ReturnType<typeof parseUsage>;

export function compareUsage(input: Usage, handoff: number | null) {
  const total = tokenNumber(input.total);
  const capacity = tokenNumber(input.capacity);
  const messages = tokenNumber(input.messages);
  const invalid = [input.total, input.capacity, input.messages].some(v => v.trim() && tokenNumber(v) === null)
    || capacity === 0 || (total !== null && capacity !== null && total > capacity) || (total !== null && messages !== null && messages > total);
  const percent = total !== null && capacity ? total / capacity * 100 : input.percent;
  const level = invalid ? "unknown"
    : percent !== null && percent >= thresholds.urgent ? "urgent"
    : (messages !== null && messages >= thresholds.messages) || (percent !== null && percent >= thresholds.used)
      ? "recommend" : percent !== null || messages !== null ? "normal" : "unknown";
  const after = !invalid && total !== null && messages !== null && handoff !== null
    ? total - messages + handoff : null;
  return { total, messages, percent, invalid, level, after,
    difference: after === null || total === null ? null : total - after };
}

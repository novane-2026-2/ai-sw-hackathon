export const titles = ["목표", "정한 것", "지킬 조건", "남은 일"] as const;
export const request = [
  "지금까지의 대화를 새 대화에서 이어갈 수 있게 요약해 줘. 개인정보는 빼고 숫자와 출처는 유지해 줘.",
  "아래 네 줄만 출력해 줘. 각 항목은 콜론 뒤에 한 줄로 쓰고, 모르면 미정이라고 적어 줘.",
  ...titles.map(t => t + ":"),
].join("\n");

export function parse(text: string) {
  const rows = text.trim().replace(/\*\*/g, "").split(/\r?\n/).filter(s => s.trim());
  if (rows.length !== titles.length) return null;
  const values = titles.map((title, i) =>
    rows[i].match(new RegExp("^\\s*(?:[-•]|\\d+[.)])?\\s*" + title + "\\s*[:：]\\s*(.+)$"))?.[1].trim());
  return values.every(Boolean) ? values as string[] : null;
}

export function compose(values: string[]) {
  return ["이전 대화에서 정한 내용을 바탕으로 남은 일을 이어서 도와줘.",
    ...titles.map((t, i) => t + ": " + values[i].trim())].join("\n");
}

export const sample = [
  "신입생에게 캠퍼스 분리배출을 소개하는 5분 발표 PPT 만들기",
  "6장 구성 · 질문 → 문제 → 종이 → 플라스틱 → 퀴즈 → 실천",
  "한 장에 두 문장 이내, 쉬운 존댓말, 확인한 출처만 표기",
  "발표 흐름을 검토하고 장별 시간을 5분에 맞춰 배분하기",
];

export const turns = [
  ["신입생 대상 분리배출 발표 PPT를 만들자.", "캠퍼스에서 자주 버리는 물건을 예로 들어 볼게요."],
  ["발표 시간은 5분이야. 몇 장이 좋을까?", "도입과 마무리를 포함해 여섯 장으로 구성해 봐요."],
  ["6장으로 하자. 첫 장은 질문으로 열어 줘.", "‘다 마신 커피 컵, 어디에 버리나요?’로 시작해요."],
  ["두 번째는 잘못 버리는 문제를 보여 주자.", "음료가 남은 컵 사진을 넣고 무엇이 문제인지 물어봐요."],
  ["세 번째는 종이로 해 줘.", "깨끗한 종이와 음식물이 묻은 종이를 나란히 보여 줘요."],
  ["네 번째는 플라스틱이야.", "빈 페트병을 예로 들어 내용물 비우기를 설명해요."],
  ["다섯 번째에 퀴즈를 넣자.", "처음 본 컵을 다시 보여 주고 첫 단계가 뭔지 물어봐요."],
  ["마지막에는 바로 할 수 있는 행동을 넣어 줘.", "‘오늘부터 버리기 전에 표시를 확인해요’로 끝내요."],
  ["한 장에 두 문장까지만 쓸게.", "각 장에 핵심 문장 하나와 짧은 예시 하나만 남길게요."],
  ["신입생도 이해할 쉬운 존댓말로 해 줘.", "전문 용어 대신 ‘비워 주세요’처럼 행동을 말할게요."],
  ["출처는 확인된 것만 적어 줘.", "확인하지 않은 수치와 링크는 넣지 않을게요."],
  ["이제 발표 흐름과 시간 배분만 남았네.", "네, 여섯 장이 자연스럽게 이어지는지 보고 5분을 나눠 보면 돼요."],
];

const tokens = (s: string) => Math.ceil(Array.from(s).length * 0.8);
export const history = turns.map((_, i) => tokens(turns.slice(0, i + 1).flat().join("\n")));

// Only compare context costs. New questions and answers common to both paths cancel.
export function estimate(previous: number, values: string[]) {
  const rounds = 3;
  const keep = rounds * previous;
  const summary = tokens(titles.map((t, i) => t + ": " + values[i].trim()).join("\n"));
  const move = previous + tokens(request) + summary + rounds * tokens(compose(values));
  return { rounds, keep, move, suggest: keep > move };
}

export function recommend(task: string) {
  if (/긴\s*(첨부|문서|자료|논문|보고서|글)|여러\s*(파일|문서|자료)|장문|대용량|논문 전체/i.test(task))
    return ["긴 문서용 모델", "자료의 앞뒤 내용과 근거를 함께 읽어야 해요."];
  if (/계산|수식|분석|비교|검토|구성|계획|배분|흐름|설계|추론|코드|일정|조건/.test(task))
    return ["추론에 강한 모델", "여러 조건을 맞추고 순서가 알맞은지 따져야 해요."];
  return ["빠른 모델", "맞춤법이나 문구처럼 짧은 작업부터 시작하기 좋아요."];
}
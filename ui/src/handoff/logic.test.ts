import { expect, it } from "vitest";
import labels from "./model_labels.json";
import { comparison, modelNames, compose, estimate, history, parse, recommend, sample, turns } from "./logic";

it("12회 동안 다시 읽는 양이 매번 증가한다", () => {
  expect(turns).toHaveLength(12);
  history.forEach((n, i) => expect(n).toBeGreaterThan(history[i-1] ?? 0));
});

it("실제 전체 답변 12개로 재입력량과 요약 비용을 계산한다", () => {
  for (const [, answer] of turns) {
    expect([...answer].length).toBeGreaterThanOrEqual(400);
    expect([...answer].length).toBeLessThanOrEqual(700);
  }
  expect(estimate(0, sample)).toMatchObject({ keep: 0, move: 701, percent: 0, suggest: false });
  expect(estimate(12, sample)).toEqual({
    rounds: 3, previous: 4850, keep: 14550, move: 5551, percent: 62, suggest: true,
  });
  expect(estimate(12, [...sample.slice(0,3), "가".repeat(3000)]).suggest).toBe(false);
});

it("8회부터 반올림 전 절감률 30% 이상일 때만 제안한다", () => {
  expect(comparison(7, 1000, 100).suggest).toBe(false);
  expect(comparison(8, 1000, 701)).toEqual({ percent: 30, suggest: false });
  expect(comparison(8, 1000, 700).suggest).toBe(true);
  expect(comparison(9, 1000, 699).suggest).toBe(true);
  expect(comparison(10, 0, 0).suggest).toBe(false);
  expect(estimate(7, sample).suggest).toBe(false);
  expect(estimate(8, sample).suggest).toBe(true);
});

it("서비스와 유형에 맞는 이름을 사용한다", () => {
  for (const [task, kind] of [["문장 교정", "fast"], ["검토", "reasoning"], ["긴 문서", "long"]]) {
    const names = modelNames(recommend(task)[0], new Date(2026, 11, 23));
    for (const platform of ["chatgpt", "claude"] as const) {
      expect(names[platform]).toBeTruthy();
      expect(names[platform]).toBe(labels.find(r => r.kind === kind && r.platform === platform)?.displayName);
    }
  }
});

it("서비스 이름은 엔진과 같이 확인일 이후 30일까지만 표시한다", () => {
  const model = "빠른 모델";
  for (const day of [new Date(2026, 11, 22), new Date(2027, 0, 23)]) {
    expect(modelNames(model, day)).toEqual({chatgpt:model, claude:model});
  }
  expect(modelNames(model, new Date(2027, 0, 22)).chatgpt).toBe(
    labels.find(r => r.platform === "chatgpt" && r.kind === "fast")?.displayName);
});

it("네 줄을 읽고 수정한 내용을 새 대화 글에 반영한다", () => {
  const text = "**목표:** 발표\r\n정한 것: 6장\r\n지킬 조건： 5분\r\n남은 일: 검토";
  const result = parse(text);
  expect(result).toEqual({ values: ["발표", "6장", "5분", "검토"] });
  const values = (result as { values: string[] }).values;
  values[3] = "분량 조정";
  expect(compose(values)).toContain("남은 일: 분량 조정");
  expect(parse(text.replace("검토", ""))).toBeNull();     // 값이 비면 채우지 않는다
  expect(parse(text.replace("목표", "남은 일"))).toBeNull(); // 제목이 하나 빠지면 형식 안내
});

it("번호·굵은 글씨·앞뒤 인사말이 섞여도 네 칸을 채운다", () => {
  const messy = [
    "안녕하세요! 요청하신 내용을 정리했어요.",
    "",
    "1. **목표**: 발표 자료 만들기",
    "2. 정한 것: 6장 구성",
    "3. 지킬 조건： 5분",
    "4. 남은 일: 장별 시간 배분",
    "",
    "도움이 되었길 바라요 :)",
  ].join("\n");
  expect(parse(messy)).toEqual({ values: ["발표 자료 만들기", "6장 구성", "5분", "장별 시간 배분"] });
  // 순서가 뒤바뀌어도 제목으로 맞춘다.
  expect(parse("남은 일: 검토\n지킬 조건: 5분\n정한 것: 6장\n목표: 발표"))
    .toEqual({ values: ["발표", "6장", "5분", "검토"] });
});

it("어느 칸인지 헷갈리면 추측하지 않고 확인을 요청한다", () => {
  // 값이 다음 줄로 넘어가 어느 칸에 붙는지 애매하다.
  expect(parse("목표: 신입생에게\n분리배출 소개\n정한 것: 6장\n지킬 조건: 5분\n남은 일: 검토"))
    .toEqual({ ambiguous: true });
  // 같은 제목이 두 번 — 어느 값을 쓸지 알 수 없다.
  expect(parse("목표: 발표\n목표: 세미나\n정한 것: 6장\n지킬 조건: 5분\n남은 일: 검토"))
    .toEqual({ ambiguous: true });
});

it("남은 일에 따라 추천을 바꾼다", () => {
  expect(recommend("문장 다듬기")[0]).toBe("빠른 모델");
  expect(recommend(sample[3])[0]).toBe("추론에 강한 모델");
  expect(recommend("긴 논문 검토")[0]).toBe("긴 문서용 모델");
});

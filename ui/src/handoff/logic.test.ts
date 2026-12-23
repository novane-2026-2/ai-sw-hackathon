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
  const values = parse(text)!;
  expect(values).toEqual(["발표", "6장", "5분", "검토"]);
  values[3] = "분량 조정";
  expect(compose(values)).toContain("남은 일: 분량 조정");
  expect(parse(text.replace("검토", ""))).toBeNull();
  expect(parse(text.replace("목표", "남은 일"))).toBeNull();
});

it("남은 일에 따라 추천을 바꾼다", () => {
  expect(recommend("문장 다듬기")[0]).toBe("빠른 모델");
  expect(recommend(sample[3])[0]).toBe("추론에 강한 모델");
  expect(recommend("긴 논문 검토")[0]).toBe("긴 문서용 모델");
});

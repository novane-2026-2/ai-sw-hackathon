import { expect, it } from "vitest";
import { compose, estimate, history, parse, recommend, sample, turns } from "./logic";

it("12회 동안 다시 읽는 양이 매번 증가한다", () => {
  expect(turns).toHaveLength(12);
  history.forEach((n, i) => expect(n).toBeGreaterThan(history[i-1] ?? 0));
});

it("정리 요청·이전 대화·요약 출력·새 입력을 포함하고 손익분기점을 넘을 때만 제안한다", () => {
  expect(estimate(0, sample)).toEqual({ rounds: 3, keep: 0, move: 701, suggest: false });
  expect(estimate(350, sample).suggest).toBe(false);
  expect(estimate(351, sample).suggest).toBe(true);
  expect(estimate(history[11], sample)).toEqual({ rounds: 3, keep: 1452, move: 1185, suggest: true });
  expect(estimate(484, [...sample.slice(0,3), "가".repeat(500)]).suggest).toBe(false);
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
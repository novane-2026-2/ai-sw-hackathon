import { expect, it } from "vitest";
import { compareUsage, estimateHandoff, parseUsage, tokenNumber } from "./usage";

it("전체에서 대화만 빼고 인수인계 글을 한 번 더한다", () => {
  const input = parseUsage("Tokens: 591.5k / 1m (59%), Messages | 418.4k");
  expect(compareUsage(input, 1000)).toMatchObject({
    total: 591500, messages: 418400, after: 174100, difference: 417400, level: "recommend",
  });
  expect(compareUsage(input, null)).toMatchObject({ after: null, difference: null });
});

it("표, 쉼표, 대문자 단위와 남은 비율을 읽는다", () => {
  const input = parseUsage("Context window: 80% left (40K used / 200K)\n│ Messages │ 32,500 │");
  expect(compareUsage(input, 500)).toMatchObject({ percent: 20, messages: 32500, after: 8000 });
  expect(parseUsage("Context window: 25% left").percent).toBe(75);
  expect(tokenNumber("1.2M")).toBe(1200000);
});

it("Messages가 없으면 사용률로 권해도 절감량을 표시하지 않는다", () => {
  const input = parseUsage("Tokens: 750k / 1m (75%)\nMessages | 20%");
  expect(compareUsage(input, 50)).toMatchObject({ after: null, difference: null, level: "urgent" });
});

it.each([
  ["499999", "99999", "normal"], ["499999", "100000", "recommend"],
  ["500000", "", "recommend"], ["749999", "", "recommend"], ["750000", "", "urgent"],
])("사용량 %s, 대화 %s의 권장 단계를 구분한다", (total, messages, level) => {
  expect(compareUsage({ total, messages, capacity: "1m", percent: null }, null).level).toBe(level);
});

it("횟수나 대화 본문으로 토큰과 이사 시점을 판단하지 않는다", () => {
  expect(compareUsage(parseUsage("대화 12회\n" + "가".repeat(200000)), null))
    .toMatchObject({ total: null, messages: null, level: "unknown", difference: null });
});

it("대화가 0이면 증가량을 보존하고 모순되는 입력은 거부한다", () => {
  expect(compareUsage(parseUsage("Tokens: 500\nMessages | 0"), 100).difference).toBe(-100);
  expect(compareUsage(parseUsage("Tokens: 500\nMessages | 501"), 10)).toMatchObject({ invalid: true, after: null });
  for (const raw of ["-1", "3.5", "1,23", "NaN", ""]) expect(tokenNumber(raw)).toBeNull();
});

it.each(["\n", "\r\n"])("줄바꿈으로 분리된 Messages에서 토큰만 읽는다 (%j)", newline => {
  const raw = ["Tokens: 323.4k / 1m (32%)", "Messages", "150.8k", "15.1%"].join(newline);
  expect(compareUsage(parseUsage(raw), 1000)).toMatchObject({
    total: 323400, messages: 150800, after: 173600, difference: 149800, level: "recommend",
  });
  expect(parseUsage("Messages" + newline + "15.1%").messages).toBe("");
});

it("인수인계 글만 공백과 줄바꿈을 포함해 추정한다", () => {
  expect(estimateHandoff("  \n")).toBeNull();
  const estimate = estimateHandoff("가 👻\n나");
  expect(estimate).toBe(4);
  expect(compareUsage(parseUsage(""), estimate)).toMatchObject({
    total: null, messages: null, after: null, difference: null, level: "unknown",
  });
  expect(compareUsage(parseUsage("Tokens: 323.4k / 1m (32%)"), estimate).difference).toBeNull();
});

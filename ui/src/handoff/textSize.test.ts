import { afterEach, expect, it, vi } from "vitest";
import { loadSize, saveSize, sizes } from "./textSize";

afterEach(() => vi.unstubAllGlobals());

it("이사 창의 글씨 크기만 저장하고 다섯 단계로 복원한다", () => {
  const values = new Map([["other", "130"]]);
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  expect(loadSize()).toBe(100);
  expect(sizes).toEqual([90, 100, 115, 130, 150]);
  for (const size of sizes) {
    saveSize(size);
    expect(loadSize()).toBe(size);
  }
  expect(values.get("other")).toBe("130");
  saveSize(999);
  expect(loadSize()).toBe(100);
});

it("저장소 접근 권한이 없어도 기본값을 쓰고 저장 오류를 처리한다", () => {
  vi.stubGlobal("window", { get localStorage() { throw Error("blocked"); } });
  expect(loadSize()).toBe(100);
  expect(() => saveSize(130)).not.toThrow();
});
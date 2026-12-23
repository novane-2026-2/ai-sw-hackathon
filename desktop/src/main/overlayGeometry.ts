// 유령 창 위치 계산(순수 함수, 테스트 가능). 좌표는 Electron 의 DIP(배율 적용 후) 단위다.
export type Rect = { x: number; y: number; width: number; height: number }
export type Point = { x: number; y: number }

/** 창이 작업 영역(작업 표시줄 제외) 밖으로 나가지 않게 한다. 창이 영역보다 크면 왼쪽·위를 맞춘다. */
export function clampToArea(win: Rect, area: Rect): Point {
  const maxX = area.x + Math.max(0, area.width - win.width)
  const maxY = area.y + Math.max(0, area.height - win.height)
  return {
    x: Math.round(Math.min(Math.max(win.x, area.x), maxX)),
    y: Math.round(Math.min(Math.max(win.y, area.y), maxY)),
  }
}

/** 드래그: 시작할 때 커서와 창 왼쪽 위의 차이를 유지하며 커서를 따라간다. */
export function dragPosition(startCursor: Point, startWin: Point, cursor: Point): Point {
  return { x: startWin.x + (cursor.x - startCursor.x), y: startWin.y + (cursor.y - startCursor.y) }
}

/** 처음 위치: 주 모니터 작업 영역의 오른쪽 아래. */
export function initialPosition(area: Rect, size: { width: number; height: number }, margin = 24): Point {
  return clampToArea({ x: area.x + area.width - size.width - margin, y: area.y + area.height - size.height - margin, ...size }, area)
}

/** 유령 그림 크기(정사각형). */
export const SPRITE = 128

export function isPoint(v: unknown): v is Point {
  return !!v && typeof v === 'object' && Number.isFinite((v as Point).x) && Number.isFinite((v as Point).y)
}

/** 유령 "중심"을 작업 영역 안으로 맞춘다 — 128px 그림이 완전히 화면 안에 있게(창이 아니라 유령 기준). */
export function clampSpritePoint(point: Point, area: Rect, size = SPRITE): Point {
  const half = size / 2
  return {
    x: Math.round(Math.min(Math.max(point.x, area.x + half), area.x + Math.max(half, area.width - half))),
    y: Math.round(Math.min(Math.max(point.y, area.y + half), area.y + Math.max(half, area.height - half))),
  }
}

/** 처음/기본 유령 위치: 작업 영역 오른쪽 아래. */
export function spriteHome(area: Rect, size = SPRITE, margin = 24): Point {
  return clampSpritePoint(
    { x: area.x + area.width - size / 2 - margin, y: area.y + area.height - size / 2 - margin }, area, size)
}

/** 창 크기를 최소 크기와 작업 영역 사이로 맞춘다. 화면이 최소보다 작으면 화면을 넘지 않게 화면을 우선한다. */
export function clampSize(size: { width: number; height: number }, area: Rect,
                         min: { width: number; height: number }): { width: number; height: number } {
  const fit = (want: number, lo: number, max: number) =>
    Math.round(Math.min(Math.max(Number.isFinite(want) ? want : lo, Math.min(lo, max)), Math.max(1, max)))
  return { width: fit(size.width, min.width, area.width), height: fit(size.height, min.height, area.height) }
}

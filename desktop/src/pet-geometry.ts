/** Coordinates are display-independent pixels, including negative monitor origins. */
export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
const clamp = (n: number, lo: number, hi: number) =>
  Math.round(Math.min(Math.max(n, lo), Math.max(lo, hi)));

export function home(area: Rect): Point {
  return { x: area.x + area.width - 136, y: area.y + area.height - 118 };
}

export function layout(area: Rect, input: Point) {
  const width = Math.min(396, area.width);
  const height = Math.min(640, area.height);
  const center = {
    x: clamp(input.x, area.x + 64, area.x + area.width - 64),
    y: clamp(input.y, area.y + 64, area.y + area.height - 76),
  };
  // The anchor is the centre of the sprite, NOT the top left of the panel.
  const bounds = {
    x: clamp(center.x - width / 2, area.x, area.x + area.width - width),
    y: clamp(center.y - height + 76, area.y, area.y + area.height - height),
    width, height,
  };
  return { center, bounds, offset: { x: center.x - bounds.x, y: center.y - bounds.y } };
}

export function point(value: unknown): value is Point {
  if (!value || typeof value !== "object") return false;
  const p = value as Point;
  return Number.isSafeInteger(p.x) && Number.isSafeInteger(p.y)
    && Math.abs(p.x) <= 100000 && Math.abs(p.y) <= 100000;
}

export function regions(value: unknown, bounds: Rect): Rect[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 2) return null;
  if (!value.every((r: Rect) => point(r) && [r.width, r.height].every(Number.isSafeInteger)
    && r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0
    && r.x + r.width <= bounds.width && r.y + r.height <= bounds.height)) return null;
  return value.map(({ x, y, width, height }) => ({ x, y, width, height }));
}

export function contains(rect: Rect, p: Point) {
  return p.x >= rect.x && p.y >= rect.y && p.x < rect.x + rect.width && p.y < rect.y + rect.height;
}

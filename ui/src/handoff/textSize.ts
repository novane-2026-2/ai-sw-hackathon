export const sizes = [90, 100, 115, 130, 150];
const key = "ghost.handoff.fontPercent";

export function loadSize() {
  try {
    const value = Number(window.localStorage.getItem(key));
    if (sizes.includes(value)) return value;
  } catch {
    // Storage can be blocked for an isolated file window.
  }
  return 100;
}

export function saveSize(value: number) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // The selected size still works for this session.
  }
}
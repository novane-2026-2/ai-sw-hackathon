import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SPRITE, clampSpritePoint, spriteHome, isPoint, type Rect } from '../src/main/overlayGeometry'

// 기준은 창이 아니라 유령(128px 그림). 그림만 작업 영역 안에 있으면 어디든 갈 수 있다.
const inside = (p: { x: number; y: number }, area: Rect) =>
  p.x - SPRITE / 2 >= area.x && p.x + SPRITE / 2 <= area.x + area.width &&
  p.y - SPRITE / 2 >= area.y && p.y + SPRITE / 2 <= area.y + area.height

test('ghost sprite reaches every corner, mid edges and centre of its monitor', () => {
  // 작은 노트북 100% / 125% / 150% 배율(작업 영역 DIP), 그리고 음수 원점 모니터.
  const areas: Rect[] = [
    { x: 0, y: 0, width: 1366, height: 728 },     // 100%
    { x: 0, y: 0, width: 1093, height: 582 },     // 125%
    { x: 0, y: 0, width: 911, height: 485 },      // 150%
    { x: -1920, y: -200, width: 1920, height: 1040 }, // 왼쪽 두 번째 모니터(음수 원점)
  ]
  for (const area of areas) {
    const mids = [
      { x: area.x, y: area.y },                                    // 왼쪽 위 밖
      { x: area.x + area.width, y: area.y },                       // 오른쪽 위 밖
      { x: area.x, y: area.y + area.height },                      // 왼쪽 아래 밖
      { x: area.x + area.width, y: area.y + area.height },         // 오른쪽 아래 밖
      { x: area.x + area.width / 2, y: area.y },                   // 위 중간
      { x: area.x + area.width / 2, y: area.y + area.height },     // 아래 중간
      { x: area.x + area.width / 2, y: area.y + area.height / 2 }, // 가운데
    ]
    for (const m of mids) {
      const p = clampSpritePoint(m, area)
      assert.ok(inside(p, area), `clamped sprite must stay fully on ${area.width}x${area.height}`)
    }
    assert.ok(inside(spriteHome(area), area))
  }
})

test('screen smaller than the sprite keeps its top-left visible, never off to nowhere', () => {
  const tiny: Rect = { x: 0, y: 0, width: 80, height: 80 } // 그림(128)보다 작은 화면
  const p = clampSpritePoint({ x: 0, y: 0 }, tiny)
  assert.deepEqual(p, { x: 64, y: 64 })                    // 왼쪽 위를 화면에 붙인다(중심=64)
  assert.ok(isPoint({ x: 1, y: 2 }) && !isPoint({ x: '1', y: 2 }) && !isPoint(null))
})

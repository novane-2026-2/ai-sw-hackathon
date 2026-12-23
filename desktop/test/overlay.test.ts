import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { clampToArea, dragPosition, initialPosition } from '../src/main/overlayGeometry'
import { crc32, trayPng } from '../src/main/trayIcon'

const primary = { x: 0, y: 0, width: 1920, height: 1040 }
const left = { x: -1280, y: 200, width: 1280, height: 984 } // 왼쪽 보조 모니터(음수 좌표)

test('창은 작업 영역 밖으로 나가지 않는다(오른쪽·아래·왼쪽·위)', () => {
  const size = { width: 360, height: 520 }
  assert.deepEqual(clampToArea({ x: 1800, y: 900, ...size }, primary), { x: 1560, y: 520 })
  assert.deepEqual(clampToArea({ x: -50, y: -30, ...size }, primary), { x: 0, y: 0 })
  assert.deepEqual(clampToArea({ x: 100.6, y: 200.4, ...size }, primary), { x: 101, y: 200 })
})

test('음수 좌표의 보조 모니터에서도 그 모니터 영역 안으로 맞춘다', () => {
  const size = { width: 360, height: 520 }
  assert.deepEqual(clampToArea({ x: -1400, y: 100, ...size }, left), { x: -1280, y: 200 })
  assert.deepEqual(clampToArea({ x: -100, y: 1000, ...size }, left), { x: -360, y: 664 })
})

test('작업 영역보다 큰 창은 왼쪽·위에 맞춘다', () => {
  assert.deepEqual(clampToArea({ x: 50, y: 50, width: 3000, height: 2000 }, primary), { x: 0, y: 0 })
})

test('드래그는 커서와 창의 처음 간격을 유지한다', () => {
  assert.deepEqual(dragPosition({ x: 100, y: 100 }, { x: 80, y: 90 }, { x: 150, y: 70 }), { x: 130, y: 60 })
})

test('처음 위치는 오른쪽 아래', () => {
  assert.deepEqual(initialPosition(primary, { width: 360, height: 520 }), { x: 1536, y: 496 })
})

test('트레이 아이콘은 올바른 16x16 RGBA PNG 이고 일시정지 아이콘과 다르다', () => {
  const png = trayPng(false)
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(png.toString('ascii', 12, 16), 'IHDR')
  assert.equal(png.readUInt32BE(16), 16)
  assert.equal(png.readUInt32BE(20), 16)
  const ihdrCrc = png.readUInt32BE(29)
  assert.equal(ihdrCrc, crc32(png.subarray(12, 29)))
  const idatLen = png.readUInt32BE(33)
  const raw = inflateSync(png.subarray(41, 41 + idatLen))
  assert.equal(raw.length, 16 * (1 + 16 * 4))
  assert.notDeepEqual(trayPng(true), png)
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926) // 표준 CRC-32 확인값
})

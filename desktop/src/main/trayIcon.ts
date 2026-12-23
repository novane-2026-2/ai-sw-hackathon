// 트레이 아이콘(16x16 RGBA PNG)을 코드로 만든다. 바이너리 자원 파일을 두지 않기 위해서다.
import { deflateSync } from 'node:zlib'

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

// 흰 몸 + 남색 윤곽·눈. 일시정지면 회색.
const GLYPH = [
  '................',
  '.....######.....',
  '....#++++++#....',
  '...#++++++++#...',
  '..#++++++++++#..',
  '..#++##++##++#..',
  '..#++##++##++#..',
  '..#++++++++++#..',
  '..#++++++++++#..',
  '..#++++++++++#..',
  '..#++++++++++#..',
  '..#++++++++++#..',
  '..#+#++#++#+#...',
  '..##.##.##.##...',
  '................',
  '................',
]

export function trayPng(paused: boolean): Buffer {
  const size = 16
  const raw = Buffer.alloc(size * (1 + size * 4))
  const line = paused ? [0x88, 0x8c, 0x99] : [0x1d, 0x24, 0x45]
  const fill = paused ? [0xd8, 0xda, 0xe0] : [0xff, 0xff, 0xff]
  for (let y = 0; y < size; y++) {
    const row = GLYPH[y] ?? ''
    raw[y * (1 + size * 4)] = 0 // 필터 없음
    for (let x = 0; x < size; x++) {
      const ch = row[x]
      const o = y * (1 + size * 4) + 1 + x * 4
      const rgb = ch === '#' ? line : ch === '+' ? fill : null
      raw[o] = rgb?.[0] ?? 0
      raw[o + 1] = rgb?.[1] ?? 0
      raw[o + 2] = rgb?.[2] ?? 0
      raw[o + 3] = rgb ? 0xff : 0
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// Generates placeholder PWA icons (a coconut on a maroon tile) with no image dependencies.
// Run: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const MAROON = [107, 42, 31]
const SHELL = [139, 90, 43]
const SHELL_DARK = [94, 58, 26]
const EYE = [50, 28, 12]
const CREAM = [251, 247, 242]

function crc32(buf) {
  let c, crc = 0xffffffff
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 3 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x / size, y / size)
      const o = y * (size * 3 + 1) + 1 + x * 3
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// scale < 1 shrinks the coconut so it stays inside the maskable safe zone
function coconut(scale) {
  return (u, v) => {
    const x = (u - 0.5) / scale, y = (v - 0.5) / scale
    const d = Math.hypot(x, y * 1.08)
    const eyes = [[-0.1, -0.12], [0.1, -0.12], [0, 0.04]]
    if (d < 0.36) {
      if (eyes.some(([ex, ey]) => Math.hypot(x - ex, y - ey) < 0.045)) return EYE
      if (d > 0.33) return SHELL_DARK
      // simple highlight
      return Math.hypot(x + 0.14, y + 0.16) < 0.08 ? [168, 118, 66] : SHELL
    }
    if (d < 0.385) return CREAM
    return MAROON
  }
}

const out = 'public/'
writeFileSync(out + 'pwa-192.png', png(192, coconut(1)))
writeFileSync(out + 'pwa-512.png', png(512, coconut(1)))
writeFileSync(out + 'pwa-maskable-512.png', png(512, coconut(0.72)))
writeFileSync(out + 'apple-touch-icon.png', png(180, coconut(0.85)))
console.log('icons written')

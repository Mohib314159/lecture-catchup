// Generates icon16/48/128.png (rounded square #8B9CF7 with a dark play triangle). Run: node icons/gen.mjs
// The store copy has them in purple, with a 300 px one for the listing: node icons/gen.mjs store <folder>
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STORE = process.argv[2] === 'store';
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
};

function png(size) {
  const SS = 4; // supersampling
  const [bg, fg] = STORE ? [[0xbb, 0x91, 0xff], [0x12, 0x0c, 0x1c]] : [[0x8b, 0x9c, 0xf7], [0x11, 0x13, 0x18]];
  const r = size * 0.22;
  const tri = [[0.38, 0.28], [0.38, 0.72], [0.72, 0.5]].map(([x, y]) => [x * size, y * size]);
  const sign = (p, a, b) => (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
  const inTri = (p) => {
    const d1 = sign(p, tri[0], tri[1]), d2 = sign(p, tri[1], tri[2]), d3 = sign(p, tri[2], tri[0]);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  const inRound = (x, y) => {
    const cx = Math.min(Math.max(x, r), size - r), cy = Math.min(Math.max(y, r), size - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let a = 0, t = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const p = [x + (sx + 0.5) / SS, y + (sy + 0.5) / SS];
        if (inRound(p[0], p[1])) { a++; if (inTri(p)) t++; }
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const n = SS * SS;
      const mix = a ? t / a : 0;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(bg[i] * (1 - mix) + fg[i] * mix);
      raw[o + 3] = Math.round((a / n) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const dir = STORE ? process.argv[3] : dirname(fileURLToPath(import.meta.url));
for (const s of [16, 48, 128]) writeFileSync(join(dir, `icon${s}.png`), png(s));
if (STORE && process.argv[4]) writeFileSync(process.argv[4], png(300));
console.log('icons written');

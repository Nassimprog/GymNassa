// One-off generator for the PWA app icons: a dumbbell mark (Push/ember accent)
// on the app's dark background. No image deps available offline, so this
// draws directly into an RGBA buffer and hand-encodes a PNG via zlib.
// Re-run with `node scripts/generate-icons.mjs` if the mark needs to change.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const BG = [0x0e, 0x11, 0x16, 255];
const FG = [0xe4, 0x57, 0x2e, 255];

function inRoundRect(x, y, x0, y0, x1, y1) {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

function inCircle(x, y, cx, cy, r) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// Dumbbell silhouette, coordinates as fractions of the icon size.
// `pad` shrinks the design toward the center (used for the maskable safe zone).
function isForeground(px, py, size, pad) {
  const f = (v) => 0.5 + (v - 0.5) * pad;
  const x = px / size;
  const y = py / size;

  const barY0 = f(0.44);
  const barY1 = f(0.56);
  const barX0 = f(0.3);
  const barX1 = f(0.7);
  if (inRoundRect(x, y, barX0, barY0, barX1, barY1)) return true;

  const plateR = 0.16 * pad;
  const collarR = 0.08 * pad;
  for (const cx of [f(0.22), f(0.78)]) {
    if (inCircle(x, y, cx, f(0.5), plateR)) return true;
    if (inCircle(x, y, cx, f(0.5), collarR + 0.02)) return true; // collar bulge, same color
  }
  return false;
}

function renderPNG(size, pad) {
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const i = (py * size + px) * 4;
      const color = isForeground(px, py, size, pad) ? FG : BG;
      buf[i] = color[0];
      buf[i + 1] = color[1];
      buf[i + 2] = color[2];
      buf[i + 3] = color[3];
    }
  }
  return encodePNG(buf, size, size);
}

// --- minimal PNG encoder (8-bit RGBA, filter type 0 per scanline) ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(rgba, width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type RGBA
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;
  const ihdr = chunk('IHDR', ihdrData);

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = chunk('IDAT', deflateSync(raw, { level: 9 }));
  const iend = chunk('IEND', Buffer.alloc(0));

  return Buffer.concat([sig, ihdr, idat, iend]);
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', renderPNG(192, 1));
writeFileSync('public/icons/icon-512.png', renderPNG(512, 1));
writeFileSync('public/icons/icon-maskable-512.png', renderPNG(512, 0.8));
console.log('Generated public/icons/icon-192.png, icon-512.png, icon-maskable-512.png');

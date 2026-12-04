import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

// Generates a crisp 256x256 PNG and valid Windows ICO (PNG-embedded) with zero native deps
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconPng(size = 256) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const r = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const p = rowOff + 1 + x * 4;
      // Rounded square mask
      const dx = Math.max(r - x, 0, x - (size - 1 - r));
      const dy = Math.max(r - y, 0, y - (size - 1 - r));
      const dist = Math.hypot(dx, dy);
      if (dist > r + 0.5) {
        raw[p] = raw[p + 1] = raw[p + 2] = raw[p + 3] = 0;
        continue;
      }
      const alpha = dist > r - 0.5 ? Math.round((r + 0.5 - dist) * 255) : 255;

      // Smooth blue -> emerald diagonal gradient
      const t = (x + y) / (2 * size);
      let R = Math.round(30 + t * (16 - 30));
      let G = Math.round(96 + t * (185 - 96));
      let B = Math.round(235 + t * (129 - 235));

      // Draw 3 clean dock module bars + glowing status dots inside
      const nx = x / size;
      const ny = y / size;
      const inBar1 = nx >= 0.22 && nx <= 0.78 && ny >= 0.24 && ny <= 0.36;
      const inBar2 = nx >= 0.22 && nx <= 0.78 && ny >= 0.44 && ny <= 0.56;
      const inBar3 = nx >= 0.22 && nx <= 0.78 && ny >= 0.64 && ny <= 0.76;
      const inDot1 = Math.hypot(nx - 0.30, ny - 0.30) < 0.032;
      const inDot2 = Math.hypot(nx - 0.30, ny - 0.50) < 0.032;
      const inDot3 = Math.hypot(nx - 0.30, ny - 0.70) < 0.032;

      if (inBar1 || inBar2 || inBar3) {
        R = 248; G = 250; B = 252;
        if (inDot1) { R = 16; G = 185; B = 129; }
        if (inDot2) { R = 59; G = 130; B = 246; }
        if (inDot3) { R = 245; G = 158; B = 11; }
      }

      raw[p] = R;
      raw[p + 1] = G;
      raw[p + 2] = B;
      raw[p + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function pngToIco(pngBuf) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(1, 4); // 1 image

  const entry = Buffer.alloc(16);
  entry[0] = 0; // 256px
  entry[1] = 0; // 256px
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(22, 12); // offset = 6 + 16

  return Buffer.concat([header, entry, pngBuf]);
}

const outDir = path.resolve('build');
await fs.mkdir(outDir, { recursive: true });
const png = renderIconPng(256);
await fs.writeFile(path.join(outDir, 'icon.png'), png);
await fs.writeFile(path.join(outDir, 'icon.ico'), pngToIco(png));
console.log('Generated build/icon.png and build/icon.ico');

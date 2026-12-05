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

function roundedRectAlpha(x, y, x0, y0, w, h, r) {
  const cx = Math.max(x0 + r - x, 0, x - (x0 + w - r));
  const cy = Math.max(y0 + r - y, 0, y - (y0 + h - r));
  const d = Math.hypot(cx, cy) - r;
  return Math.max(0, Math.min(1, 0.5 - d));
}

function renderIconPng(size = 256) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const s = size / 40;

  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const p = rowOff + 1 + x * 4;
      const px = x + 0.5;
      const py = y + 0.5;
      const mask = roundedRectAlpha(px, py, 0, 0, size, size, 11 * s);
      if (mask <= 0) {
        raw[p] = raw[p + 1] = raw[p + 2] = raw[p + 3] = 0;
        continue;
      }

      // Obsidian Titanium vertical gradient (#23252C -> #09090B)
      const t = py / size;
      let R = 35 + t * (9 - 35);
      let G = 37 + t * (9 - 37);
      let B = 44 + t * (11 - 44);

      // Subtle inner top-to-bottom specular rim
      const inner = roundedRectAlpha(px, py, 1.5 * s, 1.5 * s, size - 3 * s, size - 3 * s, 9.5 * s);
      const rim = Math.max(0, mask - inner) * (0.22 * (1 - t) + 0.04 * t);
      R = R + (255 - R) * rim;
      G = G + (255 - G) * rim;
      B = B + (255 - B) * rim;

      // Crisp geometric Bento modules + Dock bar (matching BrandLogo.tsx)
      const fg = Math.max(
        roundedRectAlpha(px, py, 9 * s, 9 * s, 10 * s, 14 * s, 3 * s),
        roundedRectAlpha(px, py, 21 * s, 9 * s, 10 * s, 6 * s, 2.5 * s) * 0.92,
        roundedRectAlpha(px, py, 21 * s, 17 * s, 10 * s, 6 * s, 2.5 * s) * 0.46,
        roundedRectAlpha(px, py, 9 * s, 26.5 * s, 22 * s, 4.5 * s, 2.25 * s)
      );
      if (fg > 0) {
        R = R + (255 - R) * fg;
        G = G + (255 - G) * fg;
        B = B + (255 - B) * fg;
      }

      raw[p] = Math.round(R);
      raw[p + 1] = Math.round(G);
      raw[p + 2] = Math.round(B);
      raw[p + 3] = Math.round(mask * 255);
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

function pngsToIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const dir = [];
  for (const { size, buf } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += buf.length;
    dir.push(entry);
  }
  return Buffer.concat([header, ...dir, ...entries.map((e) => e.buf)]);
}

const outDir = path.resolve('build');
await fs.mkdir(outDir, { recursive: true });
const png256 = renderIconPng(256);
await fs.writeFile(path.join(outDir, 'icon.png'), png256);
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoEntries = icoSizes.map((s) => ({ size: s, buf: s === 256 ? png256 : renderIconPng(s) }));
await fs.writeFile(path.join(outDir, 'icon.ico'), pngsToIco(icoEntries));
console.log('Generated build/icon.png and multi-size build/icon.ico');

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { build } from 'esbuild';

mkdirSync('dist/icons', { recursive: true });

await build({
  entryPoints: ['src/presentation/background.ts', 'src/presentation/popup.tsx'],
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  outdir: 'dist',
  jsx: 'automatic',
  minify: true,
});

execFileSync(
  'npx',
  ['@tailwindcss/cli', '-i', 'src/presentation/styles.css', '-o', 'dist/popup.css', '--minify'],
  { stdio: 'inherit' }
);

for (const file of ['manifest.json', 'popup.html']) {
  cpSync(file, `dist/${file}`);
}

// Generate minimal PNG icons using built-in zlib.
function createPng(size) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };

  const raw = Buffer.alloc(size * (1 + size * 4));
  const half = size / 2;
  const rOuter = size * 0.44;
  const rInner = size * 0.18;
  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 4);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const dx = x - half + 0.5;
      const dy = y - half + 0.5;
      const dist = Math.hypot(dx, dy);
      const px = row + 1 + x * 4;
      if (dist <= rOuter) {
        const isRing = dist > rInner && dist < rOuter * 0.72;
        raw[px] = isRing ? 20 : 255;
        raw[px + 1] = isRing ? 40 : 210;
        raw[px + 2] = isRing ? 90 : 0;
        raw[px + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

writeFileSync('dist/icons/icon48.png', createPng(48));
writeFileSync('dist/icons/icon128.png', createPng(128));

// Genera los íconos PNG de Pip a partir de la misma grilla pixel art del widget.
//   build/icon.png   256×256 (instalador / .exe)
//   assets/icon.png  256×256 (ventana / notificaciones)
//   assets/tray.png  16×16 y assets/tray@2x.png 32×32 (bandeja)
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const GRID = ['..........bb....', '..........bb....', '.........a......', '........a.......', '.....oooooo.....', '...oooooooooo...', '..oowooooooooo..', '..owwooooooooo..', '.oooooooooooooo.', '.oooooooooooooo.', '.oooooooooooooo.', '.occoooooooocco.', '.oooooommoooooo.', '..dooooooooood..', '...dddddddddd...', '....ff....ff....'];
const P = { o: '#ff8a2a', w: '#ffc38a', a: '#c45a10', f: '#c45a10', d: '#e2701a', c: '#ff5c7a', m: '#141414', b: '#ffd166' };
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];

function petCells() {
  const cells = [];
  GRID.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.') cells.push([x, y, hex(P[ch])]); }));
  for (const ex of [4, 10]) for (const dx of [0, 1]) for (const dy of [0, 1]) cells.push([ex + dx, 9 + dy, hex('#141414')]);
  for (const ex of [5, 11]) cells.push([ex, 9, [255, 255, 255, 255]]);
  return cells;
}

function canvas(w, h) {
  const px = Buffer.alloc(w * h * 4);
  return {
    w, h, px,
    rect(x, y, rw, rh, c) {
      for (let j = Math.max(0, y); j < Math.min(h, y + rh); j++)
        for (let i = Math.max(0, x); i < Math.min(w, x + rw); i++) px.set(c, (j * w + i) * 4);
    },
  };
}

function drawPet(cv, scale, ox, oy) {
  for (const [x, y, c] of petCells()) cv.rect(ox + x * scale, oy + y * scale, scale, scale, c);
}

function roundedBg(cv, inset, r, c) {
  const { w, h } = cv;
  for (let y = inset; y < h - inset; y++) for (let x = inset; x < w - inset; x++) {
    const cx = Math.min(Math.max(x + 0.5, inset + r), w - inset - r), cy = Math.min(Math.max(y + 0.5, inset + r), h - inset - r);
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d <= r) {
      const a = Math.round(255 * Math.min(1, r - d + 0.5));
      cv.px.set([c[0], c[1], c[2], a], (y * w + x) * 4);
    }
  }
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(cv) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(cv.w, 0); ihdr.writeUInt32BE(cv.h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((cv.w * 4 + 1) * cv.h);
  for (let y = 0; y < cv.h; y++) cv.px.copy(raw, y * (cv.w * 4 + 1) + 1, y * cv.w * 4, (y + 1) * cv.w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function appIcon() {
  const cv = canvas(256, 256);
  roundedBg(cv, 8, 56, hex('#0a0a0a'));
  drawPet(cv, 12, 32, 36);
  return png(cv);
}
function trayIcon(scale) {
  const cv = canvas(16 * scale, 16 * scale);
  drawPet(cv, scale, 0, 0);
  return png(cv);
}

const root = path.join(__dirname, '..');
for (const d of ['build', 'assets']) fs.mkdirSync(path.join(root, d), { recursive: true });
const icon = appIcon();
fs.writeFileSync(path.join(root, 'build', 'icon.png'), icon);
fs.writeFileSync(path.join(root, 'assets', 'icon.png'), icon);
fs.writeFileSync(path.join(root, 'assets', 'tray.png'), trayIcon(1));
fs.writeFileSync(path.join(root, 'assets', 'tray@2x.png'), trayIcon(2));
console.log('Íconos generados en build/ y assets/');

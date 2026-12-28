// gen-icons.mjs — PWAアイコン生成(依存ゼロ・zlib自前PNG)
// 使い方: node tools/gen-icons.mjs   → icons/icon-{180,192,512}.png
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// --- 最小PNGエンコーダ ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const encodePng = (w, h, rgba) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8bit RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

// --- 簡易ラスタライザ(4x4 SSAA) ---
const S = 4;
const draw = (size, painter) => {
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const [cr, cg, cb, ca] = painter((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
          r += cr; g += cg; b += cb; a += ca;
        }
      }
      const n = S * S, i = (y * size + x) * 4;
      px[i] = r / n; px[i + 1] = g / n; px[i + 2] = b / n; px[i + 3] = a / n;
    }
  }
  return px;
};

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const inPoly = (x, y, pts) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const regular = (cx, cy, r, n, rot = -Math.PI / 2) =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos(rot + (2 * Math.PI * i) / n), cy + r * Math.sin(rot + (2 * Math.PI * i) / n)]);
const star = (cx, cy, rO, rI, n, rot = -Math.PI / 2) =>
  Array.from({ length: n * 2 }, (_, i) => {
    const r = i % 2 === 0 ? rO : rI;
    return [cx + r * Math.cos(rot + (Math.PI * i) / n), cy + r * Math.sin(rot + (Math.PI * i) / n)];
  });

// --- アイコンの絵: 深い青の丸角地 + ネオンの形たち ---
const BG0 = hex('#070b18'), BG1 = hex('#101a36');
const CYAN = hex('#3df5ff'), PINK = hex('#ff5ecf'), GOLD = hex('#ffd75e'), GREEN = hex('#4dffa6');

const cornerR = 0.18; // maskable安全域(中心80%)に全要素を収める
const painter = (x, y) => {
  // 背景: 丸角 + 縦グラデ
  const inRound = (x >= cornerR && x <= 1 - cornerR) || (y >= cornerR && y <= 1 - cornerR)
    || (x - cornerR) ** 2 + (y - cornerR) ** 2 <= cornerR ** 2
    || (x - (1 - cornerR)) ** 2 + (y - cornerR) ** 2 <= cornerR ** 2
    || (x - cornerR) ** 2 + (y - (1 - cornerR)) ** 2 <= cornerR ** 2
    || (x - (1 - cornerR)) ** 2 + (y - (1 - cornerR)) ** 2 <= cornerR ** 2;
  if (!inRound) return [0, 0, 0, 0];
  const t = y;
  let col = BG0.map((v, i) => v + (BG1[i] - v) * t);

  // 射程リング(中央のタワーのオーラ)
  const dC = Math.hypot(x - 0.5, y - 0.52);
  if (dC > 0.30 && dC < 0.315) col = col.map((v, i) => v * 0.6 + CYAN[i] * 0.4);

  // 敵: ピンク三角・金の円・緑の四角(パスを進む感じに配置)
  if (inPoly(x, y, regular(0.30, 0.30, 0.085, 3, -Math.PI / 2 + 0.5))) col = PINK;
  if (Math.hypot(x - 0.70, y - 0.30) < 0.062) col = GOLD;
  if (inPoly(x, y, regular(0.30, 0.72, 0.062, 4, Math.PI / 4))) col = GREEN;

  // 主役タワー: 中央の水色6角形 + 内側に小さい輝き
  if (inPoly(x, y, regular(0.5, 0.52, 0.155, 6))) col = CYAN;
  if (inPoly(x, y, star(0.5, 0.52, 0.095, 0.04, 5))) col = [240, 255, 255];

  return [...col.map((v) => Math.round(Math.min(255, Math.max(0, v)))), 255];
};

mkdirSync(join(ROOT, 'icons'), { recursive: true });
for (const size of [180, 192, 512]) {
  writeFileSync(join(ROOT, 'icons', `icon-${size}.png`), encodePng(size, size, draw(size, painter)));
  console.log(`icons/icon-${size}.png`);
}

// 生成图标：托盘 16/32、应用 256。零依赖，手写 PNG 编码。
//
// 为什么不用图形库：这个项目的卖点之一是「clone 下来就能跑，不用 npm install」。
// 为了一个图标引入 sharp/jimp（几十 MB 原生模块）完全不值。PNG 的容器格式很简单，
// zlib 是 Node 内置的，剩下就是一个 CRC32 表。
//
// 图案是「镜头」：一个环 + 中心点，对应 Lens。纯透明背景，深浅任务栏都能看清。
//
// 用法：node tools/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- PNG 编码 ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(w, h, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // no interlace

  // 每行前置一个 filter byte(0)
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- 绘制 ----------
const smoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * 画「镜头」标记。
 * @param size 边长
 * @param withPlate 是否画深色圆角底板（应用图标用）
 */
function drawMark(size, { withPlate = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  const px = 1 / size; // 一个像素对应的归一化长度，用于抗锯齿羽化
  const R = 0.40;      // 环外径
  const r = 0.255;     // 环内径
  const dot = 0.105;   // 中心点半径
  const plateR = 0.47; // 底板圆角半径（占半宽比例）

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x - c) / size;
      const ny = (y - c) / size;
      const d = Math.hypot(nx, ny);

      // 环：外边缘向内羽化，内边缘向外羽化
      const ring = smoothstep(R, R - px * 1.6, d) * smoothstep(r, r + px * 1.6, d);
      // 中心点
      const core = smoothstep(dot, dot - px * 1.4, d);

      let R_ = 0, G = 0, B = 0, A = 0;

      if (withPlate) {
        // 深色圆角底板：用超椭圆近似圆角方形
        const k = 4.2;
        const sq = Math.pow(Math.pow(Math.abs(nx) / plateR, k) + Math.pow(Math.abs(ny) / plateR, k), 1 / k);
        const plate = smoothstep(1, 1 - px * 1.6, sq);
        R_ = 0x0d; G = 0x15; B = 0x20; A = plate;
      }

      // 青色标记叠上去（在底板上用更亮的青，纯透明时用中亮青）
      const cyan = withPlate ? [0x5e, 0xe6, 0xf0] : [0x2d, 0xc4, 0xdc];
      const a = Math.max(ring, core);
      if (a > 0) {
        R_ = Math.round(R_ * (1 - a) + cyan[0] * a);
        G = Math.round(G * (1 - a) + cyan[1] * a);
        B = Math.round(B * (1 - a) + cyan[2] * a);
        A = Math.max(A, a);
      }

      const i = (y * size + x) * 4;
      buf[i] = R_;
      buf[i + 1] = G;
      buf[i + 2] = B;
      buf[i + 3] = Math.round(Math.min(1, A) * 255);
    }
  }
  return encodePNG(size, size, buf);
}

const OUTS = [
  ['assets/tray.png', 32, {}],
  ['assets/tray@2x.png', 64, {}],
  ['assets/icon.png', 256, { withPlate: true }],
  ['assets/icon-512.png', 512, { withPlate: true }],
];

fs.mkdirSync(path.join(ROOT, 'assets'), { recursive: true });
for (const [rel, size, opt] of OUTS) {
  const p = path.join(ROOT, rel);
  fs.writeFileSync(p, drawMark(size, opt));
  console.log(`wrote ${rel} (${size}x${size}, ${fs.statSync(p).size} bytes)`);
}

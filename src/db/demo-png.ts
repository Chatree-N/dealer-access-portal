import { deflateSync } from 'node:zlib';

/**
 * Dependency-free generator of handwriting-like demo signatures (transparent PNG, ~480x160).
 * Strokes are Catmull-Rom splines through hand-authored control points; the pen width follows a
 * pressure envelope and the result is rendered with 4x supersampling for anti-aliasing.
 * The same seed always yields the same image; different seeds pick/jitter different styles.
 */

const W = 480;
const H = 160;
const SS = 4; // supersampling factor
const INK = [30, 42, 74] as const; // dark navy

type Pt = [number, number];
interface Stroke {
  pts: Pt[];
  width?: number; // relative pen width (default 1)
}

// Authored in a 480x160 box (baseline slants upward to the right in most styles).
const STYLES: Stroke[][] = [
  // 0: loopy initial, wavy tail, long underline flourish
  [
    { pts: [[34, 118], [52, 86], [78, 36], [104, 30], [100, 60], [72, 92], [60, 118], [86, 124], [120, 96], [142, 62], [150, 96], [168, 112], [190, 78], [204, 58], [214, 92], [234, 110], [262, 70], [278, 56], [288, 92], [312, 106], [346, 84], [372, 70], [396, 80]] },
    { pts: [[60, 138], [150, 130], [260, 132], [350, 124], [420, 110]], width: 0.7 },
  ],
  // 1: tall letters, crossbar, closing loop and a dot
  [
    { pts: [[46, 124], [62, 60], [74, 24], [86, 60], [98, 124], [110, 92], [128, 60], [142, 70], [136, 106], [150, 118], [176, 96], [196, 60], [212, 64], [206, 100], [224, 118], [262, 92], [300, 70], [332, 78], [350, 100], [330, 120], [304, 100], [318, 66], [360, 44], [410, 52]] },
    { pts: [[58, 86], [90, 80], [112, 86]], width: 0.65 },
    { pts: [[236, 34], [241, 38], [245, 36]], width: 0.9 },
  ],
  // 2: compact name with cross-stroke and a slanted double underline
  [
    { pts: [[60, 112], [76, 82], [98, 50], [118, 48], [112, 82], [96, 116], [120, 118], [156, 84], [168, 70], [176, 98], [196, 108], [226, 80], [240, 64], [250, 98], [278, 110], [316, 86], [350, 74], [392, 82], [430, 64]] },
    { pts: [[30, 134], [180, 124], [330, 128], [440, 114]], width: 0.7 },
    { pts: [[130, 62], [160, 58], [190, 58]], width: 0.6 },
  ],
  // 3: big first loop, scribbled line, curled flourish
  [
    { pts: [[44, 100], [70, 50], [104, 20], [130, 40], [120, 84], [80, 120], [52, 112], [70, 86], [150, 70], [210, 64], [236, 84], [224, 112], [206, 96], [236, 60], [300, 56], [340, 76], [332, 104], [360, 112], [400, 88], [430, 70]] },
    { pts: [[330, 132], [380, 120], [430, 98], [452, 70], [440, 54], [426, 64], [436, 76]], width: 0.75 },
  ],
  // 4: quick angular signature with a dot and a long tick underline
  [
    { pts: [[50, 118], [70, 52], [92, 110], [112, 50], [134, 112], [158, 60], [176, 104], [206, 56], [230, 108], [262, 70], [300, 100], [340, 64], [372, 96], [408, 70]] },
    { pts: [[40, 136], [210, 126], [400, 110]], width: 0.65 },
    { pts: [[432, 38], [436, 42]], width: 1 },
  ],
];

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function catmullRom(p: Pt[], stepsPerSeg: number): Pt[] {
  const out: Pt[] = [];
  const g = (i: number) => p[Math.max(0, Math.min(p.length - 1, i))];
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2);
    for (let s = 0; s < stepsPerSeg; s++) {
      const t = s / stepsPerSeg;
      const t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(p[p.length - 1]);
  return out;
}

export function makeDemoSignaturePng(seed: string = 'demo'): Buffer {
  const h = hashSeed(seed);
  const rand = rng(h ^ 0x9e3779b9);
  const style = STYLES[h % STYLES.length];

  // Deterministic per-seed variation: scale, slant, rotation, offset, tiny point jitter
  const scale = 0.9 + rand() * 0.16;
  const slant = (rand() - 0.5) * 0.28;
  const rot = ((rand() - 0.5) * 6 * Math.PI) / 180;
  const dx = (rand() - 0.5) * 20;
  const dy = (rand() - 0.5) * 10;
  const cx = W / 2, cy = H / 2;

  const placed = style.map((s) => ({
    width: s.width ?? 1,
    pts: s.pts.map(([x, y]): Pt => {
      let px = x + (rand() - 0.5) * 4;
      let py = y + (rand() - 0.5) * 4;
      px = cx + (px - cx) * scale;
      py = cy + (py - cy) * scale;
      px += (cy - py) * slant;
      const rx = cx + (px - cx) * Math.cos(rot) - (py - cy) * Math.sin(rot);
      const ry = cy + (px - cx) * Math.sin(rot) + (py - cy) * Math.cos(rot);
      return [rx + dx, ry + dy];
    }),
  }));

  // Keep the drawing inside a 16px margin
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of placed) for (const [x, y] of s.pts) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const fit = Math.min(1, (W - 32) / (maxX - minX), (H - 32) / (maxY - minY));
  const bx = (minX + maxX) / 2, by = (minY + maxY) / 2;
  const fx = (x: number) => bx + (x - bx) * fit;
  const fy = (y: number) => by + (y - by) * fit;
  const shiftX = Math.max(16 - fx(minX), Math.min(0, W - 16 - fx(maxX)));
  const shiftY = Math.max(16 - fy(minY), Math.min(0, H - 16 - fy(maxY)));

  // Supersampled coverage buffer
  const SW = W * SS, SH = H * SS;
  const cov = new Uint8Array(SW * SH);
  const stamp = (x: number, y: number, r: number) => {
    const xs = x * SS, ys = y * SS, rs = r * SS;
    const x0 = Math.max(0, Math.floor(xs - rs)), x1 = Math.min(SW - 1, Math.ceil(xs + rs));
    const y0 = Math.max(0, Math.floor(ys - rs)), y1 = Math.min(SH - 1, Math.ceil(ys + rs));
    const r2 = rs * rs;
    for (let yy = y0; yy <= y1; yy++) {
      const dyy = yy + 0.5 - ys;
      for (let xx = x0; xx <= x1; xx++) {
        const dxx = xx + 0.5 - xs;
        if (dxx * dxx + dyy * dyy <= r2) cov[yy * SW + xx] = 1;
      }
    }
  };

  const phase = rand() * 6.28;
  for (const s of placed) {
    const pts = s.pts.map(([x, y]): Pt => [fx(x) + shiftX, fy(y) + shiftY]);
    const path = catmullRom(pts, 48);
    // Cumulative arc length for the pressure envelope
    const lens = [0];
    for (let i = 1; i < path.length; i++) {
      lens.push(lens[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    }
    const total = lens[lens.length - 1] || 1;
    const radiusAt = (len: number) => {
      const t = Math.min(1, Math.max(0, len / total));
      // thin at both ends, thickest in the middle, slight wobble
      const env = Math.pow(Math.sin(Math.PI * t), 0.6);
      const wobble = 1 + 0.14 * Math.sin(len / 11 + phase);
      return Math.max(0.6, (0.55 + 1.5 * env * wobble) * s.width);
    };
    for (let i = 1; i < path.length; i++) {
      const [x0, y0] = path[i - 1];
      const [x1, y1] = path[i];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.35));
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        stamp(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, radiusAt(lens[i - 1] + (lens[i] - lens[i - 1]) * f));
      }
    }
  }

  // Downsample to RGBA scanlines (filter byte 0 per row)
  const raw = Buffer.alloc((W * 4 + 1) * H);
  const denom = SS * SS;
  for (let y = 0; y < H; y++) {
    const row = y * (W * 4 + 1);
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let j = 0; j < SS; j++) {
        const base = (y * SS + j) * SW + x * SS;
        for (let i = 0; i < SS; i++) sum += cov[base + i];
      }
      const o = row + 1 + x * 4;
      raw[o] = INK[0];
      raw[o + 1] = INK[1];
      raw[o + 2] = INK[2];
      raw[o + 3] = Math.round((sum / denom) * 255);
    }
  }

  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

import { deflateSync } from 'node:zlib';

/** Builds a small valid PNG (240x80, black strokes on transparent) with no dependencies. */
export function makeDemoSignaturePng(): Buffer {
  const w = 240;
  const h = 80;
  const px = new Uint8Array(w * h); // 1 = ink
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + ((x1 - x0) * i) / steps);
      const y = Math.round(y0 + ((y1 - y0) * i) / steps);
      for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) px[(y + dy) * w + x + dx] = 1;
    }
  };
  const pts: [number, number][] = [
    [16, 52], [40, 18], [58, 60], [84, 20], [104, 56], [130, 30], [150, 54], [176, 26], [222, 48],
  ];
  for (let i = 1; i < pts.length; i++) line(...pts[i - 1], ...pts[i]);
  line(20, 66, 210, 62);

  // RGBA scanlines (filter byte 0)
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    for (let x = 0; x < w; x++) {
      if (px[y * w + x]) {
        raw[row + 1 + x * 4] = 0x1f;
        raw[row + 1 + x * 4 + 1] = 0x29;
        raw[row + 1 + x * 4 + 2] = 0x37;
        raw[row + 1 + x * 4 + 3] = 255;
      }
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
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

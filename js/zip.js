// Minimal "stored" (uncompressed) ZIP writer — photos are already compressed.
// Builds a Blob from parts so originals don't get copied into one huge buffer.

import { crc32 } from './util.js';

const enc = new TextEncoder();

function dosTime(ms) {
  const d = new Date(ms || Date.now());
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

export class Zip {
  constructor() { this.parts = []; this.central = []; this.offset = 0; this.names = new Set(); this.count = 0; }

  /** data: Uint8Array (crc computed here) or Blob with a known crc. */
  add(path, data, mtime, crc) {
    let name = path;
    for (let i = 2; this.names.has(name.toLowerCase()); i++) {
      const dot = path.lastIndexOf('.');
      name = dot > path.lastIndexOf('/') ? `${path.slice(0, dot)} (${i})${path.slice(dot)}` : `${path} (${i})`;
    }
    this.names.add(name.toLowerCase());
    const nameBytes = enc.encode(name);
    const size = data.size ?? data.length;
    if (crc == null) crc = crc32(data);
    const { time, date } = dosTime(mtime);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true);
    lv.setUint16(10, time, true); lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, size, true); lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true); cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, size, true); cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, this.offset, true);
    ch.set(nameBytes, 46);

    this.parts.push(lh, data);
    this.central.push(ch);
    this.offset += lh.length + size;
    this.count++;
    if (this.offset > 0xfffff000) throw new Error('ZIP would be larger than 4 GB — export fewer photos at a time.');
  }

  blob() {
    const cdSize = this.central.reduce((s, c) => s + c.length, 0);
    const end = new Uint8Array(22);
    const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, this.count, true); v.setUint16(10, this.count, true);
    v.setUint32(12, cdSize, true); v.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, end], { type: 'application/zip' });
  }
}

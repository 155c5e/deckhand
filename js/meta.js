// Write keyword tags into image files, keeping all existing metadata.
//
//  JPEG: EXIF XPKeywords (Windows Explorer "Tags") + XMP dc:subject / lr:hierarchicalSubject
//        (Lightroom, digiKam, Bridge, darktable, most DAMs).
//  PNG:  XMP in an iTXt chunk.
//  Others (HEIC, WebP, GIF…): no in-file write; caller writes an .xmp sidecar instead.
//
// EXIF trick: rather than re-laying-out the whole TIFF block (and breaking MakerNote offsets),
// we append a new copy of IFD0 (old entries + XPKeywords) at the end of the block and point
// the header at it. Nothing existing moves, so every other offset stays valid.

import { crc32 } from './util.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const XMP_SIG = 'http://ns.adobe.com/xap/1.0/\0';

const xmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xmlUnesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** tags: ['Main','Family'] → keywords Main, Family + hierarchical "Main|Family". */
export function tagSet(segments) { return buildTags([segments], []); }

/**
 * paths: one segment list per pile the photo is in, e.g. [['Main','Family'], ['Travel']]
 * extras: free tags like 'needs-editing'.
 * → keywords: every pile name + every extra tag; hierarchical: 'Main|Family', 'Travel', extras.
 */
export function buildTags(paths, extras = []) {
  const flat = new Set(), hier = new Set();
  for (const segs of paths) {
    if (!segs.length) continue;
    segs.forEach((s) => flat.add(s));
    hier.add(segs.join('|'));
  }
  for (const t of extras) { flat.add(t); hier.add(t); }
  return { flat: [...flat], hier: [...hier] };
}

export function sniff(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  return null;
}

/** Returns new bytes, or null if the format can't hold tags in-file. */
export function writeTags(buffer, tags) {
  const bytes = new Uint8Array(buffer);
  const kind = sniff(bytes);
  if (kind === 'jpeg') return writeJpeg(bytes, tags);
  if (kind === 'png') return writePng(bytes, tags);
  return null;
}

// ---------------------------------------------------------------- XMP

export function xmpPacket(tags) {
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Deckhand">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
${description(tags, true, true)}
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

function bag(items) { return `<rdf:Bag>${items.map((t) => `<rdf:li>${xmlEsc(t)}</rdf:li>`).join('')}</rdf:Bag>`; }

function description(tags, withDc, withLr) {
  const parts = [];
  if (withDc) parts.push(`   <dc:subject>${bag(tags.flat)}</dc:subject>`);
  if (withLr) parts.push(`   <lr:hierarchicalSubject>${bag(tags.hier)}</lr:hierarchicalSubject>`);
  return `  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:lr="http://ns.adobe.com/lightroom/1.0/">
${parts.join('\n')}
  </rdf:Description>`;
}

/** Merge our keywords into an existing XMP packet without disturbing anything else. */
export function mergeXmp(xml, tags) {
  if (!xml) return xmpPacket(tags);
  if (!/<\/rdf:RDF>/.test(xml)) return null; // not something we understand — leave it alone
  let missingDc = true, missingLr = true;
  const addTo = (prop, items) => {
    const re = new RegExp(`(<${prop}>\\s*<rdf:Bag>)([\\s\\S]*?)(</rdf:Bag>)`);
    const m = xml.match(re);
    if (!m) return false;
    const have = new Set([...m[2].matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((x) => xmlUnesc(x[1])));
    const extra = items.filter((t) => !have.has(t)).map((t) => `<rdf:li>${xmlEsc(t)}</rdf:li>`).join('');
    xml = xml.replace(re, (_, a, b, c) => a + b + extra + c); // a function: tags may contain '$'
    return true;
  };
  if (addTo('dc:subject', tags.flat)) missingDc = false;
  else if (/<dc:subject[\s>/]/.test(xml)) missingDc = false; // odd form; don't add a duplicate
  if (addTo('lr:hierarchicalSubject', tags.hier)) missingLr = false;
  else if (/<lr:hierarchicalSubject[\s>/]/.test(xml)) missingLr = false;
  if (missingDc || missingLr) { const d = description(tags, missingDc, missingLr); xml = xml.replace(/<\/rdf:RDF>/, () => `${d}\n </rdf:RDF>`); }
  return xml;
}

// ---------------------------------------------------------------- JPEG

function readSegments(bytes) {
  const segs = [];
  let o = 2;
  while (o < bytes.length - 3) {
    if (bytes[o] !== 0xff) return null; // corrupt
    let marker = bytes[o + 1];
    if (marker === 0xff) { o++; continue; } // fill byte
    if (marker === 0xda || marker === 0xd9) return { segs, rest: o };
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { segs.push({ marker, start: o, end: o + 2 }); o += 2; continue; }
    const len = (bytes[o + 2] << 8) | bytes[o + 3];
    segs.push({ marker, start: o, end: o + 2 + len });
    o += 2 + len;
  }
  return null;
}

const startsWith = (bytes, off, str) => { for (let i = 0; i < str.length; i++) if (bytes[off + i] !== str.charCodeAt(i)) return false; return true; };

function app1(payload) {
  const len = payload.length + 2;
  if (len > 0xffff) return null;
  const out = new Uint8Array(payload.length + 4);
  out[0] = 0xff; out[1] = 0xe1; out[2] = len >> 8; out[3] = len & 0xff;
  out.set(payload, 4);
  return out;
}

function writeJpeg(bytes, tags) {
  const parsed = readSegments(bytes);
  if (!parsed) throw new Error('Unrecognised JPEG structure');
  const { segs, rest } = parsed;
  let exifSeg = null, xmpSeg = null;
  for (const s of segs) {
    if (s.marker !== 0xe1) continue;
    if (!exifSeg && startsWith(bytes, s.start + 4, 'Exif\0\0')) exifSeg = s;
    else if (!xmpSeg && startsWith(bytes, s.start + 4, XMP_SIG)) xmpSeg = s;
  }

  // EXIF
  const oldTiff = exifSeg ? bytes.subarray(exifSeg.start + 10, exifSeg.end) : null;
  let newExif = null;
  try {
    const tiff = tiffWithKeywords(oldTiff, tags.flat);
    if (tiff) newExif = app1(concat([enc.encode('Exif\0\0'), tiff]));
  } catch (e) { console.warn('EXIF write skipped:', e.message); }

  // XMP
  let newXmp = null;
  const oldXml = xmpSeg ? dec.decode(bytes.subarray(xmpSeg.start + 4 + XMP_SIG.length, xmpSeg.end)) : null;
  const xml = mergeXmp(oldXml, tags);
  if (xml) newXmp = app1(concat([enc.encode(XMP_SIG), enc.encode(xml)]));

  // Re-assemble: SOI, [APP0 JFIF], EXIF, XMP, everything else in original order, then scan data.
  const out = [bytes.subarray(0, 2)];
  let i = 0;
  if (segs[0] && segs[0].marker === 0xe0) { out.push(bytes.subarray(segs[0].start, segs[0].end)); i = 1; }
  out.push(newExif || (exifSeg ? bytes.subarray(exifSeg.start, exifSeg.end) : new Uint8Array(0)));
  out.push(newXmp || (xmpSeg ? bytes.subarray(xmpSeg.start, xmpSeg.end) : new Uint8Array(0)));
  for (; i < segs.length; i++) {
    const s = segs[i];
    if (s === exifSeg || s === xmpSeg) continue;
    out.push(bytes.subarray(s.start, s.end));
  }
  out.push(bytes.subarray(rest));
  return concat(out);
}

function ucs2(str) {
  const b = new Uint8Array(str.length * 2 + 2);
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); b[i * 2] = c & 0xff; b[i * 2 + 1] = c >> 8; }
  return b;
}
function fromUcs2(b) {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) { const c = b[i] | (b[i + 1] << 8); if (!c) break; s += String.fromCharCode(c); }
  return s;
}

const XP_KEYWORDS = 0x9c9e;

function tiffWithKeywords(tiff, keywords) {
  if (!tiff || tiff.length < 8) {
    // Fresh minimal TIFF block: header + IFD0 with a single XPKeywords entry.
    const data = ucs2(keywords.join(';'));
    const out = new Uint8Array(8 + 2 + 12 + 4 + data.length);
    const v = new DataView(out.buffer);
    out.set([0x49, 0x49, 0x2a, 0x00]); v.setUint32(4, 8, true);
    v.setUint16(8, 1, true);
    v.setUint16(10, XP_KEYWORDS, true); v.setUint16(12, 1, true); v.setUint32(14, data.length, true); v.setUint32(18, 26, true);
    v.setUint32(22, 0, true);
    out.set(data, 26);
    return out;
  }
  const le = tiff[0] === 0x49;
  if (!(le || tiff[0] === 0x4d)) throw new Error('bad TIFF header');
  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd0 = dv.getUint32(4, le);
  if (ifd0 + 2 > tiff.length) throw new Error('bad IFD0 offset');
  const n = dv.getUint16(ifd0, le);
  const entries = [];
  let existing = '';
  for (let i = 0; i < n; i++) {
    const off = ifd0 + 2 + i * 12;
    if (off + 12 > tiff.length) throw new Error('truncated IFD0');
    const tag = dv.getUint16(off, le);
    if (tag === XP_KEYWORDS) {
      const count = dv.getUint32(off + 4, le);
      const at = count <= 4 ? off + 8 : dv.getUint32(off + 8, le);
      if (at + count <= tiff.length) existing = fromUcs2(tiff.subarray(at, at + count));
      continue;
    }
    entries.push({ tag, raw: tiff.subarray(off, off + 12) });
  }
  const next = dv.getUint32(ifd0 + 2 + n * 12, le);
  const merged = [...new Set([...existing.split(';').map((s) => s.trim()).filter(Boolean), ...keywords])];
  const data = ucs2(merged.join(';'));

  const start = tiff.length + (tiff.length & 1);
  const count = entries.length + 1;
  const ifdSize = 2 + count * 12 + 4;
  const out = new Uint8Array(start + ifdSize + data.length);
  out.set(tiff);
  const v = new DataView(out.buffer);
  v.setUint32(4, start, le);
  v.setUint16(start, count, le);
  const mine = new Uint8Array(12);
  const mv = new DataView(mine.buffer);
  mv.setUint16(0, XP_KEYWORDS, le); mv.setUint16(2, 1, le); mv.setUint32(4, data.length, le); mv.setUint32(8, start + ifdSize, le);
  entries.push({ tag: XP_KEYWORDS, raw: mine });
  entries.sort((a, b) => a.tag - b.tag);
  entries.forEach((e, i) => out.set(e.raw, start + 2 + i * 12));
  v.setUint32(start + 2 + count * 12, next, le);
  out.set(data, start + ifdSize);
  return out;
}

// ---------------------------------------------------------------- PNG

function writePng(bytes, tags) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = [];
  let o = 8;
  while (o + 12 <= bytes.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(...bytes.subarray(o + 4, o + 8));
    chunks.push({ type, start: o, end: o + 12 + len, data: bytes.subarray(o + 8, o + 8 + len) });
    o += 12 + len;
    if (type === 'IEND') break;
  }
  const KW = 'XML:com.adobe.xmp';
  let xmpChunk = null, oldXml = null;
  for (const c of chunks) {
    if (c.type !== 'iTXt' || !startsWith(c.data, 0, KW + '\0')) continue;
    const comp = c.data[KW.length + 1];
    if (comp) continue; // compressed XMP: leave it, add ours separately is ambiguous — skip
    let p = KW.length + 3;
    p = c.data.indexOf(0, p) + 1; // language tag
    p = c.data.indexOf(0, p) + 1; // translated keyword
    xmpChunk = c; oldXml = dec.decode(c.data.subarray(p));
    break;
  }
  const xml = mergeXmp(oldXml, tags);
  if (!xml) return null;
  const payload = concat([enc.encode(KW), new Uint8Array([0, 0, 0, 0, 0]), enc.encode(xml)]);
  const chunk = new Uint8Array(payload.length + 12);
  const cv = new DataView(chunk.buffer);
  cv.setUint32(0, payload.length);
  chunk.set(enc.encode('iTXt'), 4);
  chunk.set(payload, 8);
  cv.setUint32(8 + payload.length, crc32(chunk.subarray(4, 8 + payload.length)));

  const out = [bytes.subarray(0, 8)];
  for (const c of chunks) {
    if (c === xmpChunk) continue;
    out.push(bytes.subarray(c.start, c.end));
    if (c.type === 'IHDR') out.push(chunk);
  }
  return concat(out);
}

function concat(parts) {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------------------------------------------------------- reading (for tests / verification)

export function readKeywords(buffer) {
  const bytes = new Uint8Array(buffer);
  const out = { xp: [], xmp: [] };
  const xml = dec.decode(bytes.subarray(0, Math.min(bytes.length, 262144)));
  const m = xml.match(/<dc:subject>\s*<rdf:Bag>([\s\S]*?)<\/rdf:Bag>/);
  if (m) out.xmp = [...m[1].matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((x) => xmlUnesc(x[1]));
  if (sniff(bytes) === 'jpeg') {
    const p = readSegments(bytes);
    const s = p && p.segs.find((x) => x.marker === 0xe1 && startsWith(bytes, x.start + 4, 'Exif\0\0'));
    if (s) {
      const tiff = bytes.subarray(s.start + 10, s.end);
      const le = tiff[0] === 0x49;
      const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
      const ifd = dv.getUint32(4, le);
      const n = dv.getUint16(ifd, le);
      for (let i = 0; i < n; i++) {
        const off = ifd + 2 + i * 12;
        if (dv.getUint16(off, le) === XP_KEYWORDS) {
          const c = dv.getUint32(off + 4, le);
          const at = c <= 4 ? off + 8 : dv.getUint32(off + 8, le);
          out.xp = fromUcs2(tiff.subarray(at, at + c)).split(';').filter(Boolean);
        }
      }
    }
  }
  return out;
}

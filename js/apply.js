// "File them away": move photos into folders and/or write tags, for every kind of source.
// A photo that sits in several piles is moved into the first folder and copied into the others.

import { state, photos, placesOf, tagsOf, folderOf, keywordsOf } from './store.js';
import { pcloud, local, fileOf, readBytes } from './sources.js';
import { writeTags, xmpPacket } from './meta.js';
import { Zip } from './zip.js';
import { safeName, splitExt, crc32 } from './util.js';

export function basePath() {
  return state.settings.baseFolder.split('/').map((s) => s.trim()).filter(Boolean).map(safeName);
}

/** A folder destination as a path from the opened folder ('source') or from the top of pCloud ('root'). */
function resolve(f) {
  if (f.anchor === 'base') return { from: 'source', segs: [...basePath(), ...f.segs] };
  // a folder picked in pCloud: when sorting pCloud itself that's just "from the top"
  if (f.anchor === 'cloud') return { from: state.source?.type === 'pcloud' ? 'root' : 'cloud', segs: f.segs };
  return { from: f.anchor, segs: f.segs };
}
export const destLabel = (d) => (d.from === 'cloud' ? 'pCloud: /' : d.from === 'root' ? '/' : '') + d.segs.join('/');

/** Keywords for a photo: required tag-pile names, optionally folder-pile names, plus its own tags. */
function keywords(places, extras, withFolders) {
  const flat = new Set(), hier = new Set();
  for (const id of places) {
    const k = keywordsOf(id);
    for (const ch of k.required) { flat.add(ch[ch.length - 1]); hier.add(ch.join('|')); }
    if (withFolders && k.all.length) { k.all.forEach((n) => flat.add(n)); hier.add(k.all.join('|')); }
  }
  for (const t of extras) { flat.add(t); hier.add(t); }
  return { flat: [...flat], hier: [...hier] };
}

/** What would happen, without doing anything. opts: { tags, tagFolders } (default: from settings) */
export function plan(opts = {}) {
  const writeKw = opts.tags ?? state.settings.writeTags;
  const withFolders = opts.tagFolders ?? state.settings.tagFolders;
  const items = [];
  let untouched = 0, copies = 0, tagged = 0, tagPiled = 0, cloud = 0;
  const folders = new Map();
  for (const p of photos) {
    const places = placesOf(p.key);
    const seen = new Set();
    const dests = [];
    for (const id of places) {
      const f = folderOf(id);
      if (!f) continue;
      const d = resolve(f);
      const lbl = destLabel(d);
      if (seen.has(lbl)) continue;
      seen.add(lbl); dests.push(d);
    }
    const extras = tagsOf(p.key);
    const tags = keywords(places, extras, withFolders);
    const hasRequired = places.some((id) => keywordsOf(id).required.length);
    if (!dests.length && !tags.flat.length) { untouched++; continue; }
    if (dests.length > 1) copies++;
    if (dests.some((d) => d.from === 'cloud')) cloud++;
    if (extras.length) tagged++;
    if (hasRequired) tagPiled++;
    items.push({ p, dests, tags: writeKw && tags.flat.length ? tags : null });
    for (const d of dests) { const f = destLabel(d); folders.set(f, (folders.get(f) || 0) + 1); }
  }
  return { items, untouched, folders, copies, tagged, tagPiled, cloud };
}

/** Where output goes for the current source. */
export function target() {
  if (state.source?.type === 'pcloud') return 'pcloud';
  if (local.dirHandle) return 'folder';
  return 'zip';
}

/**
 * opts: { move, tags, dest: 'pcloud'|'folder'|'copyto'|'zip', destDir?, onProgress(i,n,name), shouldStop() }
 * returns { done, failed:[{name,error}], filedKeys:[], zip?:Blob, sidecars }
 */
export async function run(opts) {
  const into = opts.move || opts.dest === 'copyto';
  // Only photos that will actually change: going into a folder, or getting keywords.
  const items = plan({ tags: opts.tags, tagFolders: opts.tagFolders }).items
    .filter((it) => (into && it.dests.length) || it.tags);
  const res = { done: 0, failed: [], filedKeys: [], sidecars: 0, zip: null, uploaded: 0 };
  const zip = opts.dest === 'zip' ? new Zip() : null;
  const pc = opts.dest === 'pcloud' ? pcloudWriter() : null;
  const root = opts.dest === 'folder' ? local.dirHandle : opts.dest === 'copyto' ? opts.destDir : null;
  const up = pc ? null : cloudUploader();

  for (let i = 0; i < items.length; i++) {
    if (opts.shouldStop?.()) break;
    const { p, tags } = items[i];
    const all = into ? items[i].dests : [];
    const toCloud = all.filter((d) => d.from === 'cloud');
    const dests = all.filter((d) => d.from !== 'cloud');
    opts.onProgress?.(i, items.length, p.name);
    try {
      let bytes = null, sidecar = null;
      if (tags) {
        const buf = await readBytes(p);
        bytes = writeTags(buf, tags);
        if (!bytes) { sidecar = new TextEncoder().encode(xmpPacket(tags)); res.sidecars++; }
      }

      // Uploads into pCloud folders first: the original is only touched once they worked.
      for (const d of toCloud) await up.file(p, d.segs, bytes, sidecar);
      const cloudOnly = toCloud.length > 0 && !dests.length;

      if (zip && cloudOnly) {
        // nothing for the ZIP: this photo went to pCloud
      } else if (zip) {
        let data = bytes, crc;
        if (!data) {
          data = await fileOf(p);
          crc = crc32(new Uint8Array(await data.arrayBuffer()));
        }
        for (const d of dests.length ? dests : [{ from: 'source', segs: [] }]) {
          const dir = d.segs.length ? d.segs.join('/') + '/' : '';
          zip.add(dir + p.name, data, p.mtime, crc);
          if (sidecar) zip.add(dir + splitExt(p.name)[0] + '.xmp', sidecar, p.mtime);
        }
      } else if (pc) {
        await pc.file(p, opts.move ? dests : [], bytes, sidecar);
        if (opts.move && dests.length) res.filedKeys.push(p.key);
      } else if (root && cloudOnly) {
        // moved to pCloud: take it out of the device folder (a copy-to run leaves originals alone)
        if (opts.dest === 'folder' && opts.move) { await p.dir.removeEntry(p.name); res.filedKeys.push(p.key); }
      } else if (root) {
        const mode = opts.dest === 'copyto' ? 'copy' : opts.move && dests.length ? 'move' : 'inplace';
        await localFile(p, root, dests.map((d) => d.segs), bytes, sidecar, mode);
        if (mode === 'move') res.filedKeys.push(p.key);
      }
      if (toCloud.length) res.uploaded++;
      res.done++;
    } catch (e) {
      console.error(p.name, e);
      res.failed.push({ name: p.relPath || p.name, error: e.message || String(e) });
    }
  }
  opts.onProgress?.(items.length, items.length, '');
  if (zip && zip.count) res.zip = zip.blob();
  return res;
}

// ------------------------------------------------------------ device folders

async function ensureDir(root, segs) {
  let d = root;
  for (const s of segs) d = await d.getDirectoryHandle(s, { create: true });
  return d;
}

async function freeName(dir, name) {
  const [stem, ext] = splitExt(name);
  for (let i = 1; ; i++) {
    const n = i === 1 ? name : `${stem} (${i})${ext}`;
    try { await dir.getFileHandle(n); } catch { return n; }
  }
}

async function writeTo(dir, name, data) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(data);
  await w.close();
  return fh;
}

async function localFile(p, root, dests, bytes, sidecar, mode) {
  const [stem] = splitExt(p.name);
  if (mode === 'inplace') {
    if (bytes) { await writeTo(p.dir || root, p.name, bytes); p.file = null; }
    if (sidecar) await writeTo(p.dir || root, stem + '.xmp', sidecar);
    return;
  }
  const targets = dests.length ? dests : [[]];
  // Copies first (they need the original), the move into the first folder last.
  for (let i = targets.length - 1; i >= 0; i--) {
    const dest = await ensureDir(root, targets[i]);
    const name = await freeName(dest, p.name);
    if (mode === 'copy' || i > 0) {
      await writeTo(dest, name, bytes || (await fileOf(p)));
    } else {
      let moved = false;
      if (!bytes && typeof p.handle?.move === 'function') {
        try { await p.handle.move(dest, name); moved = true; } catch { /* fall back to copy + delete */ }
      }
      if (!moved) {
        await writeTo(dest, name, bytes || (await fileOf(p)));
        await p.dir.removeEntry(p.name);
      }
    }
    if (sidecar) await writeTo(dest, splitExt(name)[0] + '.xmp', sidecar);
  }
}

// ------------------------------------------------------------ pCloud

/** Photos from this device going into folders picked in pCloud: uploaded (with tags, if any). */
function cloudUploader() {
  const folderIds = new Map();     // '/a/b' -> folderid
  const names = new Map();         // folderid -> Set(lowercase names)
  async function folderFor(segs) {
    let id = 0, key = '';
    for (const s of segs) {
      key += '/' + s;
      if (!folderIds.has(key)) folderIds.set(key, await pcloud.ensureFolder(id, s));
      id = folderIds.get(key);
    }
    return id;
  }
  async function free(id, name) {
    if (!names.has(id)) names.set(id, await pcloud.fileNames(id));
    const set = names.get(id);
    const [stem, ext] = splitExt(name);
    let n = name;
    for (let i = 2; set.has(n.toLowerCase()); i++) n = `${stem} (${i})${ext}`;
    set.add(n.toLowerCase());
    return n;
  }
  return {
    async file(p, segs, bytes, sidecar) {
      if (!pcloud.ok) throw new Error('Not connected to pCloud');
      const id = await folderFor(segs);
      const name = await free(id, p.name);
      const blob = bytes ? new Blob([bytes], { type: p.type || 'image/jpeg' }) : await fileOf(p);
      await pcloud.upload(id, name, blob, p.mtime);
      if (sidecar) await pcloud.upload(id, splitExt(name)[0] + '.xmp', new Blob([sidecar], { type: 'application/rdf+xml' }));
    },
  };
}

function pcloudWriter() {
  const folderIds = new Map();     // 'a/b' -> folderid
  const names = new Map();         // folderid -> Set(lowercase names)
  const rootId = state.source.folderId;

  async function folderFor(d) {
    let id = d.from === 'root' ? 0 : rootId, key = d.from + ':';
    for (const s of d.segs) {
      key += '/' + s;
      if (!folderIds.has(key)) folderIds.set(key, await pcloud.ensureFolder(id, s));
      id = folderIds.get(key);
    }
    return id;
  }
  async function namesIn(id) {
    if (!names.has(id)) names.set(id, await pcloud.fileNames(id));
    return names.get(id);
  }
  async function free(id, name) {
    const set = await namesIn(id);
    const [stem, ext] = splitExt(name);
    let n = name;
    for (let i = 2; set.has(n.toLowerCase()); i++) n = `${stem} (${i})${ext}`;
    set.add(n.toLowerCase());
    return n;
  }
  const uploadSidecar = (folderId, name, sidecar) =>
    pcloud.upload(folderId, splitExt(name)[0] + '.xmp', new Blob([sidecar], { type: 'application/rdf+xml' }));

  return {
    async file(p, dests, bytes, sidecar) {
      let fileid = p.fileid;
      if (bytes) {
        // Overwrite in place (pCloud keeps the old one as a revision), keeping the modified date.
        const up = await pcloud.upload(p.folderid, p.name, new Blob([bytes], { type: p.type || 'image/jpeg' }), p.mtime);
        const meta = up.metadata && up.metadata[0];
        if (meta && meta.fileid) { fileid = meta.fileid; p.fileid = fileid; p.size = meta.size; }
      }
      if (!dests.length) {
        if (sidecar) await uploadSidecar(p.folderid, p.name, sidecar);
        return;
      }
      // copies into the extra folders, then move into the first
      for (let i = 1; i < dests.length; i++) {
        const id = await folderFor(dests[i]);
        const name = await free(id, p.name);
        await pcloud.copyFile(fileid, id, name);
        if (sidecar) await uploadSidecar(id, name, sidecar);
      }
      const destId = await folderFor(dests[0]);
      const name = await free(destId, p.name);
      await pcloud.moveFile(fileid, destId, name);
      p.folderid = destId; p.name = name;
      if (sidecar) await uploadSidecar(destId, name, sidecar);
    },
  };
}

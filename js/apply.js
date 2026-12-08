// "File them away": move photos into folders and/or write tags, for every kind of source.
// A photo that sits in several piles is moved into the first folder and copied into the others.

import { state, photos, pathOf, placesOf, tagsOf } from './store.js';
import { pcloud, local, fileOf, readBytes } from './sources.js';
import { writeTags, buildTags, xmpPacket } from './meta.js';
import { Zip } from './zip.js';
import { safeName, splitExt, crc32 } from './util.js';

export function basePath() {
  return state.settings.baseFolder.split('/').map((s) => s.trim()).filter(Boolean).map(safeName);
}

/** What would happen, without doing anything. */
export function plan() {
  const items = [];
  let untouched = 0, copies = 0, tagged = 0;
  const folders = new Map();
  for (const p of photos) {
    const places = placesOf(p.key);
    const seen = new Set();
    const dirs = [];        // folder segment lists (respecting the nested setting)
    const tagPaths = [];    // full hierarchy, for keywords
    for (const id of places) {
      const segs = pathOf(id);
      if (!segs.length || seen.has(segs.join('/'))) continue;
      seen.add(segs.join('/'));
      dirs.push(segs);
      tagPaths.push(pathOf(id, true));
    }
    const extras = tagsOf(p.key);
    if (!dirs.length && !extras.length) { untouched++; continue; }
    if (dirs.length > 1) copies++;
    if (extras.length) tagged++;
    items.push({ p, dirs, tags: buildTags(tagPaths, extras) });
    for (const d of dirs) { const f = d.join('/'); folders.set(f, (folders.get(f) || 0) + 1); }
  }
  return { items, untouched, folders, copies, tagged };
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
  const base = basePath();
  const into = opts.move || opts.dest === 'copyto';
  // Photos that only carry extra tags matter only when tags are being written.
  const items = plan().items.filter((it) => (into && it.dirs.length) || opts.tags);
  const res = { done: 0, failed: [], filedKeys: [], sidecars: 0, zip: null };
  const zip = opts.dest === 'zip' ? new Zip() : null;
  const pc = opts.dest === 'pcloud' ? pcloudWriter() : null;
  const root = opts.dest === 'folder' ? local.dirHandle : opts.dest === 'copyto' ? opts.destDir : null;

  for (let i = 0; i < items.length; i++) {
    if (opts.shouldStop?.()) break;
    const { p, dirs, tags } = items[i];
    opts.onProgress?.(i, items.length, p.name);
    try {
      const dests = into ? dirs.map((d) => [...base, ...d]) : [];

      let bytes = null, sidecar = null;
      if (opts.tags) {
        const buf = await readBytes(p);
        bytes = writeTags(buf, tags);
        if (!bytes) { sidecar = new TextEncoder().encode(xmpPacket(tags)); res.sidecars++; }
      }

      if (zip) {
        let data = bytes, crc;
        if (!data) {
          data = await fileOf(p);
          crc = crc32(new Uint8Array(await data.arrayBuffer()));
        }
        for (const d of dests.length ? dests : [[]]) {
          const dir = d.length ? d.join('/') + '/' : '';
          zip.add(dir + p.name, data, p.mtime, crc);
          if (sidecar) zip.add(dir + splitExt(p.name)[0] + '.xmp', sidecar, p.mtime);
        }
      } else if (pc) {
        await pc.file(p, opts.move ? dests : [], bytes, sidecar);
        if (opts.move && dests.length) res.filedKeys.push(p.key);
      } else if (root) {
        const mode = opts.dest === 'copyto' ? 'copy' : opts.move && dests.length ? 'move' : 'inplace';
        await localFile(p, root, dests, bytes, sidecar, mode);
        if (mode === 'move') res.filedKeys.push(p.key);
      }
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

function pcloudWriter() {
  const folderIds = new Map();     // 'a/b' -> folderid
  const names = new Map();         // folderid -> Set(lowercase names)
  const rootId = state.source.folderId;

  async function folderFor(segs) {
    let id = rootId, key = '';
    for (const s of segs) {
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

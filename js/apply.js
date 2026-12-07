// "File them away": move photos into folders and/or write tags, for every kind of source.

import { state, photos, pathOf } from './store.js';
import { pcloud, local, fileOf, readBytes } from './sources.js';
import { writeTags, tagSet, xmpPacket } from './meta.js';
import { Zip } from './zip.js';
import { safeName, splitExt, crc32 } from './util.js';

export function basePath() {
  return state.settings.baseFolder.split('/').map((s) => s.trim()).filter(Boolean).map(safeName);
}

/** What would happen, without doing anything. */
export function plan() {
  const items = [];
  let untouched = 0;
  const folders = new Map();
  for (const p of photos) {
    const id = state.assign[p.key];
    const segs = pathOf(id);
    if (!segs.length) { untouched++; continue; }
    const tagSegs = pathOf(id, true);
    items.push({ p, segs, tagSegs });
    const f = segs.join('/');
    folders.set(f, (folders.get(f) || 0) + 1);
  }
  return { items, untouched, folders };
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
  const { items } = plan();
  const base = basePath();
  const res = { done: 0, failed: [], filedKeys: [], sidecars: 0, zip: null };
  const zip = opts.dest === 'zip' ? new Zip() : null;
  const pc = opts.dest === 'pcloud' ? pcloudWriter() : null;
  const root = opts.dest === 'folder' ? local.dirHandle : opts.dest === 'copyto' ? opts.destDir : null;

  for (let i = 0; i < items.length; i++) {
    if (opts.shouldStop?.()) break;
    const { p, segs, tagSegs } = items[i];
    opts.onProgress?.(i, items.length, p.name);
    try {
      const folder = opts.move || opts.dest === 'copyto' ? [...base, ...segs] : [];
      const tags = tagSet(tagSegs);

      let bytes = null, sidecar = null;
      if (opts.tags) {
        const buf = await readBytes(p);
        bytes = writeTags(buf, tags);
        if (!bytes) { sidecar = new TextEncoder().encode(xmpPacket(tags)); res.sidecars++; }
      }

      if (zip) {
        const dir = folder.length ? folder.join('/') + '/' : '';
        if (bytes) zip.add(dir + p.name, bytes, p.mtime);
        else {
          const f = await fileOf(p);
          const raw = new Uint8Array(await f.arrayBuffer());
          zip.add(dir + p.name, f, p.mtime, crc32(raw));
        }
        if (sidecar) zip.add(dir + splitExt(p.name)[0] + '.xmp', sidecar, p.mtime);
      } else if (pc) {
        await pc.file(p, folder, bytes, sidecar, opts.move);
        if (opts.move) res.filedKeys.push(p.key);
      } else if (root) {
        await localFile(p, root, folder, bytes, sidecar, opts.dest === 'copyto' ? 'copy' : opts.move ? 'move' : 'inplace');
        if (opts.move && opts.dest === 'folder') res.filedKeys.push(p.key);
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

async function localFile(p, root, folder, bytes, sidecar, mode) {
  const [stem] = splitExt(p.name);
  if (mode === 'inplace') {
    if (bytes) { await writeTo(p.dir || root, p.name, bytes); p.file = null; }
    if (sidecar) await writeTo(p.dir || root, stem + '.xmp', sidecar);
    return;
  }
  const dest = await ensureDir(root, folder);
  const name = await freeName(dest, p.name);
  if (mode === 'copy') {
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

  return {
    async file(p, folder, bytes, sidecar, move) {
      let fileid = p.fileid;
      if (bytes) {
        // Overwrite in place (pCloud keeps the old one as a revision), keeping the modified date.
        const up = await pcloud.upload(p.folderid, p.name, new Blob([bytes], { type: p.type || 'image/jpeg' }), p.mtime);
        const meta = up.metadata && up.metadata[0];
        if (meta && meta.fileid) { fileid = meta.fileid; p.fileid = fileid; p.size = meta.size; }
      }
      let destId = p.folderid;
      let name = p.name;
      if (move) {
        destId = await folderFor(folder);
        name = await free(destId, p.name);
        await pcloud.moveFile(fileid, destId, name);
        p.folderid = destId; p.name = name;
      }
      if (sidecar) {
        const sc = splitExt(name)[0] + '.xmp';
        await pcloud.upload(destId, sc, new Blob([sidecar], { type: 'application/rdf+xml' }));
      }
    },
  };
}


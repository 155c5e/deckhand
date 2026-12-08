// The tag database: one JSON file that holds the tags of all your photos, so the photo files
// themselves never have to be changed to tag them.
//
//   pCloud:   /deckhand-tags.json                       (at the top of your pCloud)
//             /deckhand-tags backups/deckhand-tags backup 1.json … 5.json
//   no pCloud: the same two in the folder you opened, or deckhand-tags.json inside the ZIP.
//
// Every write first copies the current file into a backup slot (the oldest of 5 is reused), checks
// the new file reads back correctly, and only then replaces it. A damaged database is never
// overwritten blindly: it's set aside under its own name and the newest good backup is used.
// Nothing here ever deletes a file.

import { state, photos, tagsOf, cleanTag, save, changed } from './store.js';
import { pcloud, local } from './sources.js';

export const DB_NAME = 'deckhand-tags.json';
export const BACKUP_DIR = 'deckhand-tags backups';
export const SLOTS = 5;
const slotName = (i) => `deckhand-tags backup ${i}.json`;
const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);

/** photo key -> its key in the database, for photos that had an entry when loaded */
const known = new Map();

// ---------------------------------------------------------------- format

export function emptyDb() {
  return {
    app: 'deckhand-tags', version: 1, updated: new Date().toISOString(),
    about: 'Tags saved by Deckhand. One entry per file: "pcloud:<fileid>" or "device:<folder>/<path>". Safe to read; edit with care.',
    tags: [], files: {},
  };
}

/** Parse and check a database file. Returns the cleaned db, or null if it isn't one. */
export function parseDb(text) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || o.app !== 'deckhand-tags' || !o.files || typeof o.files !== 'object' || Array.isArray(o.files)) return null;
  const db = emptyDb();
  db.updated = typeof o.updated === 'string' ? o.updated : db.updated;
  db.tags = Array.isArray(o.tags) ? [...new Set(o.tags.filter((t) => typeof t === 'string').map(cleanTag).filter(Boolean))] : [];
  for (const [k, v] of Object.entries(o.files)) {
    if (typeof k !== 'string' || !/^(pcloud|device):/.test(k) || k in Object.prototype || !v || typeof v !== 'object') continue;
    const tags = Array.isArray(v.tags) ? [...new Set(v.tags.filter((t) => typeof t === 'string').map(cleanTag).filter(Boolean))] : [];
    if (!tags.length) continue;
    db.files[k] = {
      name: typeof v.name === 'string' ? v.name.slice(0, 300) : '',
      path: typeof v.path === 'string' ? v.path.slice(0, 2000) : '',
      tags,
      updated: typeof v.updated === 'string' ? v.updated : '',
    };
  }
  return db;
}

function merge(base, changes) {
  const db = { ...base, files: { ...base.files }, updated: new Date().toISOString() };
  for (const k of changes.remove || []) delete db.files[k];
  for (const [k, e] of Object.entries(changes.set || {})) {
    if (e.tags.length) db.files[k] = { ...e, updated: db.updated };
    else delete db.files[k];
  }
  db.tags = [...new Set([...state.tagList, ...base.tags])];
  return db;
}

export const dbText = (db) => JSON.stringify(db, null, 1);
export const countFiles = (db) => Object.keys(db.files).length;

// ---------------------------------------------------------------- where it lives

/** 'pcloud' | 'folder' | 'zip' — opts.dir: a folder chosen for "copy into a folder". */
export function dbWhere(opts = {}) {
  if (state.source?.type === 'pcloud' || pcloud.ok) return 'pcloud';
  if (opts.dir || local.dirHandle) return 'folder';
  return 'zip';
}
export function dbWhereText(where = dbWhere()) {
  return {
    pcloud: 'at the top of your pCloud',
    folder: `in “${state.source?.label || 'the folder you opened'}”`,
    zip: 'inside the ZIP',
  }[where];
}

export const deviceKey = (label, rel) => `device:${label}/${rel}`;

/** The database key for a photo where it is right now. */
export function keyFor(p) {
  if (p.origin === 'pcloud') return `pcloud:${p.fileid}`;
  return deviceKey(state.source?.label || 'device', p.relPath);
}

// ---------------------------------------------------------------- storage adapters

function pcloudStore() {
  let backupId = null;
  const ensureBackups = async () => (backupId ??= await pcloud.ensureFolder(0, BACKUP_DIR));
  const list = async (id) => ((await pcloud.call('listfolder', { folderid: id })).metadata.contents || []).filter((c) => !c.isfolder);
  const text = async (fileid) => new TextDecoder().decode(await pcloud.download(fileid));
  const put = async (folderId, name, s) => {
    const blob = new Blob([s], { type: 'application/json' });
    const up = await pcloud.upload(folderId, name, blob);
    const got = up?.metadata?.[0]?.size;
    if (got !== blob.size) throw new Error(`pCloud stored ${got ?? 'no'} bytes of ${blob.size} for ${name}`);
  };
  return {
    label: 'pCloud',
    async readMain() {
      const f = (await list(0)).find((c) => c.name === DB_NAME);
      return f ? { text: await text(f.fileid) } : null;
    },
    async backups() {
      const files = await list(await ensureBackups());
      return files.filter((f) => /^deckhand-tags backup \d\.json$/.test(f.name))
        .map((f) => ({ name: f.name, modified: Date.parse(f.modified) || 0, read: () => text(f.fileid) }));
    },
    writeBackup: async (name, s) => put(await ensureBackups(), name, s),
    writeAside: async (name, s) => put(await ensureBackups(), name, s),
    writeMain: (s) => put(0, DB_NAME, s),
  };
}

function folderStore(root) {
  const readFile = async (dir, name) => {
    try { return await (await dir.getFileHandle(name)).getFile(); } catch (e) { if (e?.name === 'NotFoundError') return null; throw e; }
  };
  const put = async (dir, name, s) => {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();   // written to a temp file, swapped in on close
    await w.write(s);
    await w.close();
    const back = await (await fh.getFile()).text();
    if (back !== s) throw new Error(`${name} didn’t read back correctly`);
  };
  const backupDir = () => root.getDirectoryHandle(BACKUP_DIR, { create: true });
  return {
    label: root.name,
    async readMain() { const f = await readFile(root, DB_NAME); return f ? { text: await f.text() } : null; },
    async backups() {
      const dir = await backupDir();
      const out = [];
      for (let i = 1; i <= SLOTS; i++) {
        const f = await readFile(dir, slotName(i));
        if (f) out.push({ name: slotName(i), modified: f.lastModified, read: () => f.text() });
      }
      return out;
    },
    writeBackup: async (name, s) => put(await backupDir(), name, s),
    writeAside: async (name, s) => put(await backupDir(), name, s),
    writeMain: (s) => put(root, DB_NAME, s),
  };
}

function storeFor(where, dir) {
  if (where === 'pcloud') { if (!pcloud.ok) throw new Error('Not connected to pCloud'); return pcloudStore(); }
  if (where === 'folder') { const root = dir || local.dirHandle; if (!root) throw new Error('No folder open'); return folderStore(root); }
  return null;
}

/** The slot to put the next backup in: a free one, else the oldest. */
function pickSlot(backups) {
  for (let i = 1; i <= SLOTS; i++) if (!backups.some((b) => b.name === slotName(i))) return slotName(i);
  return [...backups].sort((a, b) => a.modified - b.modified)[0].name;
}

async function newestGood(backups) {
  for (const b of [...backups].sort((x, y) => y.modified - x.modified)) {
    const db = parseDb(await b.read().catch(() => ''));
    if (db) return db;
  }
  return null;
}

// ---------------------------------------------------------------- writing

/**
 * Apply changes { set: {dbKey: {name,path,tags}}, remove: [dbKey] } to the database.
 * Changes that can't be written are kept (state.dbPending) and retried next time.
 * Returns { files, where, backedUp, note }.
 */
export async function writeDb(changes, opts = {}) {
  const all = combine(state.dbPending, changes);
  if (!Object.keys(all.set).length && !all.remove.length) return null;
  const where = dbWhere(opts);
  try {
    const st = storeFor(where, opts.dir);
    const cur = await st.readMain();
    const backups = cur ? await st.backups() : [];
    let base = emptyDb(), backedUp = false, note = '';
    if (cur) {
      const parsed = parseDb(cur.text);
      if (parsed) {
        await st.writeBackup(pickSlot(backups), cur.text); // the old version, before anything changes
        backedUp = true;
        base = parsed;
      } else {
        // Don't overwrite something we can't read: keep it aside, start from the newest good backup.
        await st.writeAside(`deckhand-tags damaged ${stamp()}.json`, cur.text);
        base = (await newestGood(backups)) || emptyDb();
        note = `The tag database couldn’t be read, so it was kept aside in “${BACKUP_DIR}” and rebuilt from ${countFiles(base) ? 'the newest backup' : 'scratch'}.`;
      }
    }
    const db = merge(base, all);
    const text = dbText(db);
    if (!parseDb(text)) throw new Error('New tag database failed its own check; nothing written');
    await st.writeMain(text);
    state.dbPending = null;
    state.dbWrittenAt = Date.now();
    save();
    return { files: countFiles(db), where, backedUp, note };
  } catch (e) {
    state.dbPending = all;   // nothing lost: tried again next time
    save();
    throw e;
  }
}

function combine(a, b) {
  const set = { ...(a?.set || {}), ...(b?.set || {}) };
  const remove = [...new Set([...(a?.remove || []), ...(b?.remove || [])])].filter((k) => !(k in set) || !set[k].tags.length);
  return { set, remove };
}

/** For the ZIP: a fresh database with just these changes. */
export function zipDbText(changes) { return dbText(merge(emptyDb(), combine(state.dbPending, changes))); }

export const hasPending = () => !!state.dbPending && (Object.keys(state.dbPending.set || {}).length > 0 || (state.dbPending.remove || []).length > 0);

// ---------------------------------------------------------------- reading

/**
 * Pull tags for the photos on the desk out of the database. Photos you've already tagged in the
 * app keep their tags (unless replace); the others get the database's. Returns how many changed.
 */
export async function loadDbTags({ quiet = true, replace = false } = {}) {
  known.clear();
  const where = dbWhere();
  if (where === 'zip') return 0;
  let db;
  try {
    const cur = await storeFor(where).readMain();
    if (!cur) return 0;
    db = parseDb(cur.text);
    if (!db) { if (!quiet) throw new Error('The tag database couldn’t be read. Restore a backup in Settings.'); return 0; }
  } catch (e) { if (!quiet) throw e; console.warn('tag database not read', e); return 0; }
  let n = 0;
  for (const p of photos) {
    const k = keyFor(p);
    const e = db.files[k];
    if (!e) continue;
    known.set(p.key, k);
    if (!replace && tagsOf(p.key).length) continue;
    if (replace && tagsOf(p.key).join('\n') === e.tags.join('\n')) continue;
    state.photoTags[p.key] = [...e.tags];
    for (const t of e.tags) if (!state.tagList.includes(t)) state.tagList.push(t);
    n++;
  }
  if (n) changed('tags');
  return n;
}

/** The database key a photo had when the database was read (to clear or move its entry). */
export const knownKey = (photoKey) => known.get(photoKey);
export const isKnown = (photoKey) => known.has(photoKey);
export function forgetKnown(photoKey, newKey) { if (newKey) known.set(photoKey, newKey); else known.delete(photoKey); }

// ---------------------------------------------------------------- backups

/** [{ name, modified, files|null }] newest first, plus the current file's count. */
export async function listBackups() {
  const st = storeFor(dbWhere());
  if (!st) return { current: null, backups: [] };
  const cur = await st.readMain();
  const backups = await st.backups().catch(() => []);
  const out = [];
  for (const b of backups.sort((x, y) => y.modified - x.modified)) {
    const text = await b.read().catch(() => '');
    const db = parseDb(text);
    out.push({ name: b.name, modified: b.modified, files: db ? countFiles(db) : null, text });
  }
  const curDb = cur ? parseDb(cur.text) : null;
  return { current: cur ? { files: curDb ? countFiles(curDb) : null } : null, backups: out, where: dbWhere() };
}

/** Make a backup the current database (the current one is backed up first, as always). */
export async function restoreBackup(text) {
  const db = parseDb(text);
  if (!db) throw new Error('That backup can’t be read');
  const st = storeFor(dbWhere());
  const cur = await st.readMain();
  if (cur) {
    const backups = await st.backups();
    if (parseDb(cur.text)) await st.writeBackup(pickSlot(backups), cur.text);
    else await st.writeAside(`deckhand-tags damaged ${stamp()}.json`, cur.text);
  }
  await st.writeMain(dbText({ ...db, updated: new Date().toISOString() }));
  state.dbWrittenAt = Date.now();
  save();
  return countFiles(db);
}

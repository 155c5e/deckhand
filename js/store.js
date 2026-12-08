// App state: the sorting tree, where each photo sits, tags, settings, and persistence.
//
// Every pile can be split in one of two ways:
//  - "pair":  swipe RIGHT → the named new pile ("yes" side), swipe LEFT → "the rest" ("rest" side)
//  - "multi": several named piles ("pick" side); tap a tray or drag the card onto it.
//             In multi piles a photo can be sent to several piles at once (it's then copied).
//
// A photo has one or more "places" (pile ids). On a split pile it is waiting to be sorted;
// on an unsplit pile (a leaf) it is filed.
//
// Each pile is either a FOLDER pile or a TAG pile:
//  - folder: a sub-folder of its parent pile's folder (default), or a custom path you type.
//  - tag:    no folder; the pile name is written into the file as a keyword, file stays put.
// "rest" piles that are split further are pass-through (no folder, no keyword), so
//   Main | Other → Memes | Other → Screenshots | Misc
// gives folders  Main/  Memes/  Screenshots/  Misc/   (not Other/Other/Other/Misc).

import { uid, debounce, safeName } from './util.js';

const KEY = 'deckhand.v1';

export const DEFAULT_TAGS = ['needs-editing', 'wrong-date', 'favorite', 'nsfw', 'duplicate', 'blurry', 'to-print', 'private'];
/** Tags with their own one-tap buttons in the deck. */
export const QUICK = { fav: 'favorite', nsfw: 'nsfw' };

const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export function emit(what = 'change') { for (const fn of listeners) fn(what); }

export const state = {
  tree: null,          // { root, nodes: {id: {id,name,parent,side,yes,rest,kids?}} }
  assign: {},          // photoKey -> [nodeId, …]   (persisted)
  tagList: [...DEFAULT_TAGS],
  photoTags: {},       // photoKey -> [tag, …]
  settings: {
    haptics: true,
    showNames: true,
    order: 'date',     // 'date' | 'name' | 'shuffle'
    recursive: false,
    nested: true,      // nested folders (Main/Family) vs flat (Family)
    baseFolder: 'Sorted',
    moveFiles: true,
    dbTags: true,        // save tags (tag piles + your tags) in the tag database file
    embedTags: false,    // also write them into the photo files (advanced, off by default)
    tagFolders: false,   // also folder-pile names as keywords
    blurNsfw: true,
  },
  savedAt: 0,          // last explicit save (Save button)
  pcloud: { token: '', tokenType: 'access_token', host: 'api.pcloud.com', clientId: '' },
  source: null,        // { type:'local', label, hasHandle } | { type:'pcloud', folderId, path }
  dbPending: null,     // tag-database changes that couldn't be written yet: { set, remove }
  dbWrittenAt: 0,
};

/** In-memory only: the photos currently on the desk. */
export const photos = [];
export const byKey = new Map();
let index = null; // nodeId -> keys[]

export function freshTree() {
  const root = { id: 'root', name: 'Photo box', parent: null, side: 'root', yes: null, rest: null };
  state.tree = { root: 'root', nodes: { root } };
  split('root', 'Main', 'Other', true);
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      // checked like an imported session, in case a bad file got saved by an older version
      try { if (s.tree) state.tree = cleanTree(s.tree); } catch { console.warn('saved piles were damaged; starting fresh'); state.tree = null; }
      if (state.tree) state.assign = cleanAssign(s.assign, state.tree.nodes);
      state.tagList = cleanTagList(s.tagList) || state.tagList;
      state.photoTags = cleanTagMap(s.photoTags);
      Object.assign(state.settings, s.settings || {});
      Object.assign(state.pcloud, s.pcloud || {});
      state.source = s.source || null;
      state.savedAt = s.savedAt || 0;
      state.dbPending = cleanPending(s.dbPending);
      state.dbWrittenAt = Number(s.dbWrittenAt) || 0;
      delete state.settings.writeTags; // replaced by dbTags / embedTags
    }
  } catch (e) { console.warn('state load failed', e); }
  if (!state.tree || !state.tree.nodes[state.tree.root]) { freshTree(); state.assign = {}; }
  for (const t of Object.values(QUICK)) if (!state.tagList.includes(t)) state.tagList.push(t);
}

function writeNow() {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      tree: state.tree, assign: state.assign, tagList: state.tagList, photoTags: state.photoTags,
      settings: state.settings, pcloud: state.pcloud, source: state.source, savedAt: state.savedAt,
      dbPending: state.dbPending, dbWrittenAt: state.dbWrittenAt,
    }));
    return true;
  } catch (e) { console.warn('state save failed', e); return false; }
}
const persist = debounce(writeNow, 250);

export function save() { persist(); }

/** Save button: write immediately and stamp the time. */
export function saveNow() { state.savedAt = Date.now(); return writeNow(); }

/** Everything needed to resume a session elsewhere (no credentials). */
export function exportSession() {
  const keys = new Set(photos.map((p) => p.key));
  const pick = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.size || keys.has(k)));
  return {
    app: 'deckhand', version: 3, savedAt: state.savedAt || Date.now(),
    source: state.source ? { ...state.source } : null,
    tree: state.tree, assign: pick(state.assign), photoTags: pick(state.photoTags), tagList: state.tagList,
  };
}

// ---------- validating saved / imported data ----------
// Session files can come from another device or a shared pCloud folder, so nothing in them is
// trusted: the tree is rebuilt node by node (no cycles, no odd ids, paths cleaned the same way the
// editor cleans them), and every list is checked before anything replaces the current state.

const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const plainKey = (k) => typeof k === 'string' && k.length > 0 && k.length < 4000 && !(k in Object.prototype);
const okId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id) && !(id in Object.prototype);
const cleanName = (v, fb) => String(v ?? '').replace(/[\u0000-\u001f;|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || fb;

function cleanPending(o) {
  if (!isObj(o)) return null;
  const set = {};
  for (const [k, v] of Object.entries(isObj(o.set) ? o.set : {})) {
    if (!plainKey(k) || !/^(pcloud|device):/.test(k) || !isObj(v) || !Array.isArray(v.tags)) continue;
    set[k] = { name: String(v.name ?? '').slice(0, 300), path: String(v.path ?? '').slice(0, 2000), tags: v.tags.filter((t) => typeof t === 'string').map(cleanTag).filter(Boolean) };
  }
  const remove = (Array.isArray(o.remove) ? o.remove : []).filter((k) => plainKey(k) && /^(pcloud|device):/.test(k));
  return Object.keys(set).length || remove.length ? { set, remove } : null;
}

export function cleanTree(t) {
  if (!isObj(t) || !isObj(t.nodes) || !okId(t.root) || !Object.hasOwn(t.nodes, t.root)) throw new Error('bad tree');
  const src = t.nodes;
  const nodes = {};
  let count = 0;
  (function walk(id, parent, side, depth) {
    if (!okId(id) || !Object.hasOwn(src, id) || Object.hasOwn(nodes, id) || depth > 64 || ++count > 2000) throw new Error('bad tree');
    const n = src[id];
    if (!isObj(n)) throw new Error('bad tree');
    const out = { id, name: cleanName(n.name, side === 'root' ? 'Photo box' : 'Pile'), parent, side, yes: null, rest: null };
    applyOut(out, { out: n.out, folderMode: n.folderMode, folderPath: typeof n.folderPath === 'string' ? n.folderPath : '', cloud: n.cloud === true });
    nodes[id] = out;
    if (Array.isArray(n.kids) && n.kids.length >= 2) {
      out.kids = [];
      for (const k of n.kids) { walk(k, id, 'pick', depth + 1); out.kids.push(k); }
    } else if (n.yes != null && n.rest != null) {
      walk(n.yes, id, 'yes', depth + 1); walk(n.rest, id, 'rest', depth + 1);
      out.yes = n.yes; out.rest = n.rest;
    }
  })(t.root, null, 'root', 0);
  return { root: t.root, nodes };
}

function cleanAssign(a, nodes) {
  const out = {};
  if (!isObj(a)) return out;
  for (const [k, v] of Object.entries(a)) {
    if (!plainKey(k)) continue;
    const ids = (typeof v === 'string' ? [v] : Array.isArray(v) ? v : []).filter((id) => okId(id) && Object.hasOwn(nodes, id));
    if (ids.length) out[k] = [...new Set(ids)];
  }
  return out;
}
function cleanTagMap(m) {
  const out = {};
  if (!isObj(m)) return out;
  for (const [k, v] of Object.entries(m)) {
    if (!plainKey(k) || !Array.isArray(v)) continue;
    const tags = [...new Set(v.filter((t) => typeof t === 'string').map(cleanTag).filter(Boolean))].slice(0, 100);
    if (tags.length) out[k] = tags;
  }
  return out;
}
const cleanTagList = (l) => (Array.isArray(l) ? [...new Set(l.filter((t) => typeof t === 'string').map(cleanTag).filter(Boolean))].slice(0, 300) : null);

export function importSession(obj) {
  if (!isObj(obj) || obj.app !== 'deckhand') throw new Error('That isn’t a Deckhand session file.');
  let tree;
  try { tree = cleanTree(obj.tree); } catch { throw new Error('That session file is damaged (its piles don’t add up), so it wasn’t loaded.'); }
  // everything checked: now replace
  state.tree = tree;
  state.assign = cleanAssign(obj.assign, tree.nodes);
  state.photoTags = cleanTagMap(obj.photoTags);
  state.tagList = cleanTagList(obj.tagList) || state.tagList;
  for (const t of Object.values(QUICK)) if (!state.tagList.includes(t)) state.tagList.push(t);
  state.savedAt = Number.isFinite(obj.savedAt) ? obj.savedAt : Date.now();
  for (const p of photos) {
    const valid = (state.assign[p.key] || []).filter((id) => state.tree.nodes[id]);
    state.assign[p.key] = valid.length ? valid : [rootId()];
  }
  writeNow();
  changed('tree');
}
export function changed(what) { index = null; save(); emit(what); }

// ---------- tree ----------
export const node = (id) => state.tree.nodes[id];
export const rootId = () => state.tree.root;
/** Child piles in display order. */
export function kidsOf(id) { const n = node(id); return n.kids ? n.kids : n.yes ? [n.yes, n.rest] : []; }
export const isLeaf = (id) => kidsOf(id).length === 0;
export const isMulti = (id) => !!node(id).kids;

/** cfg: a name, or { name, out: 'folder'|'tag'|'stay', folderMode: 'sub'|'custom', folderPath }
 *  'stay': no folder and no tag of its own (photos stay where they are / in the parent's folder). */
const asCfg = (c) => (typeof c === 'string' ? { name: c } : c || {});

function newNode(cfg, parent, side, fallback) {
  cfg = asCfg(cfg);
  const n = { id: 'n' + uid(), name: (cfg.name || '').trim() || fallback, parent, side, yes: null, rest: null };
  applyOut(n, cfg);
  state.tree.nodes[n.id] = n;
  return n.id;
}

function applyOut(n, cfg) {
  n.out = cfg.out === 'tag' || cfg.out === 'stay' ? cfg.out : 'folder';
  n.folderMode = cfg.folderMode === 'custom' && cleanPath(cfg.folderPath) ? 'custom' : 'sub';
  n.folderPath = n.folderMode === 'custom' ? cleanPath(cfg.folderPath, true) : '';
  // a folder picked in pCloud: files go there even when the photos come from this device
  n.cloud = n.folderMode === 'custom' && !!cfg.cloud;
  if (n.cloud && !n.folderPath.startsWith('/')) n.folderPath = '/' + n.folderPath;
}

/** "/Pictures//Memes/ " → "/Pictures/Memes" (leading slash kept only if keepLead). */
export function cleanPath(p, keepLead = false) {
  if (!p) return '';
  const lead = keepLead && /^\s*\//.test(p);
  const segs = String(p).split(/[\\/]/).map((x) => x.trim()).filter((x) => x && !/^\.+$/.test(x)).map(safeName);
  return segs.length ? (lead ? '/' : '') + segs.join('/') : '';
}

export function split(id, yes, rest, silent) {
  const n = node(id);
  if (!isLeaf(id)) return;
  n.yes = newNode(yes, id, 'yes', 'Yes');
  n.rest = newNode(rest, id, 'rest', 'Other');
  if (!silent) changed('tree');
}

/** Split into several named piles (tap / drag to sort; one photo can go to several). */
export function splitMulti(id, cfgs) {
  const n = node(id);
  if (!isLeaf(id)) return;
  const seen = new Set();
  const clean = cfgs.map(asCfg).filter((c) => {
    const nm = (c.name || '').trim();
    if (!nm || seen.has(nm)) return false;
    seen.add(nm); return true;
  });
  if (clean.length < 2) return;
  n.kids = clean.map((c) => newNode(c, id, 'pick', 'Pile'));
  changed('tree');
}

export function addPick(id, cfg) {
  const n = node(id);
  cfg = asCfg(cfg);
  if (!n.kids || !(cfg.name || '').trim()) return;
  n.kids.push(newNode(cfg, id, 'pick', 'Pile'));
  changed('tree');
}

/** Change a pile's name / folder-or-tag settings. */
export function configure(id, cfg) {
  const n = node(id);
  if (cfg.name && cfg.name.trim()) n.name = cfg.name.trim();
  applyOut(n, cfg);
  changed('tree');
}

function subtree(id, out = new Set()) { out.add(id); for (const k of kidsOf(id)) subtree(k, out); return out; }

/** Send every photo in the given nodes back to `to`. */
function collapseInto(gone, to) {
  for (const [k, places] of Object.entries(state.assign)) {
    if (!places.some((p) => gone.has(p))) continue;
    state.assign[k] = [...new Set(places.map((p) => (gone.has(p) ? to : p)))];
  }
  for (const g of gone) if (g !== to) delete state.tree.nodes[g];
}

/** Remove a split; all photos below it come back to this pile to be re-sorted. */
export function unsplit(id) {
  if (isLeaf(id)) return;
  const gone = new Set();
  for (const k of kidsOf(id)) subtree(k, gone);
  collapseInto(gone, id);
  const n = node(id);
  n.yes = n.rest = null;
  delete n.kids;
  changed('tree');
}

/** Remove one pile of a multi split; its photos go back to the parent to be sorted again. */
export function removePick(id) {
  const n = node(id), parent = node(n.parent);
  if (!parent?.kids || parent.kids.length <= 2) return;
  collapseInto(subtree(id), parent.id);
  parent.kids = parent.kids.filter((k) => k !== id);
  changed('tree');
}

export function swapSides(id) {
  const n = node(id);
  if (!n.yes) return;
  const y = node(n.yes), r = node(n.rest);
  [n.yes, n.rest] = [n.rest, n.yes];
  y.side = 'rest'; r.side = 'yes';
  changed('tree');
}

export function rename(id, name) { node(id).name = name.trim() || node(id).name; changed('tree'); }

/** Piles from the top down to `id` that mean something for a photo sitting on `id`
 *  (skips the root and split "rest" piles, which are pass-through). */
function chain(id, asSplit = false) {
  const out = [];
  const leaf = !asSplit && isLeaf(id);
  for (let n = node(id); n && n.parent; n = node(n.parent)) {
    if (n.side === 'rest' && !(n.id === id && leaf)) continue;
    out.unshift(n);
  }
  return out;
}
export const outOf = (n) => (n.out === 'tag' || n.out === 'stay' ? n.out : 'folder');
/** Does this pile make a folder, a tag or nothing ('stay')? 'pass' for split rest piles, 'none' for the root. */
export function roleOf(id) {
  const n = node(id);
  if (!n.parent) return 'none';
  if (n.side === 'rest' && !isLeaf(id)) return 'pass';
  return outOf(n);
}

/**
 * Where photos on this pile go: { anchor, segs } or null to leave them where they are.
 * anchor 'base'   = inside the output folder (Sorted/…) in the opened folder
 *        'source' = a custom path, relative to the opened folder
 *        'root'   = a custom path starting with "/" (pCloud: from the top of your pCloud)
 */
export function folderOf(id, { flatten = true, asSplit = false } = {}) {
  let cur = null;
  for (const n of chain(id, asSplit)) {
    if (outOf(n) !== 'folder') continue;
    if (n.folderMode === 'custom' && n.folderPath) {
      cur = { anchor: n.cloud ? 'cloud' : n.folderPath.startsWith('/') ? 'root' : 'source', segs: n.folderPath.split('/').filter(Boolean) };
    } else {
      cur = cur ? { ...cur, segs: [...cur.segs, safeName(n.name)] } : { anchor: 'base', segs: [safeName(n.name)] };
    }
  }
  if (cur && flatten && !state.settings.nested && cur.anchor === 'base') cur = { ...cur, segs: cur.segs.slice(-1) };
  return cur;
}

/** Keyword chains for a photo on this pile.
 *  all:      every meaningful pile name, e.g. ['Main','Family']
 *  required: one chain per TAG pile (these must be written, or the sorting is lost) */
export function keywordsOf(id) {
  const piles = chain(id).filter((n) => outOf(n) !== 'stay'); // "nothing" piles give no tags at all
  const names = piles.map((n) => n.name);
  const required = [];
  piles.forEach((n, i) => { if (outOf(n) === 'tag') required.push(names.slice(0, i + 1)); });
  return { all: names, required };
}

/** All nodes depth-first, in display order. */
export function walkTree(fn, id = rootId(), d = 0) {
  fn(node(id), d);
  for (const k of kidsOf(id)) walkTree(fn, k, d + 1);
}

export function inSubtree(id, top) { for (let n = node(id); n; n = node(n.parent)) if (n.id === top) return true; return false; }

// ---------- photos ----------
export function setPhotos(list) {
  photos.length = 0; byKey.clear();
  for (const p of list) {
    if (byKey.has(p.key)) continue;
    photos.push(p); byKey.set(p.key, p);
    const valid = (state.assign[p.key] || []).filter((id) => state.tree.nodes[id]);
    state.assign[p.key] = valid.length ? valid : [rootId()];
  }
  changed('photos');
}

export function removePhotos(keys) {
  const kill = new Set(keys);
  for (let i = photos.length - 1; i >= 0; i--) if (kill.has(photos[i].key)) { byKey.delete(photos[i].key); photos.splice(i, 1); }
  for (const k of kill) { delete state.assign[k]; delete state.photoTags[k]; }
  changed('photos');
}

export const placesOf = (key) => state.assign[key] || [rootId()];

function buildIndex() {
  index = new Map();
  for (const p of photos) {
    for (const id of placesOf(p.key)) {
      if (!index.has(id)) index.set(id, []);
      index.get(id).push(p.key);
    }
  }
}

/** Photos sitting directly on this pile. */
export function at(id) { if (!index) buildIndex(); return index.get(id) || []; }

/** Distinct photos anywhere in this pile's subtree. */
export function keysUnder(id) {
  const seen = new Set();
  const out = [];
  (function walk(x) {
    for (const k of at(x)) if (!seen.has(k)) { seen.add(k); out.push(k); }
    for (const c of kidsOf(x)) walk(c);
  })(id);
  return out;
}
export const countUnder = (id) => keysUnder(id).length;

/** Split piles with photos still waiting to be sorted (breadth-first = level by level). */
export function pendingPiles() {
  const out = [];
  const q = [rootId()];
  while (q.length) {
    const id = q.shift();
    const kids = kidsOf(id);
    if (kids.length) {
      if (at(id).length) out.push(id);
      q.push(...kids);
    }
  }
  return out;
}

export function totalPending() { return pendingPiles().reduce((s, id) => s + at(id).length, 0); }

/** Replace the photo's place `from` with one or more piles. */
export function relocate(key, from, to) {
  const places = placesOf(key);
  const targets = Array.isArray(to) ? to : [to];
  const i = places.indexOf(from);
  const next = i >= 0 ? [...places.slice(0, i), ...targets, ...places.slice(i + 1)] : [...places, ...targets];
  state.assign[key] = [...new Set(next)];
  index = null; save();
}

export function setPlaces(key, places) { state.assign[key] = [...new Set(places)]; index = null; save(); }

export function orderKeys(keys) {
  const list = keys.map((k) => byKey.get(k)).filter(Boolean);
  const o = state.settings.order;
  if (o === 'name') list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  else if (o === 'shuffle') for (let i = list.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [list[i], list[j]] = [list[j], list[i]]; }
  else list.sort((a, b) => (a.mtime || 0) - (b.mtime || 0) || a.name.localeCompare(b.name));
  return list.map((p) => p.key);
}

// ---------- tags (extra labels, independent of piles) ----------
export const tagsOf = (key) => state.photoTags[key] || [];

export function toggleTag(key, tag) {
  const cur = new Set(tagsOf(key));
  if (cur.has(tag)) cur.delete(tag); else cur.add(tag);
  if (cur.size) state.photoTags[key] = state.tagList.filter((t) => cur.has(t)).concat([...cur].filter((t) => !state.tagList.includes(t)));
  else delete state.photoTags[key];
  save();
  return cur.has(tag);
}

export function cleanTag(name) { return String(name).replace(/[;|,\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40); }

export function addTag(name) {
  const t = cleanTag(name);
  if (t && !state.tagList.includes(t)) { state.tagList.push(t); save(); }
  return t;
}

export function removeTag(tag) {
  state.tagList = state.tagList.filter((t) => t !== tag);
  for (const [k, list] of Object.entries(state.photoTags)) {
    const next = list.filter((t) => t !== tag);
    if (next.length) state.photoTags[k] = next; else delete state.photoTags[k];
  }
  changed('tags');
}

/** tag -> keys of photos on the desk that have it, in tag-list order. */
export function tagUsage() {
  const m = new Map(state.tagList.map((t) => [t, []]));
  for (const p of photos) for (const t of tagsOf(p.key)) { if (!m.has(t)) m.set(t, []); m.get(t).push(p.key); }
  return m;
}

/** Photos in tag piles that would lose their sorting if tags aren't written. */
export function needsTagWrite() {
  let n = 0;
  for (const p of photos) if (placesOf(p.key).some((id) => keywordsOf(id).required.length)) n++;
  return n;
}

export function resetAll() {
  localStorage.removeItem(KEY);
  state.assign = {};
  state.photoTags = {};
  state.tagList = [...DEFAULT_TAGS];
  state.source = null;
  freshTree();
  for (const p of photos) state.assign[p.key] = [rootId()];
  changed('tree');
}

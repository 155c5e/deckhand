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
// Folder paths: "yes" and "pick" piles add a folder level; "rest" piles are pass-through,
// except a rest pile that is a leaf, which becomes a folder itself. So
//   Main | Other → Memes | Other → Screenshots | Misc
// gives folders  Main/  Memes/  Screenshots/  Misc/   (not Other/Other/Other/Misc).

import { uid, debounce, safeName } from './util.js';

const KEY = 'deckhand.v1';

export const DEFAULT_TAGS = ['needs-editing', 'wrong-date', 'favorite', 'duplicate', 'blurry', 'to-print', 'private'];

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
    writeTags: false,
  },
  pcloud: { token: '', tokenType: 'access_token', host: 'api.pcloud.com', clientId: '' },
  source: null,        // { type:'local', label, hasHandle } | { type:'pcloud', folderId, path }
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
      if (s.tree) state.tree = s.tree;
      if (s.assign) state.assign = s.assign;
      if (Array.isArray(s.tagList)) state.tagList = s.tagList;
      if (s.photoTags) state.photoTags = s.photoTags;
      Object.assign(state.settings, s.settings || {});
      Object.assign(state.pcloud, s.pcloud || {});
      state.source = s.source || null;
    }
  } catch (e) { console.warn('state load failed', e); }
  if (!state.tree || !state.tree.nodes[state.tree.root]) freshTree();
  // older saves stored a single pile id per photo
  for (const [k, v] of Object.entries(state.assign)) if (typeof v === 'string') state.assign[k] = [v];
}

const persist = debounce(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      tree: state.tree, assign: state.assign, tagList: state.tagList, photoTags: state.photoTags,
      settings: state.settings, pcloud: state.pcloud, source: state.source,
    }));
  } catch (e) { console.warn('state save failed', e); }
}, 250);

export function save() { persist(); }
export function changed(what) { index = null; save(); emit(what); }

// ---------- tree ----------
export const node = (id) => state.tree.nodes[id];
export const rootId = () => state.tree.root;
/** Child piles in display order. */
export function kidsOf(id) { const n = node(id); return n.kids ? n.kids : n.yes ? [n.yes, n.rest] : []; }
export const isLeaf = (id) => kidsOf(id).length === 0;
export const isMulti = (id) => !!node(id).kids;

function newNode(name, parent, side, fallback) {
  const n = { id: 'n' + uid(), name: name.trim() || fallback, parent, side, yes: null, rest: null };
  state.tree.nodes[n.id] = n;
  return n.id;
}

export function split(id, yesName, restName, silent) {
  const n = node(id);
  if (!isLeaf(id)) return;
  n.yes = newNode(yesName, id, 'yes', 'Yes');
  n.rest = newNode(restName, id, 'rest', 'Other');
  if (!silent) changed('tree');
}

/** Split into several named piles (tap / drag to sort; one photo can go to several). */
export function splitMulti(id, names) {
  const n = node(id);
  if (!isLeaf(id)) return;
  const clean = [...new Set(names.map((s) => s.trim()).filter(Boolean))];
  if (clean.length < 2) return;
  n.kids = clean.map((nm) => newNode(nm, id, 'pick', 'Pile'));
  changed('tree');
}

export function addPick(id, name) {
  const n = node(id);
  if (!n.kids || !name.trim()) return;
  n.kids.push(newNode(name, id, 'pick', 'Pile'));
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

/** Folder segments for photos sitting on this pile. Empty = leave the photo where it is. */
export function pathOf(id, full = false) {
  const segs = [];
  const leaf = isLeaf(id);
  for (let n = node(id); n && n.parent; n = node(n.parent)) {
    if (n.side === 'yes' || n.side === 'pick' || (n.id === id && leaf)) segs.unshift(safeName(n.name));
  }
  if (!full && !state.settings.nested && segs.length) return [segs[segs.length - 1]];
  return segs;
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

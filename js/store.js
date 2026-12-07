// App state: the sorting tree, which photo sits in which pile, settings, and persistence.
//
// The tree is binary. Every pile can be "split": swiping RIGHT sends a photo to the
// named new pile ("yes" side), swiping LEFT sends it to "the rest" ("rest" side).
// A photo always sits on exactly one pile. On a split pile it is "waiting to be sorted";
// on an unsplit pile (a leaf) it is filed.
//
// Folder paths: only "yes" piles add a folder level; "rest" piles are pass-through,
// except a rest pile that is a leaf, which becomes a folder itself. So
//   Main | Other → Memes | Other → Screenshots | Misc
// gives folders  Main/  Memes/  Screenshots/  Misc/   (not Other/Other/Other/Misc).

import { uid, debounce, safeName } from './util.js';

const KEY = 'deckhand.v1';

const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export function emit(what = 'change') { for (const fn of listeners) fn(what); }

export const state = {
  tree: null,          // { root, nodes: {id: {id,name,parent,side,yes,rest}} }
  assign: {},          // photoKey -> nodeId (persisted)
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
  source: null,        // { type:'local', label, hasHandle } | { type:'pcloud', folderId, path, recursive }
};

/** In-memory only: the photos currently on the desk. */
export const photos = [];
export const byKey = new Map();
let index = null; // nodeId -> keys[]

export function freshTree() {
  const root = { id: 'root', name: 'Photo box', parent: null, side: 'root', yes: null, rest: null };
  const t = { root: 'root', nodes: { root } };
  state.tree = t;
  split('root', 'Main', 'Other', true);
  return t;
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s.tree) state.tree = s.tree;
      if (s.assign) state.assign = s.assign;
      Object.assign(state.settings, s.settings || {});
      Object.assign(state.pcloud, s.pcloud || {});
      state.source = s.source || null;
    }
  } catch (e) { console.warn('state load failed', e); }
  if (!state.tree || !state.tree.nodes[state.tree.root]) freshTree();
}

const persist = debounce(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      tree: state.tree, assign: state.assign, settings: state.settings, pcloud: state.pcloud, source: state.source,
    }));
  } catch (e) { console.warn('state save failed', e); }
}, 250);

export function save() { persist(); }
export function changed(what) { index = null; save(); emit(what); }

// ---------- tree ----------
export const node = (id) => state.tree.nodes[id];
export const rootId = () => state.tree.root;
export const isLeaf = (id) => !node(id).yes;

export function split(id, yesName, restName, silent) {
  const n = node(id);
  if (n.yes) return;
  const yes = { id: 'n' + uid(), name: yesName.trim() || 'Yes', parent: id, side: 'yes', yes: null, rest: null };
  const rest = { id: 'n' + uid(), name: restName.trim() || 'Other', parent: id, side: 'rest', yes: null, rest: null };
  state.tree.nodes[yes.id] = yes;
  state.tree.nodes[rest.id] = rest;
  n.yes = yes.id; n.rest = rest.id;
  if (!silent) changed('tree');
}

/** Remove a split; all photos below it come back to this pile to be re-sorted. */
export function unsplit(id) {
  const n = node(id);
  if (!n.yes) return;
  const gone = new Set();
  (function walk(x) { gone.add(x); const m = node(x); if (m.yes) { walk(m.yes); walk(m.rest); } })(n.yes);
  (function walk(x) { gone.add(x); const m = node(x); if (m.yes) { walk(m.yes); walk(m.rest); } })(n.rest);
  for (const [k, v] of Object.entries(state.assign)) if (gone.has(v)) state.assign[k] = id;
  for (const g of gone) delete state.tree.nodes[g];
  n.yes = n.rest = null;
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

export function depth(id) { let d = 0; for (let n = node(id); n.parent; n = node(n.parent)) d++; return d; }

/** Folder segments for photos sitting on this pile. Empty = leave the photo where it is. */
export function pathOf(id, full = false) {
  const segs = [];
  const leaf = isLeaf(id);
  for (let n = node(id); n && n.parent; n = node(n.parent)) {
    if (n.side === 'yes' || (n.id === id && leaf)) segs.unshift(safeName(n.name));
  }
  if (!full && !state.settings.nested && segs.length) return [segs[segs.length - 1]];
  return segs;
}

/** All nodes in display order (depth-first, yes before rest). */
export function walkTree(fn, id = rootId(), d = 0) {
  fn(node(id), d);
  const n = node(id);
  if (n.yes) { walkTree(fn, n.yes, d + 1); walkTree(fn, n.rest, d + 1); }
}

export function allNodes() { const out = []; walkTree((n) => out.push(n)); return out; }
export function leaves() { return allNodes().filter((n) => !n.yes); }

// ---------- photos ----------
export function setPhotos(list) {
  photos.length = 0; byKey.clear();
  for (const p of list) {
    if (byKey.has(p.key)) continue;
    photos.push(p); byKey.set(p.key, p);
    const a = state.assign[p.key];
    if (!a || !state.tree.nodes[a]) state.assign[p.key] = rootId();
  }
  changed('photos');
}

export function removePhotos(keys) {
  const kill = new Set(keys);
  for (let i = photos.length - 1; i >= 0; i--) if (kill.has(photos[i].key)) { byKey.delete(photos[i].key); photos.splice(i, 1); }
  for (const k of kill) delete state.assign[k];
  changed('photos');
}

function buildIndex() {
  index = new Map();
  for (const p of photos) {
    const id = state.assign[p.key];
    if (!index.has(id)) index.set(id, []);
    index.get(id).push(p.key);
  }
}

/** Photos sitting directly on this pile. */
export function at(id) { if (!index) buildIndex(); return index.get(id) || []; }

/** Photos anywhere in this pile's subtree. */
export function countUnder(id) {
  const n = node(id);
  return at(id).length + (n.yes ? countUnder(n.yes) + countUnder(n.rest) : 0);
}

/** Keys in the subtree, most-recent-assigned last isn't tracked, so just subtree order. */
export function keysUnder(id, out = []) {
  out.push(...at(id));
  const n = node(id);
  if (n.yes) { keysUnder(n.yes, out); keysUnder(n.rest, out); }
  return out;
}

/** Split piles with photos still waiting to be swiped (breadth-first = level by level). */
export function pendingPiles() {
  const out = [];
  const q = [rootId()];
  while (q.length) {
    const id = q.shift();
    const n = node(id);
    if (n.yes) {
      if (at(id).length) out.push(id);
      q.push(n.yes, n.rest);
    }
  }
  return out;
}

export function totalPending() { return pendingPiles().reduce((s, id) => s + at(id).length, 0); }

export function move(key, toId) { state.assign[key] = toId; index = null; save(); }

export function orderKeys(keys) {
  const list = keys.map((k) => byKey.get(k)).filter(Boolean);
  const o = state.settings.order;
  if (o === 'name') list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  else if (o === 'shuffle') for (let i = list.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [list[i], list[j]] = [list[j], list[i]]; }
  else list.sort((a, b) => (a.mtime || 0) - (b.mtime || 0) || a.name.localeCompare(b.name));
  return list.map((p) => p.key);
}

export function resetAll() {
  localStorage.removeItem(KEY);
  state.assign = {};
  state.source = null;
  freshTree();
  for (const p of photos) state.assign[p.key] = rootId();
  changed('tree');
}

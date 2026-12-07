// The desk: where your photo box and the tree of manila folders live.

import { el, $, plural, hashRand, fmtDate, fmtBytes } from './util.js';
import {
  state, photos, byKey, node, rootId, isLeaf, at, countUnder, pathOf, split, unsplit, swapSides,
  rename, walkTree, pendingPiles, totalPending, keysUnder, move, changed,
} from './store.js';
import { thumbUrl, thumbUrlSync, local, displayUrlAsync } from './sources.js';
import { icon, sheet, ask, confirmBox, toast, lightbox } from './dialogs.js';
import { basePath } from './apply.js';

let actions = {}; // injected from main: openDeck, openSource, openApply, openSettings, reopenLocal, reloadPcloud

export function initDesk(a) {
  actions = a;
  const root = $('#desk');
  root.replaceChildren(
    el('header.topbar',
      el('div.plate', el('span.plate-title', 'Deckhand'), el('span.plate-sub', 'photo sorting desk')),
      el('button.icon-btn', { 'aria-label': 'Settings', onclick: () => actions.openSettings() }, icon('gear'))),
    el('main.desk-scroll', el('div.desk-inner#desk-inner')),
    el('footer.dock#dock'),
  );
}

export function renderDesk() {
  const inner = $('#desk-inner');
  if (!inner) return;
  const scroll = inner.parentElement.scrollTop;
  inner.replaceChildren(sourceCard(), treeSection(), deskNote());
  inner.parentElement.scrollTop = scroll;
  renderDock();
}

// ---------------------------------------------------------------- source card

function sourceCard() {
  const src = state.source;
  if (!photos.length) {
    const card = el('div.source-card.index-card.empty-box',
      shoebox(),
      el('h2', src ? 'Pick up where you left off' : 'Your photo box is empty'));
    if (src?.type === 'local' && src.hasHandle && local.canPickDirectory) {
      card.append(el('p.src-hint', `Reopen “${src.label}” to keep sorting.`),
        el('div.src-actions', { style: { justifyContent: 'center' } },
          el('button.btn.primary', { onclick: () => actions.reopenLocal() }, icon('folder'), 'Reopen folder'),
          el('button.btn', { onclick: () => actions.openSource() }, 'Something else')));
    } else if (src?.type === 'local') {
      card.append(el('p.src-hint', `Choose “${src.label}” again — your sorting so far is remembered.`),
        el('div.src-actions', { style: { justifyContent: 'center' } },
          el('button.btn.primary', { onclick: () => actions.openSource() }, icon('images'), 'Load photos')));
    } else if (src?.type === 'pcloud') {
      card.append(el('p.src-hint', `pCloud · ${src.path}`),
        el('div.src-actions', { style: { justifyContent: 'center' } },
          el('button.btn.primary', { onclick: () => actions.reloadPcloud() }, icon('refresh'), 'Load from pCloud'),
          el('button.btn', { onclick: () => actions.openSource() }, 'Something else')));
    } else {
      card.append(el('p.src-hint', 'Tip in a folder of photos from your phone or from pCloud, then swipe through them like a deck of prints.'),
        el('div.src-actions', { style: { justifyContent: 'center' } },
          el('button.btn.primary', { onclick: () => actions.openSource() }, icon('images'), 'Add photos')));
    }
    return card;
  }
  const where = src?.type === 'pcloud' ? ['cloud', `pCloud · ${src.path}`] : ['phone', src?.label || 'This device'];
  const size = photos.reduce((s, p) => s + (p.size || 0), 0);
  return el('div.source-card.index-card',
    el('h2', 'Photo box'),
    el('div.src-line', icon(where[0]), el('span', where[1])),
    el('div.src-line', icon('images'), el('span', `${plural(photos.length, 'photo')} · ${fmtBytes(size)}`)),
    el('div.src-actions',
      el('button.btn.small', { onclick: () => actions.openSource() }, 'Change source'),
      src?.type === 'pcloud' ? el('button.btn.small', { onclick: () => actions.reloadPcloud() }, icon('refresh'), 'Refresh') : null));
}

function shoebox() {
  // A little cardboard box with prints poking out, drawn in SVG.
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 150 96'); s.setAttribute('class', 'shoebox');
  s.innerHTML = `
    <g transform="rotate(-8 50 40)"><rect x="30" y="8" width="40" height="46" fill="#fbf8f0" stroke="#d6ccb4"/><rect x="34" y="12" width="32" height="32" fill="#7a9bb8"/><path d="M34 44l10-12 8 8 6-6 8 10z" fill="#4c6a52"/></g>
    <g transform="rotate(7 100 40)"><rect x="78" y="6" width="40" height="46" fill="#fbf8f0" stroke="#d6ccb4"/><rect x="82" y="10" width="32" height="32" fill="#d9a066"/><circle cx="104" cy="20" r="5" fill="#f6e3a8"/></g>
    <g transform="rotate(-2 75 40)"><rect x="55" y="2" width="40" height="46" fill="#fbf8f0" stroke="#d6ccb4"/><rect x="59" y="6" width="32" height="32" fill="#9c7bb0"/></g>
    <path d="M14 40h122l-8 52H22z" fill="#c69a5c"/><path d="M14 40h122l-4 10H18z" fill="#a87b40"/><path d="M22 92h106" stroke="#8a6230" stroke-width="2"/>
    <rect x="56" y="58" width="38" height="16" rx="2" fill="#f4ecd8" opacity=".85"/><path d="M61 66h28" stroke="#9a8a6a" stroke-width="2" stroke-dasharray="3 2"/>`;
  return s;
}

// ---------------------------------------------------------------- tree

function treeSection() {
  const wrap = el('section');
  wrap.append(el('div.section-label', el('span.tape', 'Your piles'), el('small', 'swipe right → named pile · left ← the rest')));
  let n = 0;
  const build = (id) => {
    const nd = node(id);
    const box = el('div.node', { 'data-id': id });
    box.append(folderCard(id, n++));
    if (nd.yes) box.append(el('div.children', build(nd.yes), build(nd.rest)));
    return box;
  };
  wrap.append(el('div.tree', build(rootId())));
  return wrap;
}

function folderCard(id, n) {
  const nd = node(id);
  const leaf = isLeaf(id);
  const here = at(id).length;
  const total = countUnder(id);
  const pending = !leaf ? here : 0;
  const path = pathOf(id);
  const isRoot = id === rootId();

  const tabText = isRoot ? 'Photo box' : nd.name;
  const sideMark = nd.side === 'yes' ? '→' : nd.side === 'rest' ? '←' : '';
  const f = el('div.folder', {
    class: [isRoot && 'is-root', !leaf && 'is-split', pending && 'has-pending'].filter(Boolean).join(' '),
    style: { '--n': n },
  },
  el('div.folder-tab', sideMark ? el('span.side-mark', sideMark) : null, tabText));

  const stack = miniStack(keysUnder(id).slice(0, 3), total ? null : (leaf ? 'empty' : '—'));
  stack.addEventListener('click', () => browsePile(id));
  stack.setAttribute('aria-label', `Browse ${tabText}`);

  const info = el('div.folder-info', el('div.folder-count', total ? plural(total, 'photo') : 'empty'));
  if (!leaf) {
    info.append(el('div.folder-meta', icon('split'), `${node(nd.yes).name} → · ← ${node(nd.rest).name}`));
    if (pending) info.append(el('div.folder-meta.pending', icon('play'), `${plural(pending, 'photo')} waiting here`));
  } else if (path.length) {
    info.append(el('div.folder-meta', icon('folder'), [...basePath(), ...path].join(' / ')));
  } else {
    info.append(el('div.folder-meta', 'Split this to start sorting'));
  }

  const acts = el('div.folder-actions');
  if (pending) acts.append(el('button.btn.small.primary', { onclick: () => actions.openDeck(id) }, icon('play'), `Sort ${pending}`));
  if (leaf) acts.append(el('button.btn.small', { onclick: () => splitDialog(id) }, icon('split'), isRoot ? 'Split' : 'Add level'));
  acts.append(el('span.spacer'), el('button.btn.small', { 'aria-label': 'More', onclick: () => nodeMenu(id) }, icon('more')));

  f.append(el('div.folder-body', stack, info, acts));
  return f;
}

export function miniStack(keys, emptyText) {
  const s = el('button.mini-stack', { type: 'button' });
  if (!keys.length) { s.append(el('div.empty', emptyText || 'empty')); return s; }
  const offs = [[-12, 4, -9], [10, 2, 7], [0, -2, -1]];
  keys.slice(0, 3).reverse().forEach((k, i, arr) => {
    const o = offs[3 - arr.length + i];
    s.append(printEl(k, { x: o[0] + 'px', y: o[1] + 'px', r: (o[2] + (hashRand(k) - .5) * 5).toFixed(1) + 'deg' }));
  });
  return s;
}

export function printEl(key, pos = {}) {
  const p = byKey.get(key);
  const ph = el('div.ph');
  const pr = el('div.print', { style: { '--x': pos.x || '0px', '--y': pos.y || '0px', '--r': pos.r || '0deg' } }, ph);
  if (!p) { pr.classList.add('blank'); return pr; }
  const sync = thumbUrlSync(p);
  if (sync) ph.style.backgroundImage = `url("${sync}")`;
  else thumbUrl(p).then((u) => { if (u) ph.style.backgroundImage = `url("${u}")`; else pr.classList.add('blank'); });
  return pr;
}

function deskNote() {
  const pend = pendingPiles();
  const msg = el('div.desk-note');
  if (!photos.length) {
    msg.append('How it works: every pile can be ', el('b', 'split in two'), '. Swipe right for the new pile, left for “the rest”. Keep splitting the rest until all that’s left is your Miscellaneous pile. Then file everything away into folders, or just tag the files.');
  } else if (pend.length) {
    msg.append(el('b', plural(totalPending(), 'photo')), ' still waiting. Sort level by level, and add a new level whenever a pile gets too mixed.');
  } else {
    msg.append('Everything is sorted. Add another level to any pile with ', el('b', 'Add level'), ', or press ', el('b', 'File away'), ' to move or tag the files.');
  }
  return msg;
}

function renderDock() {
  const dock = $('#dock');
  const pend = totalPending();
  const btns = [];
  if (photos.length && pend) btns.push(el('button.btn.primary', { onclick: () => actions.openDeck(pendingPiles()[0]) }, icon('play'), `Sort ${pend.toLocaleString()} waiting`));
  if (photos.length) btns.push(el('button.btn.brass', { onclick: () => actions.openApply() }, icon('folder'), 'File away'));
  dock.replaceChildren(...btns);
}

// ---------------------------------------------------------------- dialogs for piles

export async function splitDialog(id) {
  const nd = node(id);
  const isRoot = id === rootId();
  const v = await ask({
    title: `Split “${isRoot ? 'Photo box' : nd.name}”`,
    intro: `Swipe right sends a photo to the new pile, swipe left to the rest.${at(id).length ? ` The ${plural(at(id).length, 'photo')} here will be waiting to be swiped.` : ''}`,
    fields: [
      { name: 'yes', label: 'Swipe right → new pile', placeholder: 'e.g. Memes', required: true },
      { name: 'rest', label: '← Swipe left → the rest', value: nd.side === 'rest' ? nd.name : 'Other', placeholder: 'Other / Miscellaneous' },
    ],
    ok: 'Split',
  });
  if (!v) return false;
  split(id, v.yes, v.rest || 'Other');
  toast(`New level: ${v.yes} / ${v.rest || 'Other'}`);
  return true;
}

function nodeMenu(id) {
  const nd = node(id);
  const leaf = isLeaf(id);
  const isRoot = id === rootId();
  const items = [];
  const item = (ic, label, fn, cls = '') => items.push(el('button.menu-item', { class: cls, onclick: () => { s.close(); fn(); } }, icon(ic), label));
  if (at(id).length && !leaf) item('play', `Sort the ${at(id).length} waiting`, () => actions.openDeck(id));
  item('grid', 'Look through the photos', () => browsePile(id));
  if (!isRoot) item('pencil', 'Rename', async () => {
    const v = await ask({ title: 'Rename pile', fields: [{ name: 'name', label: 'Name', value: nd.name, required: true }], ok: 'Rename' });
    if (v) rename(id, v.name);
  });
  if (leaf) item('split', 'Add a level (split this pile)', () => splitDialog(id));
  else {
    item('swap', 'Swap left and right', () => swapSides(id));
    item('merge', 'Remove this level', async () => {
      const n = keysUnder(id).length - at(id).length;
      const ok = await confirmBox({
        title: 'Remove this level?',
        text: `“${node(nd.yes).name}” and “${node(nd.rest).name}”${hasDeeper(id) ? ' (and every level under them)' : ''} go away. ${n ? `Their ${plural(n, 'photo')} come back here to be sorted again.` : ''}`,
        ok: 'Remove level', danger: true,
      });
      if (ok) unsplit(id);
    }, 'danger');
  }
  const s = sheet({ title: isRoot ? 'Photo box' : nd.name, body: el('div.menu-list', items) });
}

function hasDeeper(id) { const n = node(id); return !isLeaf(n.yes) || !isLeaf(n.rest); }

export function browsePile(id) {
  const nd = node(id);
  const keys = keysUnder(id);
  const grid = el('div.grid');
  let shown = 0;
  const more = el('button.btn.wide', { style: { marginTop: '14px' }, onclick: () => page() }, 'Show more');
  function page() {
    const slice = keys.slice(shown, shown + 90);
    shown += slice.length;
    for (const k of slice) {
      const pr = printEl(k, { r: ((hashRand(k) - .5) * 5).toFixed(1) + 'deg' });
      const b = el('button.print', { type: 'button', style: { '--r': pr.style.getPropertyValue('--r') }, onclick: () => photoMenu(k, () => s.close()) }, pr.firstChild);
      grid.append(b);
    }
    more.style.display = shown < keys.length ? '' : 'none';
  }
  const body = el('div', keys.length ? null : el('p.hand', 'Nothing in this pile yet.'), grid, more);
  const s = sheet({ title: `${id === rootId() ? 'Photo box' : nd.name} · ${keys.length}`, body });
  page();
}

function photoMenu(key, closeParent) {
  const p = byKey.get(key);
  const cur = state.assign[key];
  const list = el('div.menu-list');
  list.append(el('button.menu-item', { onclick: async () => lightbox(await displayUrlAsync(p), `${p.relPath} · ${fmtDate(p.mtime)} · ${fmtBytes(p.size)}`) }, icon('image'), 'View big'));
  list.append(el('h4', { style: { margin: '14px 10px 4px' } }, 'Move to'));
  walkTree((n, d) => {
    const label = n.id === rootId() ? 'Photo box (unsorted)' : n.name;
    list.append(el('button.menu-item', {
      class: n.id === cur ? 'current' : '',
      style: { paddingLeft: 10 + d * 16 + 'px' },
      onclick: () => { move(key, n.id); changed('photos'); s.close(); closeParent?.(); toast(`Moved to ${label}`); },
    }, icon(isLeaf(n.id) ? 'folder' : 'split'), label, el('small', isLeaf(n.id) ? '' : 'to sort')));
  });
  const s = sheet({ title: p.name, body: list });
}

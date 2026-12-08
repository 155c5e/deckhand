// The desk: where your photo box, the tree of manila folders and the tag shelf live.

import { el, $, plural, hashRand, fmtDate, fmtBytes, pileDepth } from './util.js';
import {
  state, photos, byKey, node, rootId, isLeaf, isMulti, kidsOf, at, countUnder, split, splitMulti,
  unsplit, swapSides, addPick, removePick, walkTree, pendingPiles, totalPending, keysUnder,
  relocate, placesOf, inSubtree, changed, tagsOf, toggleTag, tagUsage, folderOf, roleOf, QUICK,
} from './store.js';
import { thumbUrl, thumbUrlSync, local, displayUrlAsync } from './sources.js';
import { icon, sheet, confirmBox, toast, lightbox } from './dialogs.js';
import { branchEditor, pileSettings, folderLabel } from './branch.js';
import { saveProgress, savedLabel } from './session.js';
import { tagChip, openTagRack } from './tags.js';

let actions = {}; // injected from main: openDeck, openSource, openApply, openSettings, reopenLocal, reloadPcloud

export function initDesk(a) {
  actions = a;
  const root = $('#desk');
  root.replaceChildren(
    el('header.topbar',
      el('div.plate', el('span.plate-title', 'Deckhand'), el('span.plate-sub', 'photo sorting desk')),
      el('button.icon-btn.save-btn.viewer-btn#desk-viewer', { 'aria-label': 'Viewer: browse photos by tag', title: 'Viewer: browse by tag', onclick: () => actions.openViewer() }, icon('images')),
      el('button.icon-btn.save-btn#desk-save', { 'aria-label': 'Save progress', title: 'Save progress (nothing is filed)', onclick: () => saveProgress() }, icon('save')),
      el('button.icon-btn', { 'aria-label': 'Settings', onclick: () => actions.openSettings() }, icon('gear'))),
    el('main.desk-scroll', el('div.desk-inner#desk-inner')),
    el('footer.dock#dock'),
  );
}

export function renderDesk() {
  const inner = $('#desk-inner');
  if (!inner) return;
  const scroll = inner.parentElement.scrollTop;
  inner.replaceChildren(sourceCard(), treeSection(), tagShelf(), deskNote());
  inner.parentElement.scrollTop = scroll;
  const sv = $('#desk-save');
  if (sv) sv.hidden = !photos.length && !state.source;
  const vw = $('#desk-viewer');
  if (vw) vw.hidden = !photos.length;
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
    el('div.src-line.saved-line', icon('save'), el('span', savedLabel())),
    el('div.src-actions',
      el('button.btn.small', { onclick: () => saveProgress() }, icon('save'), 'Save progress'),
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
    const box = el('div.node', { 'data-id': id });
    box.append(folderCard(id, n++));
    const kids = kidsOf(id);
    if (kids.length) box.append(el('div.children', kids.map(build)));
    return box;
  };
  wrap.append(el('div.tree', build(rootId())));
  return wrap;
}

const pileName = (id) => (id === rootId() ? 'Photo box' : node(id).name);

function folderCard(id, n) {
  const nd = node(id);
  const leaf = isLeaf(id);
  const multi = isMulti(id);
  const here = at(id).length;
  const total = countUnder(id);
  const pending = !leaf ? here : 0;
  const isRoot = id === rootId();
  const role = roleOf(id);

  const sideMark = { yes: '→', rest: '←', pick: '•' }[nd.side] || '';
  const f = el('div.folder', {
    class: [isRoot && 'is-root', !leaf && 'is-split', multi && 'is-multi', pending && 'has-pending', role === 'tag' && 'is-tag', role === 'stay' && 'is-stay'].filter(Boolean).join(' '),
    style: { '--n': n },
  }, el('div.folder-tab', sideMark ? el('span.side-mark', sideMark) : null, role === 'tag' ? icon('tag') : role === 'stay' ? icon('stay') : null, pileName(id)));

  const stack = miniStack(keysUnder(id).slice(0, 3), total ? null : (leaf ? 'empty' : '—'), total);
  stack.addEventListener('click', () => browsePile(id));
  stack.setAttribute('aria-label', `Browse ${pileName(id)} (${plural(total, 'photo')})`);

  const info = el('div.folder-info', el('div.folder-count', total ? plural(total, 'photo') : 'empty'));
  const outMeta = () => {
    if (role === 'tag') {
      const where = folderOf(id);
      return el('div.folder-meta.out', icon('tag'), `tag “${nd.name}”`, where ? el('small', ` · in ${folderLabel(where)}`) : el('small', ' · stays put'));
    }
    if (role === 'folder') return el('div.folder-meta.out', icon('folder'), folderLabel(folderOf(id)));
    if (role === 'stay') {
      const where = folderOf(id);
      return el('div.folder-meta.out', icon('stay'), 'no tag', where ? el('small', ` · in ${folderLabel(where)}`) : el('small', ' · stays put'));
    }
    return null;
  };
  if (multi) {
    info.append(el('div.folder-meta', icon('grid'), kidsOf(id).map((k) => node(k).name).join(' · ')));
    if (pending) info.append(el('div.folder-meta.pending', icon('play'), `${plural(pending, 'photo')} waiting here`));
  } else if (!leaf) {
    info.append(el('div.folder-meta', icon('split'), `${node(nd.yes).name} → · ← ${node(nd.rest).name}`));
    if (pending) info.append(el('div.folder-meta.pending', icon('play'), `${plural(pending, 'photo')} waiting here`));
  } else if (!isRoot) {
    info.append(outMeta());
  } else {
    info.append(el('div.folder-meta', 'Split this to start sorting'));
  }

  const acts = el('div.folder-actions');
  if (pending) acts.append(el('button.btn.small.primary', { onclick: () => actions.openDeck(id) }, icon('play'), `Sort ${pending}`));
  if (leaf) acts.append(el('button.btn.small', { onclick: () => splitDialog(id) }, icon('split'), isRoot ? 'Split' : 'Add level'));
  if (multi) acts.append(el('button.btn.small', { onclick: () => addPickDialog(id) }, icon('folder'), 'Add pile'));
  acts.append(el('span.spacer'), el('button.btn.small', { 'aria-label': 'More', onclick: () => nodeMenu(id) }, icon('more')));

  f.append(el('div.folder-body', stack, info, acts));
  return f;
}

/** A fanned little stack of prints; `count` makes the pile visibly thicker. */
export function miniStack(keys, emptyText, count = keys.length) {
  const s = el('button.mini-stack', { type: 'button' });
  if (!keys.length) { s.append(el('div.empty', emptyText || 'empty')); return s; }
  const d = pileDepth(count, 16);
  s.style.setProperty('--d', d + 'px');
  if (d) s.append(pileBlock());
  const offs = [[-12, 4, -9], [10, 2, 7], [0, -2, -1]];
  keys.slice(0, 3).reverse().forEach((k, i, arr) => {
    const o = offs[3 - arr.length + i];
    s.append(printEl(k, { x: o[0] + 'px', y: o[1] - d / 2 + 'px', r: (o[2] + (hashRand(k) - .5) * 5).toFixed(1) + 'deg' }));
  });
  return s;
}

/** The paper edges of a pile under its top prints (height comes from --d). */
export const pileBlock = () => el('div.pile-block', { 'aria-hidden': 'true' });

export const isNsfw = (key) => state.settings.blurNsfw && tagsOf(key).includes(QUICK.nsfw);
export const isFav = (key) => tagsOf(key).includes(QUICK.fav);

export function printEl(key, pos = {}) {
  const p = byKey.get(key);
  const ph = el('div.ph');
  const pr = el('div.print', { style: { '--x': pos.x || '0px', '--y': pos.y || '0px', '--r': pos.r || '0deg' } }, ph);
  if (!p) { pr.classList.add('blank'); return pr; }
  if (isNsfw(key)) pr.classList.add('nsfw');
  if (isFav(key)) pr.classList.add('fav');
  const sync = thumbUrlSync(p);
  if (sync) ph.style.backgroundImage = `url("${sync}")`;
  else thumbUrl(p).then((u) => { if (u) ph.style.backgroundImage = `url("${u}")`; else pr.classList.add('blank'); });
  return pr;
}

// ---------------------------------------------------------------- tag shelf

function tagShelf() {
  const usage = tagUsage();
  const wrap = el('section.tag-shelf');
  wrap.append(el('div.section-label', el('span.tape', 'Tags'), el('small', photos.length ? 'tap a tag to browse its photos' : 'tie these onto photos while sorting'),
    photos.length ? el('button.btn.small.shelf-view', { onclick: () => actions.openViewer() }, icon('images'), 'Viewer') : null));
  const rack = el('div.tag-rack.paper-board');
  for (const [t, keys] of usage) {
    rack.append(tagChip(t, { count: keys.length, on: keys.length > 0, onclick: () => (keys.length ? actions.openViewer({ tags: [t] }) : toast(`No photos tagged “${t}” yet`)) }));
  }
  rack.append(el('button.ltag.add', { type: 'button', onclick: () => manageTags() }, el('span.ltag-hole'), icon('pencil'), el('span.ltag-text', 'Edit tags')));
  wrap.append(rack);
  return wrap;
}

function manageTags() { openTagRack(null, null, { manage: true }); }

function deskNote() {
  const pend = pendingPiles();
  const msg = el('div.desk-note');
  if (!photos.length) {
    msg.append('How it works: split a pile ', el('b', 'in two'), ' (swipe right / left) or into ', el('b', 'several piles'), ' (tap or drag onto a tray). Keep splitting until everything has a home, then file it all away into folders, or just tag the files.');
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

/** Split a pile: two-way (swipe) or several piles (tap / drag). Each new pile is a folder or a tag. */
export function splitDialog(id) {
  return new Promise((resolve) => {
    const nd = node(id);
    let mode = 'pair';
    let done = false;
    const yesEd = branchEditor({ parentId: id, badge: '→', placeholder: 'e.g. Memes', nameLabel: 'Swipe right: new pile' });
    const restEd = branchEditor({ parentId: id, badge: '←', cfg: { name: nd.side === 'rest' ? nd.name : 'Other' }, nameLabel: 'Swipe left: the rest' });
    const pairBox = el('div.branches',
      el('div.branch-head', 'Swipe right → new pile'), yesEd.el,
      el('div.branch-head', '← Swipe left → the rest'), restEd.el);
    const list = el('div.branches');
    const eds = [];
    const renumber = () => eds.forEach((e, i) => { e.el.querySelector('.branch-badge').textContent = i + 1; e.nameInput.placeholder = `Pile ${i + 1}`; });
    const addRow = () => {
      const ed = branchEditor({
        parentId: id, badge: eds.length + 1, placeholder: `Pile ${eds.length + 1}`, removable: true,
        onRemove: () => { if (eds.length <= 2) return; eds.splice(eds.indexOf(ed), 1); ed.el.remove(); renumber(); },
      });
      eds.push(ed); list.append(ed.el);
      return ed;
    };
    for (let i = 0; i < 3; i++) addRow();
    const multiBox = el('div', { hidden: true },
      list,
      el('button.btn.small', { type: 'button', style: { marginTop: '10px' }, onclick: () => addRow().focus() }, icon('folder'), 'Another pile'),
      el('p.muted', { style: { marginTop: '10px' } }, 'Tap a tray or drag the print onto it. Switch on “Several” in the deck to send one photo to more than one pile: it’s copied into each folder and gets every tag.'));

    const modeBtn = (m, title, sub, art) => el('button.mode', {
      type: 'button', 'data-mode': m, 'aria-pressed': m === mode ? 'true' : 'false',
      onclick: () => {
        mode = m;
        s.el.querySelectorAll('.mode').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === m ? 'true' : 'false'));
        pairBox.hidden = m !== 'pair'; multiBox.hidden = m !== 'multi';
        (m === 'pair' ? yesEd : eds[0]).focus();
      },
    }, el('span.mode-art', art), el('b', title), el('small', sub));

    const body = el('div',
      el('p.hand', at(id).length ? `The ${plural(at(id).length, 'photo')} here will be waiting to be sorted.` : 'How should this pile be sorted?'),
      el('div.modes',
        modeBtn('pair', 'Two piles', 'swipe right / left', el('span.mini-art', el('i'), el('i'))),
        modeBtn('multi', 'Several piles', 'tap or drag; can pick more than one', el('span.mini-art.many', el('i'), el('i'), el('i'), el('i')))),
      el('p.muted.branch-help', 'Each pile can be a ', el('b', 'folder'), ' (pick where it goes), a ', el('b', 'tag'), ' (files stay put and get a tag) or ', el('b', 'nothing'), ' (files stay put, no tag).'),
      pairBox, multiBox);

    const s = sheet({
      title: `Split “${pileName(id)}”`, body, className: 'wide',
      actions: [{ label: 'Cancel' }, { label: 'Split', primary: true, icon: 'split', onClick: () => submit() }],
      onClose: () => { if (!done) resolve(false); },
    });
    function submit() {
      if (mode === 'pair') {
        const y = yesEd.value(), r = restEd.value();
        if (!y.name) { yesEd.focus(); return false; }
        if (!r.name) r.name = 'Other';
        split(id, y, r);
        toast(`New level: ${y.name} / ${r.name}`);
      } else {
        const cfgs = eds.map((e) => e.value()).filter((c) => c.name);
        const names = [...new Set(cfgs.map((c) => c.name))];
        if (names.length < 2) { toast('Name at least two piles', { error: true }); return false; }
        splitMulti(id, cfgs);
        toast(`New level: ${names.join(' · ')}`);
      }
      done = true; resolve(true);
      return true;
    }
    s.body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); if (submit()) s.close(); } });
    setTimeout(() => yesEd.focus(), 350);
  });
}

function addPickDialog(id) {
  const ed = branchEditor({ parentId: id, placeholder: 'e.g. Travel' });
  const s = sheet({
    title: `Add a pile to “${pileName(id)}”`, body: el('div', ed.el),
    actions: [{ label: 'Cancel' }, {
      label: 'Add pile', primary: true, icon: 'check',
      onClick: () => {
        const v = ed.value();
        if (!v.name) { ed.focus(); return false; }
        addPick(id, v); toast(`Added “${v.name}”`);
        return true;
      },
    }],
  });
  s.body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); const v = ed.value(); if (v.name) { addPick(id, v); toast(`Added “${v.name}”`); s.close(); } } });
  setTimeout(() => ed.focus(), 350);
}

function nodeMenu(id) {
  const nd = node(id);
  const leaf = isLeaf(id);
  const isRoot = id === rootId();
  const parent = nd.parent ? node(nd.parent) : null;
  const items = [];
  const item = (ic, label, fn, cls = '') => items.push(el('button.menu-item', { class: cls, onclick: () => { s.close(); fn(); } }, icon(ic), label));
  if (at(id).length && !leaf) item('play', `Sort the ${at(id).length} waiting`, () => actions.openDeck(id));
  item('grid', 'Look through the photos', () => browsePile(id));
  if (!isRoot) item(roleOf(id) === 'tag' ? 'tag' : 'pencil', 'Name, folder, tag or nothing…', () => pileSettings(id));
  if (leaf) item('split', 'Add a level (split this pile)', () => splitDialog(id));
  else {
    if (isMulti(id)) item('folder', 'Add another pile', () => addPickDialog(id));
    else item('swap', 'Swap left and right', () => swapSides(id));
    item('merge', 'Remove this level', async () => {
      const n = keysUnder(id).length - at(id).length;
      const names = kidsOf(id).map((k) => `“${node(k).name}”`).join(', ');
      const ok = await confirmBox({
        title: 'Remove this level?',
        text: `${names}${kidsOf(id).some((k) => !isLeaf(k)) ? ' (and every level under them)' : ''} go away. ${n ? `Their ${plural(n, 'photo')} come back here to be sorted again.` : ''}`,
        ok: 'Remove level', danger: true,
      });
      if (ok) unsplit(id);
    }, 'danger');
  }
  if (parent?.kids && parent.kids.length > 2) {
    item('x', 'Remove just this pile', async () => {
      const n = countUnder(id);
      const ok = await confirmBox({ title: `Remove “${nd.name}”?`, text: n ? `Its ${plural(n, 'photo')} go back to “${pileName(parent.id)}” to be sorted again.` : 'It’s empty.', ok: 'Remove pile', danger: true });
      if (ok) removePick(id);
    }, 'danger');
  }
  const s = sheet({ title: pileName(id), body: el('div.menu-list', items) });
}

export function browsePile(id) { browseKeys(`${pileName(id)} · ${countUnder(id)}`, keysUnder(id), id); }

function browseKeys(title, keys, ctx) {
  const grid = el('div.grid');
  let shown = 0;
  const more = el('button.btn.wide', { style: { marginTop: '14px' }, onclick: () => page() }, 'Show more');
  function page() {
    const slice = keys.slice(shown, shown + 90);
    shown += slice.length;
    for (const k of slice) {
      const r = ((hashRand(k) - .5) * 5).toFixed(1) + 'deg';
      const pr = printEl(k, { r });
      const b = el('button.print', { type: 'button', class: [isNsfw(k) && 'nsfw', isFav(k) && 'fav'].filter(Boolean).join(' '), style: { '--r': r }, onclick: () => photoMenu(k, ctx, () => s.close()) }, pr.firstChild);
      if (tagsOf(k).length) b.append(el('span.grid-tag', icon('tag'), String(tagsOf(k).length)));
      grid.append(b);
    }
    more.style.display = shown < keys.length ? '' : 'none';
  }
  const body = el('div', keys.length ? null : el('p.hand', 'Nothing here yet.'), grid, more);
  const s = sheet({ title, body });
  page();
}

function photoMenu(key, ctx, closeParent) {
  const p = byKey.get(key);
  const places = placesOf(key);
  // The copy we're looking at: the one inside the browsed pile, else the first.
  const from = (ctx && places.find((pl) => inSubtree(pl, ctx))) || places[0];
  const list = el('div.menu-list');
  list.append(el('button.menu-item', { onclick: async () => lightbox(await displayUrlAsync(p), `${p.relPath} · ${fmtDate(p.mtime)} · ${fmtBytes(p.size)}`) }, icon('image'), 'View big'));

  const chips = el('div.tag-rack.compact');
  const drawChips = () => {
    const have = new Set(tagsOf(key));
    chips.replaceChildren(...state.tagList.map((t) => tagChip(t, { on: have.has(t), onclick: () => { toggleTag(key, t); drawChips(); changed('tags'); } })),
      el('button.ltag.add', { type: 'button', onclick: () => openTagRack(key, () => { drawChips(); }) }, el('span.ltag-hole'), icon('pencil'), el('span.ltag-text', 'More…')));
  };
  drawChips();
  list.append(el('h4', { style: { margin: '14px 10px 6px' } }, 'Tags'), el('div', { style: { padding: '0 6px' } }, chips));

  if (places.length > 1) list.append(el('p.muted', { style: { margin: '12px 10px 0' } }, `In ${places.length} piles: ${places.map(pileName).join(', ')}`));
  list.append(el('h4', { style: { margin: '14px 10px 4px' } }, places.length > 1 ? `Move the “${pileName(from)}” copy to` : 'Move to'));
  walkTree((n, d) => {
    const label = n.id === rootId() ? 'Photo box (unsorted)' : n.name;
    list.append(el('button.menu-item', {
      class: places.includes(n.id) ? 'current' : '',
      style: { paddingLeft: 10 + d * 16 + 'px' },
      onclick: () => { relocate(key, from, n.id); changed('photos'); s.close(); closeParent?.(); toast(`Moved to ${label}`); },
    }, icon(isLeaf(n.id) ? 'folder' : 'split'), label, el('small', isLeaf(n.id) ? '' : 'to sort')));
  });
  if (places.length > 1) {
    list.append(el('button.menu-item.danger', {
      style: { marginTop: '8px' },
      onclick: () => { relocate(key, from, []); changed('photos'); s.close(); closeParent?.(); toast(`Taken out of ${pileName(from)}`); },
    }, icon('x'), `Take it out of “${pileName(from)}”`));
  }
  const s = sheet({ title: p.name, body: list });
}

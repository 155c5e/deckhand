// The viewer: a separate place to look through your photos by tag.
//
//  Contact sheet:  pick tags in the filter rail (any / all of them), the prints below match.
//  Photo view:     one photo big; swipe or ← → for the next one in the filtered set,
//                  ♥ and the tag rack work here too. Tags on the photo are shortcuts to filter.

import { el, $, plural, hashRand, fmtDate, fmtBytes, clamp, vibrate } from './util.js';
import {
  state, photos, byKey, node, walkTree, roleOf, keysUnder, tagsOf, tagUsage, toggleTag, placesOf, rootId, QUICK, emit,
} from './store.js';
import { displayUrlAsync } from './sources.js';
import { icon, onBack, toast } from './dialogs.js';
import { printEl, isNsfw } from './desk.js';
import { openTagRack, tagChip } from './tags.js';

const UNTAGGED = '\u0000untagged';
const PAGE = 120;

let V = null;    // viewer session
let hooks = {};
export function initViewer(h) { hooks = h; }
export const viewerOpen = () => !!V;

/** name -> { keys:Set, pile:bool, tag:bool } for every tag and tag pile that has photos. */
function tagIndex() {
  const m = new Map();
  const get = (n) => { if (!m.has(n)) m.set(n, { keys: new Set(), pile: false, tag: false }); return m.get(n); };
  for (const [t, keys] of tagUsage()) { const e = get(t); e.tag = true; keys.forEach((k) => e.keys.add(k)); }
  walkTree((n) => {
    if (n.id === rootId() || roleOf(n.id) !== 'tag') return;
    const e = get(n.name); e.pile = true;
    keysUnder(n.id).forEach((k) => e.keys.add(k));
  });
  return m;
}

/** Every tag on a photo: its own tags, then the names of tag piles it sits in. */
export function allTagsOf(key) {
  const out = [...tagsOf(key)];
  for (const id of placesOf(key)) {
    for (let n = node(id); n && n.id !== rootId(); n = node(n.parent)) {
      if (roleOf(n.id) === 'tag' && !out.includes(n.name)) out.push(n.name);
    }
  }
  return out;
}

export function openViewer({ tags = [] } = {}) {
  if (V) return;
  V = { sel: new Set(tags), mode: 'any', keys: [], shown: 0, idx: -1, revealed: new Set(), photo: null };
  const root = $('#viewer');
  root.replaceChildren(
    el('header.deck-top.viewer-top',
      el('button.icon-btn', { 'aria-label': 'Back to desk', onclick: () => closeViewer() }, icon('back')),
      el('div.deck-title', el('small', 'viewer · browse by tag'), el('span', 'Photo album')),
      V.countEl = el('div.deck-count', el('b', '0'), 'shown')),
    V.rail = el('div.filter-rail'),
    V.scroll = el('main.viewer-scroll', V.grid = el('div.grid.contact'), V.more = el('div.more-sentinel'), V.empty = el('div.viewer-empty.index-card', { hidden: true })),
    V.pv = el('div.photo-view', { hidden: true }),
  );
  V.io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) page(); }, { root: V.scroll, rootMargin: '600px' });
  V.io.observe(V.more);
  $('#desk').classList.remove('active');
  $('#desk').classList.add('behind');
  root.classList.add('active');
  V.release = onBack(() => closeViewer(true));
  window.addEventListener('keydown', onKey);
  refresh();
}

export function closeViewer(fromBack) {
  if (!V) return;
  if (V.photo) closePhoto(true);
  if (!fromBack) V.release();
  V.io.disconnect();
  window.removeEventListener('keydown', onKey);
  V = null;
  $('#viewer').classList.remove('active');
  $('#desk').classList.remove('behind');
  $('#desk').classList.add('active');
  hooks.onClose?.();
}

// ---------------------------------------------------------------- filter rail + contact sheet

function refresh() {
  const idx = tagIndex();
  for (const t of [...V.sel]) if (t !== UNTAGGED && !idx.has(t)) V.sel.delete(t);
  drawRail(idx);
  V.keys = filter(idx);
  V.countEl.firstChild.textContent = V.keys.length.toLocaleString();
  V.grid.replaceChildren();
  V.shown = 0;
  V.scroll.scrollTop = 0;
  V.empty.hidden = V.keys.length > 0;
  if (!V.keys.length) {
    V.empty.replaceChildren(el('h3', photos.length ? 'Nothing matches' : 'No photos on the desk'),
      el('p', photos.length
        ? (V.mode === 'all' && V.sel.size > 1 ? 'No photo has all of these tags. Try “any”.' : 'No photos with this tag right now.')
        : 'Load some photos first, then tag them while you sort.'));
  }
  page();
}

function filter(idx) {
  let keys;
  if (!V.sel.size) keys = photos.map((p) => p.key);
  else {
    const sets = [...V.sel].map((t) => (t === UNTAGGED
      ? new Set(photos.filter((p) => !allTagsOf(p.key).length).map((p) => p.key))
      : idx.get(t)?.keys || new Set()));
    if (V.mode === 'all') keys = [...sets[0]].filter((k) => sets.every((s) => s.has(k)));
    else { const u = new Set(); sets.forEach((s) => s.forEach((k) => u.add(k))); keys = [...u]; }
  }
  // newest first
  return keys.filter((k) => byKey.has(k)).sort((a, b) => (byKey.get(b).mtime || 0) - (byKey.get(a).mtime || 0));
}

function drawRail(idx) {
  const toggle = (t) => {
    if (V.sel.has(t)) V.sel.delete(t);
    else { if (t === UNTAGGED) V.sel.clear(); else V.sel.delete(UNTAGGED); V.sel.add(t); }
    if (state.settings.haptics) vibrate(6);
    refresh();
  };
  const names = [...idx.keys()].filter((t) => idx.get(t).keys.size || V.sel.has(t));
  // ♥ and nsfw first, then your list order, then tag piles
  const order = [QUICK.fav, ...state.tagList.filter((t) => t !== QUICK.fav)];
  names.sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
  });
  const chips = names.map((t) => {
    const e = idx.get(t);
    const c = tagChip(t, { on: V.sel.has(t), count: e.keys.size, onclick: () => toggle(t) });
    if (e.pile && !e.tag) c.classList.add('pile');
    if (t === QUICK.fav) c.querySelector('.ltag-text').prepend('♥ ');
    return c;
  });
  const untagged = photos.filter((p) => !allTagsOf(p.key).length).length;
  V.rail.replaceChildren(
    el('div.rail-chips',
      el('button.ltag.all', { type: 'button', class: V.sel.size ? '' : 'on', 'aria-pressed': V.sel.size ? 'false' : 'true', onclick: () => { V.sel.clear(); refresh(); } },
        el('span.ltag-hole'), el('span.ltag-text', 'All'), el('span.ltag-count', String(photos.length))),
      ...chips,
      untagged ? tagChip('untagged', { on: V.sel.has(UNTAGGED), count: untagged, onclick: () => toggle(UNTAGGED) }) : null),
    V.sel.size > 1 && !V.sel.has(UNTAGGED) ? el('div.match',
      el('span', 'Show photos with'),
      el('div.segs',
        el('button.seg', { type: 'button', 'aria-pressed': String(V.mode === 'any'), onclick: () => { V.mode = 'any'; refresh(); } }, 'any'),
        el('button.seg', { type: 'button', 'aria-pressed': String(V.mode === 'all'), onclick: () => { V.mode = 'all'; refresh(); } }, 'all')),
      el('span', 'of these tags')) : null);
  if (!names.length && photos.length) V.rail.querySelector('.rail-chips').append(el('span.rail-hint', 'Tag photos (♥, 18+, tag button) while sorting, and they show up here.'));
}

function page() {
  if (!V || V.shown >= V.keys.length) return;
  const slice = V.keys.slice(V.shown, V.shown + PAGE);
  const start = V.shown;
  V.shown += slice.length;
  slice.forEach((k, j) => V.grid.append(gridPrint(k, start + j)));
}

function gridPrint(k, i) {
  const r = ((hashRand(k) - .5) * 4).toFixed(1) + 'deg';
  const pr = printEl(k, { r });
  pr.classList.add('cell');
  pr.style.setProperty('--d', Math.min(i, 12) * 18 + 'ms');
  const n = allTagsOf(k).length;
  const b = el('button.print', { type: 'button', class: pr.className.replace('print', ''), style: { '--r': r }, 'aria-label': byKey.get(k).name, onclick: () => openPhoto(i) }, pr.firstChild);
  if (n) b.append(el('span.grid-tag', icon('tag'), String(n)));
  return b;
}

// ---------------------------------------------------------------- photo view

function openPhoto(i) {
  V.idx = i;
  const pv = V.pv;
  V.photo = {};
  V.photo.img = el('img', { alt: '' });
  V.photo.img.draggable = false;
  V.photo.frame = el('div.pv-print', V.photo.img, V.photo.veil = el('button.pv-veil', { type: 'button', onclick: (e) => { e.stopPropagation(); reveal(); } }, icon('eyeoff'), el('span', 'NSFW · tap to show')));
  V.photo.stage = el('div.pv-stage', V.photo.frame,
    el('button.pv-nav.prev', { 'aria-label': 'Previous', onclick: () => step(-1) }, icon('arrowL')),
    el('button.pv-nav.next', { 'aria-label': 'Next', onclick: () => step(1) }, icon('arrowR')));
  V.photo.pos = el('span.pv-pos');
  V.photo.fav = el('button.round.favbtn', { 'aria-label': 'Favourite', title: 'Favourite (H)', onclick: () => fav() }, icon('heart'));
  V.photo.tagBtn = el('button.round.tagbtn', { 'aria-label': 'Tags', title: 'Tags (T)', onclick: () => tags() }, icon('tag'));
  V.photo.chips = el('div.pv-tags');
  V.photo.info = el('div.pv-info');
  pv.replaceChildren(
    el('header.pv-top',
      el('button.icon-btn', { 'aria-label': 'Back to the contact sheet', onclick: () => closePhoto() }, icon('back')),
      V.photo.pos,
      el('div.pv-actions', V.photo.fav, V.photo.tagBtn)),
    V.photo.stage,
    el('footer.pv-foot', V.photo.chips, V.photo.info));
  pv.hidden = false;
  requestAnimationFrame(() => pv.classList.add('open'));
  V.photo.release = onBack(() => closePhoto(true));
  swipe(V.photo.stage);
  show(0);
}

function closePhoto(fromBack) {
  if (!V?.photo) return;
  V.photo.rack?.close();
  if (!fromBack) V.photo.release();
  V.photo = null;
  V.pv.classList.remove('open');
  setTimeout(() => { if (V && !V.photo) V.pv.hidden = true; }, 300);
  if (V.dirty) { V.dirty = false; refresh(); }
}

async function show(dir) {
  const ph = V.photo;
  const key = V.keys[V.idx];
  const p = byKey.get(key);
  ph.pos.textContent = `${V.idx + 1} / ${V.keys.length}`;
  ph.info.textContent = `${p.name} · ${fmtDate(p.mtime)}${p.size ? ' · ' + fmtBytes(p.size) : ''}`;
  drawPhotoTags();
  ph.frame.classList.toggle('veiled', isNsfw(key) && !V.revealed.has(key));
  const url = await displayUrlAsync(p).catch(() => '');
  if (!V || V.photo !== ph || V.keys[V.idx] !== key) return;
  ph.img.classList.remove('ready');
  ph.img.onload = () => {
    if (ph.img.naturalWidth) ph.frame.style.setProperty('--ar', (ph.img.naturalWidth / ph.img.naturalHeight).toFixed(4));
    ph.img.classList.add('ready');
  };
  ph.img.src = url;
  if (dir) {
    ph.frame.animate([
      { transform: `translateX(${dir * 60}%) rotate(${dir * 6}deg)`, opacity: 0 },
      { transform: 'none', opacity: 1 },
    ], { duration: 380, easing: 'cubic-bezier(.2,.9,.3,1.1)' });
  }
  // warm up the neighbours
  for (const d of [1, -1]) { const n = byKey.get(V.keys[V.idx + d]); if (n) displayUrlAsync(n).then((u) => { if (u) new Image().src = u; }).catch(() => {}); }
}

function step(d) {
  if (!V?.photo) return;
  const ni = V.idx + d;
  if (ni < 0 || ni >= V.keys.length) {
    V.photo.frame.animate([{ transform: 'none' }, { transform: `translateX(${-d * 18}px)` }, { transform: 'none' }], { duration: 260 });
    return;
  }
  V.idx = ni;
  if (state.settings.haptics) vibrate(5);
  show(d);
  V.photo.rack?.setKey(V.keys[V.idx]);
}

function swipe(stage) {
  let pid = null, sx = 0, dx = 0, t0 = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (pid !== null || e.target.closest('button')) return;
    pid = e.pointerId; sx = e.clientX; dx = 0; t0 = performance.now();
    stage.setPointerCapture(pid);
  });
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    dx = e.clientX - sx;
    V.photo.frame.style.transform = `translateX(${dx}px) rotate(${dx * .02}deg)`;
  });
  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = null;
    const fast = Math.abs(dx) > 30 && performance.now() - t0 < 250;
    V.photo.frame.style.transform = '';
    if (Math.abs(dx) > 70 || fast) step(dx < 0 ? 1 : -1);
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
}

function drawPhotoTags() {
  const key = V.keys[V.idx];
  const own = new Set(tagsOf(key));
  V.photo.fav.setAttribute('aria-pressed', String(own.has(QUICK.fav)));
  const all = allTagsOf(key);
  V.photo.chips.replaceChildren(...all.map((t) => {
    const c = tagChip(t, { on: true, onclick: () => filterTo(t) });
    if (!own.has(t)) c.classList.add('pile');
    c.title = `Show all photos tagged “${t}”`;
    return c;
  }), ...(all.length ? [] : [el('span.pv-none', 'No tags yet. Tap the tag button to add some.')]));
}

function filterTo(t) {
  V.sel = new Set([t]);
  V.mode = 'any';
  closePhoto();
  refresh();
  toast(`Showing “${t}”`);
}

function reveal() {
  V.revealed.add(V.keys[V.idx]);
  V.photo.frame.classList.remove('veiled');
}

function fav() {
  const key = V.keys[V.idx];
  const on = toggleTag(key, QUICK.fav);
  V.dirty = true;
  drawPhotoTags();
  if (on) {
    const h = el('div.heart-burst', icon('heart'));
    const r = V.photo.frame.getBoundingClientRect();
    Object.assign(h.style, { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' });
    $('#layer').append(h);
    h.animate([
      { transform: 'translate(-50%, -50%) scale(.2)', opacity: 0 },
      { transform: 'translate(-50%, -50%) scale(1.2)', opacity: 1, offset: .35 },
      { transform: 'translate(-50%, -90%) scale(.8)', opacity: 0 },
    ], { duration: 750, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = () => h.remove();
  }
  if (state.settings.haptics) vibrate(on ? [8, 30, 8] : 6);
  emit('tags');
}

function tags() {
  const ph = V.photo;
  if (ph.rack) { ph.rack.close(); return; }
  const rack = openTagRack(V.keys[V.idx], () => { V.dirty = true; if (V.photo === ph) drawPhotoTags(); }, { host: { reserve } });
  ph.rack = rack;
  rack.onClose = () => { if (ph.rack === rack) ph.rack = null; };
}

/** Keep the whole photo visible next to / above the tag rack. */
function reserve(side, px) {
  if (!V) return;
  const pv = V.pv;
  pv.style.setProperty('--res-r', side === 'right' ? px + 'px' : '0px');
  pv.style.setProperty('--res-b', side === 'bottom' ? Math.max(0, px - (pv.querySelector('.pv-foot')?.offsetHeight || 0)) + 'px' : '0px');
  pv.classList.toggle('with-sheet', side === 'bottom');
}

// ---------------------------------------------------------------- keys

function onKey(e) {
  if (!V || document.querySelector('.sheet.open, .lightbox')) return;
  if (e.target.closest && e.target.closest('input, textarea')) return;
  const k = e.key;
  if (V.photo) {
    if (k === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (k === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (k === 'Escape') closePhoto();
    else if (k === 't' || k === 'T') { e.preventDefault(); tags(); }
    else if (k === 'h' || k === 'H' || k === 'f' || k === 'F') { e.preventDefault(); fav(); }
  } else if (k === 'Escape') closeViewer();
}

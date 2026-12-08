// The deck: go through the prints waiting on one pile.
//
// Two-way piles:   swipe right → named pile, left → the rest.
// Several piles:   tap a tray, or drag the print onto it. "Several" mode: tap trays to pick
//                  more than one, then send — the photo goes into each (copied when filed).
// Always:          swipe up → later (bottom of the deck), tag button → tag rack, ↶ → undo.

import { el, $, clamp, hashRand, fmtDate, vibrate, plural, pileDepth } from './util.js';
import {
  state, byKey, node, at, orderKeys, pendingPiles, countUnder, isLeaf, keysUnder, rootId,
  kidsOf, isMulti, relocate, setPlaces, placesOf, tagsOf, toggleTag, QUICK, emit, roleOf,
} from './store.js';
import { displayUrlAsync } from './sources.js';
import { icon, onBack, lightbox, toast } from './dialogs.js';
import { printEl, pileBlock } from './desk.js';
import { saveProgress } from './session.js';
import { openTagRack, renderCardTags } from './tags.js';

const VISIBLE = 4;
let S = null;          // current session
let ui = {};
let hooks = {};        // { onClose, splitDialog }

export function initDeck(h) { hooks = h; }

export function openDeck(nodeId) {
  if (isLeaf(nodeId)) return;
  const queue = orderKeys(at(nodeId));
  S = {
    nodeId, multi: isMulti(nodeId), kids: kidsOf(nodeId), queue, total: queue.length, done: 0,
    undo: [], flying: new Map(), els: new Map(), trays: new Map(), trayKeys: new Map(),
    several: false, picked: new Set(),
  };
  for (const k of S.kids) S.trayKeys.set(k, keysUnder(k).slice(0, 3));
  build();
  $('#desk').classList.remove('active');
  $('#desk').classList.add('behind');
  $('#deck').classList.add('active');
  S.release = onBack(() => closeDeck(true));
  requestAnimationFrame(() => { renderCards({ deal: true }); });
}

export function closeDeck(fromBack) {
  if (!S) return;
  if (!fromBack) S.release();
  S.tagRack?.close();
  const flights = [...S.flying.values()];
  S = null;
  for (const f of flights) f.cards.forEach((c) => c.remove());
  $('#deck').classList.remove('active');
  $('#desk').classList.remove('behind');
  $('#desk').classList.add('active');
  window.removeEventListener('keydown', onKey);
  hooks.onClose?.();
}

export const deckOpen = () => !!S;

// ---------------------------------------------------------------- layout

function build() {
  const n = node(S.nodeId);
  const title = S.nodeId === rootId() ? 'Photo box' : n.name;
  const root = $('#deck');
  root.classList.toggle('hide-names', !state.settings.showNames);
  root.classList.toggle('multi', S.multi);

  ui.count = el('b', '0');
  ui.bar = el('i');
  ui.stack = el('div.stack');
  ui.note = el('div.empty-note.index-card');
  ui.undo = el('button.round', { 'aria-label': 'Undo', title: 'Undo (Z)', onclick: () => undo() }, icon('undo'));
  ui.later = el('button.round', { 'aria-label': 'Later — put at the bottom', title: 'Later (↑)', onclick: () => commit('later') }, icon('later'));
  ui.tagBadge = el('span.badge');
  ui.tag = el('button.round.tagbtn', { 'aria-label': 'Tags', title: 'Tags (T)', onclick: () => openTags() }, icon('tag'), ui.tagBadge);
  ui.nsfw = el('button.round.nsfwbtn', { 'aria-label': 'Mark NSFW', title: 'NSFW (N)', 'aria-pressed': 'false', onclick: () => quick('nsfw') }, el('span.nsfw-label', '18+'));
  ui.fav = el('button.round.favbtn', { 'aria-label': 'Favourite', title: 'Favourite (H)', 'aria-pressed': 'false', onclick: () => quick('fav') }, icon('heart'));
  ui.edge = pileBlock(); ui.edge.className = 'pile-edge';
  ui.stack.append(ui.edge);
  const controls = el('div.deck-controls', ui.undo, ui.nsfw, ui.fav, ui.tag, ui.later);

  let table, bottom;
  if (!S.multi) {
    const yes = node(n.yes), rest = node(n.rest);
    ui.labelL = el('div.side-label.left', '← ' + rest.name);
    ui.labelR = el('div.side-label.right', yes.name + ' →');
    const trayL = tray(rest.id, 'left'), trayR = tray(yes.id, 'right');
    table = el('div.table', ui.labelL, ui.labelR, ui.stack, ui.note);
    bottom = el('footer.deck-bottom.pair', controls, el('div.tray-row', trayL.el, trayR.el));
  } else {
    ui.labelL = ui.labelR = null;
    ui.severalBtn = el('button.pill', { type: 'button', 'aria-pressed': 'false', onclick: () => setSeveral(!S.several) }, el('span.pill-box'), 'Several');
    ui.send = el('button.btn.primary.small.send', { type: 'button', onclick: () => sendPicked() }, icon('check'), el('span', 'Send'));
    const rack = el('div.rack', { style: { '--cols': Math.min(4, S.kids.length <= 4 ? S.kids.length : Math.ceil(S.kids.length / Math.ceil(S.kids.length / 4))) } },
      S.kids.map((k, i) => tray(k, 'slot', i + 1).el));
    table = el('div.table', ui.stack, ui.note);
    bottom = el('footer.deck-bottom.multi',
      controls,
      el('div.rack-bar', ui.severalBtn, ui.send),
      rack);
  }

  root.replaceChildren(
    el('header.deck-top',
      el('button.icon-btn', { 'aria-label': 'Back to desk', onclick: () => closeDeck() }, icon('back')),
      el('div.deck-title', el('small', S.multi ? 'sorting into several piles' : 'sorting'), el('span', title)),
      el('div.deck-count', ui.count, 'left'),
      el('button.icon-btn.save-btn', { 'aria-label': 'Save progress', title: 'Save progress (nothing is filed)', onclick: () => saveProgress() }, icon('save'))),
    el('div.progress', ui.bar),
    table, bottom,
  );
  window.addEventListener('keydown', onKey);
  setSeveral(false);
  updateCounts();
}

function tray(nodeId, kind, num) {
  const nd = node(nodeId);
  const well = el('div.tray-well', el('div.mini-arrow', kind === 'slot' ? el('span.tray-num', String(num)) : icon(kind === 'left' ? 'arrowL' : 'arrowR')), pileBlock());
  const count = el('div.tray-count', '0');
  const b = el('button.tray', {
    class: kind, 'aria-label': `Send to ${nd.name}`, 'data-node': nodeId,
    onclick: () => (S.several ? togglePick(nodeId) : commit([nodeId])),
  }, well, el('div.tray-label.tape', roleOf(nodeId) === 'tag' ? icon('tag') : roleOf(nodeId) === 'stay' ? icon('stay') : null, nd.name), count, kind === 'slot' ? el('span.pick-mark', icon('check')) : null);
  const t = { el: b, well, count, nodeId, kind };
  S.trays.set(nodeId, t);
  renderTray(t);
  return t;
}

function renderTray(t, landKey) {
  const keys = S.trayKeys.get(t.nodeId) || [];
  t.well.querySelectorAll('.print').forEach((p) => p.remove());
  const spread = t.kind === 'slot' ? 10 : 18;
  const d = pileDepth(countUnder(t.nodeId), t.kind === 'slot' ? 10 : 16);
  t.well.style.setProperty('--d', d + 'px');
  t.well.classList.toggle('thick', d > 0);
  keys.slice(-3).forEach((k, i, arr) => {
    const r = (hashRand(k, 7) - .5) * 26;
    const x = (hashRand(k, 3) - .5) * spread, y = (hashRand(k, 5) - .5) * 8 - d / 2;
    const pr = printEl(k, { x: x.toFixed(1) + 'px', y: y.toFixed(1) + 'px', r: r.toFixed(1) + 'deg' });
    if (k === landKey && i === arr.length - 1) pr.classList.add('land');
    t.well.append(pr);
  });
  setCount(t);
}

function setCount(t) {
  const c = countUnder(t.nodeId);
  if (t.count.textContent !== String(c)) {
    t.count.textContent = c;
    t.count.classList.remove('bump'); void t.count.offsetWidth; t.count.classList.add('bump');
  }
}

function updateCounts() {
  const left = S.queue.length;
  ui.count.textContent = left.toLocaleString();
  ui.bar.style.width = (S.total ? (S.done / S.total) * 100 : 100) + '%';
  ui.undo.disabled = !S.undo.length;
  ui.later.disabled = left < 2;
  ui.tag.disabled = !left;
  const n = left ? tagsOf(S.queue[0]).length : 0;
  ui.tagBadge.textContent = n || '';
  ui.tagBadge.classList.toggle('show', n > 0);
  const top = left ? tagsOf(S.queue[0]) : [];
  ui.nsfw.disabled = ui.fav.disabled = !left;
  ui.nsfw.setAttribute('aria-pressed', top.includes(QUICK.nsfw) ? 'true' : 'false');
  ui.fav.setAttribute('aria-pressed', top.includes(QUICK.fav) ? 'true' : 'false');
  for (const c of S.els.values()) markCard(c);
  if (S.tagRack) { if (left) S.tagRack.setKey(S.queue[0]); else S.tagRack.close(); }
  sizePile();
  if (ui.send) {
    ui.send.classList.toggle('show', S.several && S.picked.size > 0);
    ui.send.lastChild.textContent = S.picked.size > 1 ? `Send to ${S.picked.size}` : 'Send';
  }
}

// ---------------------------------------------------------------- several-piles mode

function setSeveral(on) {
  if (!S.multi) return;
  S.several = on;
  S.picked.clear();
  ui.severalBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  for (const t of S.trays.values()) t.el.classList.remove('picked');
  $('#deck').classList.toggle('several', on);
  updateCounts();
}

function togglePick(id) {
  if (S.picked.has(id)) S.picked.delete(id); else S.picked.add(id);
  S.trays.get(id).el.classList.toggle('picked', S.picked.has(id));
  if (state.settings.haptics) vibrate(6);
  updateCounts();
}

function sendPicked() {
  if (!S.picked.size) return;
  const ids = S.kids.filter((k) => S.picked.has(k));
  S.picked.clear();
  for (const t of S.trays.values()) t.el.classList.remove('picked');
  commit(ids);
}

// ---------------------------------------------------------------- cards

function stackBox() {
  const r = ui.stack.getBoundingClientRect();
  return { w: r.width, h: r.height, left: r.left, top: r.top };
}

function fitCard(card, aspect) {
  const box = stackBox();
  const pad = 10, cap = 40;
  const maxW = Math.min(box.w * .94, 560) - pad * 2;
  const maxH = box.h * .97 - pad - cap;
  let w = maxW, h = w / aspect;
  if (h > maxH) { h = maxH; w = h * aspect; }
  card.style.width = Math.round(w + pad * 2) + 'px';
  card.style.height = Math.round(h + pad + cap) + 'px';
  card.querySelector('.photo').style.height = Math.round(h) + 'px';
}

function makeCard(key) {
  const p = byKey.get(key);
  const n = node(S.nodeId);
  const img = el('img', { alt: '', decoding: 'async', draggable: false });
  const ctags = el('div.ctags');
  const card = el('div.card', { 'data-key': key },
    el('div.photo', img, el('div.noimg', 'No preview for this file type', el('br'), p.name)),
    el('div.caption', el('span', p.name.replace(/\.[^.]+$/, '')), el('small', fmtDate(p.mtime))),
    ctags,
    el('div.stamp.yes', S.multi ? '' : node(n.yes).name),
    el('div.stamp.rest', S.multi ? '' : node(n.rest).name),
    el('div.stamp.later', 'later'),
    el('div.sticker.fav', { 'aria-hidden': 'true' }, icon('heart')),
    el('div.sticker.nsfw', { 'aria-hidden': 'true' }, 'NSFW'));
  renderCardTags(ctags, key);
  markCard(card);
  ctags.querySelectorAll('.new').forEach((c) => c.classList.remove('new'));
  const known = p.w && p.h ? p.w / p.h : 0.75;
  fitCard(card, known);
  img.onload = () => {
    if (img.naturalWidth) fitCard(card, img.naturalWidth / img.naturalHeight);
    img.classList.add('ready');
    if (S && card === topCard()) sizePile();
  };
  img.onerror = () => card.classList.add('broken');
  displayUrlAsync(p).then((u) => { if (u) img.src = u; else card.classList.add('broken'); }, () => card.classList.add('broken'));
  card.__r = (hashRand(key) - .5) * 12;
  attachDrag(card, key);
  return card;
}

function place(card, i) {
  const r = i === 0 ? card.__r * .25 : card.__r;
  card.style.setProperty('--r', r.toFixed(2) + 'deg');
  card.style.setProperty('--ty', i * 5 - (S.lift || 0) + 'px');
  card.style.setProperty('--tx', (i ? (card.__r > 0 ? 1 : -1) * i * 2 : 0) + 'px');
  card.style.setProperty('--s', (1 - i * .025).toFixed(3));
  card.style.setProperty('--shade', (i * .06).toFixed(2));
  card.style.zIndex = String(VISIBLE - i);
  card.classList.toggle('top', i === 0);
}

/** The deck gets visibly thinner as you sort: a block of paper edges under the top print. */
function sizePile() {
  const top = topCard();
  const d = top ? pileDepth(S.queue.length) : 0;
  const lift = Math.round(d / 2);
  ui.edge.style.setProperty('--d', d + 'px');
  ui.edge.classList.toggle('show', d > 0);
  if (top) {
    ui.edge.style.width = top.style.width;
    ui.edge.style.height = top.style.height;
  }
  ui.edge.style.setProperty('--lift', lift + 'px');
  if (lift !== S.lift) {
    S.lift = lift;
    S.queue.slice(0, VISIBLE).forEach((k, i) => { const c = S.els.get(k); if (c) place(c, i); });
  }
}

function markCard(c) {
  const t = tagsOf(c.dataset.key);
  c.classList.toggle('is-fav', t.includes(QUICK.fav));
  c.classList.toggle('is-nsfw', t.includes(QUICK.nsfw));
}

function renderCards({ deal = false, enterFrom = null } = {}) {
  const want = S.queue.slice(0, VISIBLE);
  for (const [k, c] of S.els) if (!want.includes(k)) { c.remove(); S.els.delete(k); }
  const fresh = [];
  want.forEach((k, i) => {
    let c = S.els.get(k);
    if (!c) { c = makeCard(k); S.els.set(k, c); fresh.push([c, i]); }
    place(c, i);
  });
  ui.stack.prepend(ui.edge);
  [...want].reverse().forEach((k) => ui.stack.append(S.els.get(k)));

  for (const [c, i] of fresh) {
    if (deal) {
      c.animate([
        { transform: `translate(${40 + i * 10}px, 75vh) rotate(${25 - i * 6}deg) scale(.9)`, opacity: 0 },
        { opacity: 1, offset: .3 },
        { transform: getComputedStyle(c).transform },
      ], { duration: 650, delay: (VISIBLE - 1 - i) * 90, easing: 'cubic-bezier(.2,.9,.3,1.1)', fill: 'backwards' });
    } else if (enterFrom && i === 0) {
      // the caller animates it in
    } else if (i > 0) {
      c.animate([{ opacity: 0, transform: getComputedStyle(c).transform + ' translateY(16px)' }, { opacity: 1 }], { duration: 400, easing: 'ease-out' });
    }
  }
  showEmpty(!S.queue.length);
  updateCounts();
}

function topCard() { return S && S.queue.length ? S.els.get(S.queue[0]) : null; }

// ---------------------------------------------------------------- drag

function trayAt(x, y) {
  for (const t of S.trays.values()) {
    const r = t.el.getBoundingClientRect();
    if (x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 10 && y <= r.bottom + 6) return t;
  }
  return null;
}

function attachDrag(card, key) {
  let pid = null, sx = 0, sy = 0, dx = 0, dy = 0, t0 = 0, lx = 0, ly = 0, lt = 0, vx = 0, vy = 0, grabTop = true, armed = null, over = null;

  card.addEventListener('pointerdown', (e) => {
    if (pid !== null || card !== topCard() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pid = e.pointerId;
    card.setPointerCapture(pid);
    sx = lx = e.clientX; sy = ly = e.clientY; t0 = lt = performance.now(); dx = dy = vx = vy = 0; armed = null; over = null;
    const r = card.getBoundingClientRect();
    grabTop = e.clientY - r.top < r.height * .55;
    card.classList.add('dragging');
  });

  card.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    const now = performance.now();
    dx = e.clientX - sx; dy = e.clientY - sy;
    const dt = Math.max(1, now - lt);
    vx = vx * .6 + ((e.clientX - lx) / dt) * .4;
    vy = vy * .6 + ((e.clientY - ly) / dt) * .4;
    lx = e.clientX; ly = e.clientY; lt = now;
    const rot = card.__r * .25 + dx * .06 * (grabTop ? 1 : -1);
    if (S.multi) {
      over = trayAt(e.clientX, e.clientY);
      // Shrink the print as it nears the rack so it can be "posted" into a tray.
      const rackTop = ui.stack.getBoundingClientRect().bottom;
      const near = clamp(1 - (rackTop - e.clientY) / 160, 0, 1);
      const sc = 1.03 - near * .68;
      card.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot * (1 - near * .6)}deg) scale(${sc})`;
      multiFeedback(card, over, dy);
      const a = over ? over.nodeId : null;
      if (a !== armed) { armed = a; if (a && state.settings.haptics) vibrate(8); }
    } else {
      card.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(1.03)`;
      feedback(card, dx, dy);
      const a = decide(dx, dy, 0, 0);
      if (a !== armed) { armed = a; if (a && state.settings.haptics) vibrate(8); }
    }
  });

  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = null;
    card.classList.remove('dragging');
    const dt = performance.now() - t0;
    if (Math.abs(dx) < 6 && Math.abs(dy) < 6 && dt < 350 && e.type === 'pointerup') {
      card.style.transform = '';
      clearFeedback(card);
      return openBig(key);
    }
    let dir = null;
    if (e.type === 'pointerup') {
      if (S.multi) dir = over ? [over.nodeId] : decideUp(dx, dy, vx, vy) ? 'later' : null;
      else dir = decide(dx, dy, vx, vy);
    }
    if (dir) commit(dir, { card, vx });
    else { card.style.transform = ''; clearFeedback(card); }
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}

function threshold() { return Math.min(120, stackBox().w * .28); }

function decideUp(dx, dy, vx, vy) {
  if (S.queue.length < 2) return false;
  const th = threshold();
  return (-dy > th * 1.1 && Math.abs(dy) > Math.abs(dx) * 1.2) || (-vy > 1.1 && Math.abs(vy) > Math.abs(vx) * 1.5 && -dy > 40);
}

function decide(dx, dy, vx, vy) {
  if (decideUp(dx, dy, vx, vy)) return 'later';
  const th = threshold();
  const n = node(S.nodeId);
  if (dx > th || (vx > .7 && dx > 30)) return [n.yes];
  if (dx < -th || (vx < -.7 && dx < -30)) return [n.rest];
  return null;
}

function feedback(card, dx, dy) {
  const th = threshold();
  const py = Math.abs(dy) > Math.abs(dx) && dy < 0 ? clamp(-dy / th, 0, 1) : 0;
  const pr = py ? 0 : clamp(dx / th, 0, 1);
  const pl = py ? 0 : clamp(-dx / th, 0, 1);
  setStamp(card.querySelector('.stamp.yes'), pr);
  setStamp(card.querySelector('.stamp.rest'), pl);
  setStamp(card.querySelector('.stamp.later'), py);
  const n = node(S.nodeId);
  S.trays.get(n.yes).el.style.setProperty('--hot', pr.toFixed(2));
  S.trays.get(n.rest).el.style.setProperty('--hot', pl.toFixed(2));
  ui.labelR.classList.toggle('hot', pr > .5);
  ui.labelL.classList.toggle('hot', pl > .5);
}

function multiFeedback(card, over, dy) {
  const stamp = card.querySelector('.stamp.yes');
  if (over) stamp.textContent = node(over.nodeId).name;
  setStamp(stamp, over ? 1 : 0);
  setStamp(card.querySelector('.stamp.later'), !over && dy < 0 ? clamp(-dy / threshold(), 0, 1) : 0);
  for (const t of S.trays.values()) t.el.style.setProperty('--hot', t === over ? 1 : 0);
}

function clearFeedback(card) {
  card.querySelectorAll('.stamp').forEach((s) => setStamp(s, 0));
  for (const t of S.trays.values()) t.el.style.setProperty('--hot', 0);
  ui.labelR?.classList.remove('hot'); ui.labelL?.classList.remove('hot');
}
function setStamp(s, p) { s.style.opacity = p < .15 ? 0 : Math.min(1, (p - .15) * 1.6).toFixed(2); s.style.setProperty('--p', p.toFixed(2)); }

// ---------------------------------------------------------------- actions

/** dir: 'later' or an array of destination pile ids. */
export function commit(dir, { card = null, vx = 0 } = {}) {
  if (!S || !S.queue.length) return;
  if (dir === 'later' && S.queue.length < 2) return;
  const key = S.queue[0];
  card = card || S.els.get(key);
  if (state.settings.haptics) vibrate(dir === 'later' ? 10 : Array.isArray(dir) && dir.length > 1 ? [12, 40, 12] : 16);

  if (!card.classList.contains('dragging') && !card.style.transform && Array.isArray(dir)) {
    // button / key press: show the stamp so it still feels like a decision
    const n = node(S.nodeId);
    if (!S.multi) feedback(card, dir[0] === n.yes ? 200 : -200, 0);
    else {
      const st = card.querySelector('.stamp.yes');
      st.textContent = dir.map((d) => node(d).name).join(' + ');
      setStamp(st, 1);
    }
  } else if (dir === 'later') setStamp(card.querySelector('.stamp.later'), 1);

  S.queue.shift();
  S.els.delete(key);
  if (dir === 'later') {
    S.queue.push(key);
    S.undo.push({ type: 'later', key });
    flyAway(card);
  } else {
    const prev = [...placesOf(key)];
    relocate(key, S.nodeId, dir);
    S.done++;
    S.undo.push({ type: 'move', key, prev, trays: dir });
    flyToTrays(card, key, dir, vx);
  }
  for (const t of S.trays.values()) t.el.style.setProperty('--hot', 0);
  ui.labelR?.classList.remove('hot'); ui.labelL?.classList.remove('hot');
  renderCards();
}

/** Lift the card out of the stack into a fixed overlay so it can fly over everything. */
function detach(card) {
  const sr = ui.stack.getBoundingClientRect();
  const left = sr.left + card.offsetLeft, top = sr.top + card.offsetTop;
  const w = card.offsetWidth, h = card.offsetHeight;
  const tf = getComputedStyle(card).transform;
  card.classList.remove('dragging', 'top');
  card.classList.add('fly');
  Object.assign(card.style, { left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px', inset: 'auto', transform: tf === 'none' ? '' : tf });
  card.style.removeProperty('--shade');
  $('#layer').append(card);
  return { cx: left + w / 2, cy: top + h / 2, w, h, tf };
}

function flyToTrays(card, key, ids, vx) {
  const g = detach(card);
  const cards = ids.map((_, i) => (i === 0 ? card : $('#layer').appendChild(card.cloneNode(true))));
  const m = new DOMMatrix(g.tf === 'none' ? undefined : g.tf);
  const flight = { cards, landed: 0 };
  S.flying.set(key, flight);
  ids.forEach((id, i) => {
    const t = S.trays.get(id);
    const c = cards[i];
    const wr = t.well.getBoundingClientRect();
    const tx = wr.left + wr.width / 2 - g.cx;
    const ty = wr.top + wr.height / 2 - g.cy;
    const sc = Math.min(52, wr.width * .5) / g.w;
    const sign = Math.sign(tx) || 1;
    const rEnd = (hashRand(key, 7) - .5) * 26;
    // Toss outward first, then drop onto the tray. Copies fan out from the original.
    const midX = m.e + sign * Math.max(40, Math.abs(vx) * 90) + i * sign * 24;
    const midY = Math.min(m.f, 0) - 30 - i * 14;
    const scaleNow = Math.hypot(m.a, m.b) || 1;
    const midScale = Math.min(.82, scaleNow);
    const anim = c.animate([
      { transform: g.tf },
      { transform: `translate(${midX}px, ${midY}px) rotate(${sign * (22 + i * 8)}deg) scale(${midScale})`, offset: .38 },
      { transform: `translate(${tx}px, ${ty}px) rotate(${rEnd}deg) scale(${sc})` },
    ], { duration: 560 + i * 90, easing: 'cubic-bezier(.35,.6,.3,1)', fill: 'forwards' });
    c.animate([{ boxShadow: getComputedStyle(card).boxShadow }, { boxShadow: '0 1px 2px rgba(0,0,0,.4)' }], { duration: 560, fill: 'forwards' });
    anim.onfinish = () => {
      c.remove();
      if (!S || S.flying.get(key) !== flight) return;
      const tk = S.trayKeys.get(id);
      tk.push(key); if (tk.length > 6) tk.shift();
      renderTray(t, key);
      if (++flight.landed === ids.length) S.flying.delete(key);
    };
    setCount(t); // counts update right away; the print appears on landing
  });
}

function flyAway(card) {
  const g = detach(card);
  card.animate([
    { transform: g.tf, opacity: 1 },
    { transform: `translate(0px, -${window.innerHeight * .8}px) rotate(${(Math.random() - .5) * 30}deg) scale(.7)`, opacity: 0 },
  ], { duration: 420, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' }).onfinish = () => card.remove();
}

export function undo() {
  if (!S || !S.undo.length) return;
  const u = S.undo.pop();
  if (state.settings.haptics) vibrate(10);
  if (u.type === 'later') {
    const i = S.queue.lastIndexOf(u.key);
    if (i >= 0) S.queue.splice(i, 1);
    S.queue.unshift(u.key);
    renderCards({ enterFrom: 'top' });
    const c = S.els.get(u.key);
    c.animate([{ transform: 'translateY(-80vh) rotate(-10deg)', opacity: 0 }, { transform: getComputedStyle(c).transform, opacity: 1 }],
      { duration: 480, easing: 'cubic-bezier(.2,.9,.3,1.15)' });
    return;
  }
  // take it back out of the tray(s) and put it on top of the deck
  const f = S.flying.get(u.key);
  if (f) { S.flying.delete(u.key); f.cards.forEach((c) => c.remove()); }
  setPlaces(u.key, u.prev);
  S.done--;
  for (const id of u.trays) {
    const tk = S.trayKeys.get(id);
    const ti = tk.lastIndexOf(u.key);
    if (ti >= 0) tk.splice(ti, 1);
    renderTray(S.trays.get(id));
  }
  const wr = S.trays.get(u.trays[0]).well.getBoundingClientRect();
  S.queue.unshift(u.key);
  renderCards({ enterFrom: 'tray' });
  const c = S.els.get(u.key);
  const sr = ui.stack.getBoundingClientRect();
  const cx = sr.left + c.offsetLeft + c.offsetWidth / 2, cy = sr.top + c.offsetTop + c.offsetHeight / 2;
  c.animate([
    { transform: `translate(${wr.left + wr.width / 2 - cx}px, ${wr.top + wr.height / 2 - cy}px) rotate(${(hashRand(u.key, 7) - .5) * 26}deg) scale(${52 / c.offsetWidth})` },
    { transform: getComputedStyle(c).transform },
  ], { duration: 520, easing: 'cubic-bezier(.2,.9,.3,1.12)' });
}

// ---------------------------------------------------------------- tags

/** The ♥ and 18+ buttons: toggle the favourite / nsfw tag on the photo on top. */
function quick(which) {
  if (!S || !S.queue.length) return;
  const key = S.queue[0];
  const tag = QUICK[which];
  const on = toggleTag(key, tag);
  const card = S.els.get(key);
  if (card) {
    renderCardTags(card.querySelector('.ctags'), key);
    markCard(card);
    if (on) {
      const st = card.querySelector('.sticker.' + which);
      st.classList.remove('pop'); void st.offsetWidth; st.classList.add('pop');
      if (which === 'fav') burstHeart(card);
    }
  }
  const btn = which === 'fav' ? ui.fav : ui.nsfw;
  btn.classList.remove('pressed'); void btn.offsetWidth; btn.classList.add('pressed');
  if (state.settings.haptics) vibrate(on ? [8, 30, 8] : 6);
  updateCounts();
  emit('tags');
}

function burstHeart(card) {
  const r = card.getBoundingClientRect();
  const h = el('div.heart-burst', icon('heart'));
  Object.assign(h.style, { left: r.left + r.width / 2 + 'px', top: r.top + r.height * .42 + 'px' });
  $('#layer').append(h);
  h.animate([
    { transform: 'translate(-50%, -50%) scale(.2)', opacity: 0 },
    { transform: 'translate(-50%, -50%) scale(1.25)', opacity: 1, offset: .35 },
    { transform: 'translate(-50%, -60%) scale(1)', opacity: 1, offset: .6 },
    { transform: 'translate(-50%, -110%) scale(.8)', opacity: 0 },
  ], { duration: 800, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = () => h.remove();
}

function openTags() {
  if (!S) return;
  if (S.tagRack) { S.tagRack.close(); return; }
  if (!S.queue.length) return;
  const rack = openTagRack(S.queue[0], () => {
    const card = topCard();
    if (card) { renderCardTags(card.querySelector('.ctags'), card.dataset.key); markCard(card); }
    updateCounts();
  }, { host: { reserve, digits: !S.multi } });
  S.tagRack = rack;
  const done = () => { if (S && S.tagRack === rack) S.tagRack = null; };
  rack.onClose = done;
}

/** Make room for the tag rack so the photo stays fully visible. */
function reserve(side, px) {
  if (!S) return;
  const root = $('#deck');
  root.style.paddingRight = side === 'right' ? px + 'px' : '';
  root.classList.toggle('with-panel', side === 'right');
  let b = 0;
  if (side === 'bottom') {
    const tb = ui.stack.parentElement.getBoundingClientRect().bottom;
    b = Math.max(0, Math.round(tb - (window.innerHeight - px)) + 6);
  }
  ui.stack.style.setProperty('--res-b', b + 'px');
  root.classList.toggle('with-sheet', side === 'bottom');
  requestAnimationFrame(() => relayout());
  setTimeout(() => relayout(), 380);
}

// ---------------------------------------------------------------- keyboard

function onKey(e) {
  if (!S || document.querySelector('.sheet.open, .lightbox')) return;
  if (e.target.closest && e.target.closest('input, textarea')) return;
  const k = e.key;
  const n = node(S.nodeId);
  if (k === 'ArrowUp') { e.preventDefault(); commit('later'); }
  else if (k === 'Backspace' || k === 'z' || k === 'Z') { e.preventDefault(); undo(); }
  else if (k === 't' || k === 'T') { e.preventDefault(); openTags(); }
  else if (k === 'h' || k === 'H' || k === 'f' || k === 'F') { e.preventDefault(); quick('fav'); }
  else if (k === 'n' || k === 'N') { e.preventDefault(); quick('nsfw'); }
  else if ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'S')) { e.preventDefault(); saveProgress(); }
  else if (k === 'Escape') closeDeck();
  else if (!S.multi && k === 'ArrowRight') { e.preventDefault(); commit([n.yes]); }
  else if (!S.multi && k === 'ArrowLeft') { e.preventDefault(); commit([n.rest]); }
  else if (S.multi && /^[1-9]$/.test(k) && S.kids[+k - 1]) {
    e.preventDefault();
    if (S.several) togglePick(S.kids[+k - 1]); else commit([S.kids[+k - 1]]);
  } else if (S.multi && (k === 's' || k === 'S')) { e.preventDefault(); setSeveral(!S.several); }
  else if (S.multi && S.several && k === 'Enter') { e.preventDefault(); sendPicked(); }
  else if (k === ' ' || k === 'Enter') { e.preventDefault(); if (S.queue[0]) openBig(S.queue[0]); }
}

function openBig(key) {
  const p = byKey.get(key);
  const tags = tagsOf(key);
  displayUrlAsync(p).then((u) => lightbox(u, `${p.relPath}  ·  ${fmtDate(p.mtime)}${tags.length ? '  ·  🏷 ' + tags.join(', ') : ''}`), () => {});
}

// ---------------------------------------------------------------- finished pile

function showEmpty(empty) {
  ui.note.classList.toggle('show', empty);
  if (!empty) return;
  const summary = S.kids.map((k) => `${node(k).name}: ${countUnder(k)}`).join('  ·  ');
  ui.note.replaceChildren(el('h3', 'Pile sorted!'), el('p', summary));
  const btns = el('div.btns');
  const next = pendingPiles()[0];
  if (next) {
    btns.append(el('button.btn.primary', { onclick: () => { const id = next; closeDeck(); setTimeout(() => openDeck(id), 380); } },
      icon('play'), `Next: ${next === rootId() ? 'Photo box' : node(next).name} (${at(next).length})`));
  }
  // Offer to add a level to a pile that just received photos (the rest pile first)
  const order = S.multi ? S.kids : [node(S.nodeId).rest, node(S.nodeId).yes];
  for (const id of order) {
    const c = node(id);
    if (isLeaf(id) && countUnder(id) > 1) {
      btns.append(el('button.btn', {
        onclick: async () => {
          const ok = await hooks.splitDialog(id);
          if (ok) { closeDeck(); setTimeout(() => openDeck(id), 380); }
        },
      }, icon('split'), `Add a level to “${c.name}”`));
      break;
    }
  }
  btns.append(el('button.btn', { onclick: () => closeDeck() }, icon('back'), 'Back to the desk'));
  ui.note.append(btns);
  if (S.done) toast(`${plural(S.done, 'photo')} sorted`);
}

export function relayout() {
  if (!S) return;
  for (const c of S.els.values()) {
    const img = c.querySelector('img');
    const p = byKey.get(c.dataset.key);
    fitCard(c, img.naturalWidth ? img.naturalWidth / img.naturalHeight : (p.w && p.h ? p.w / p.h : .75));
  }
  sizePile();
}

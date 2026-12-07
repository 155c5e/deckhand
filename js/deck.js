// The deck: swipe through the prints waiting on one pile.
// Right → the named "yes" pile, left → "the rest", up → put it at the bottom of the deck.

import { el, $, clamp, hashRand, fmtDate, vibrate, plural } from './util.js';
import { state, byKey, node, at, orderKeys, move, pendingPiles, countUnder, isLeaf, keysUnder, rootId } from './store.js';
import { displayUrl, fileOf } from './sources.js';
import { icon, onBack, lightbox, toast } from './dialogs.js';
import { printEl } from './desk.js';

const VISIBLE = 4;
let S = null;          // current session
let ui = {};
let hooks = {};        // { onClose, splitDialog }

export function initDeck(h) { hooks = h; }

export function openDeck(nodeId) {
  const n = node(nodeId);
  if (!n.yes) return;
  const queue = orderKeys(at(nodeId));
  S = { nodeId, queue, total: queue.length, done: 0, undo: [], flying: new Map(), els: new Map(), trayKeys: { yes: [], rest: [] } };
  S.trayKeys.yes = keysUnder(n.yes).slice(0, 3);
  S.trayKeys.rest = keysUnder(n.rest).slice(0, 3);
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
  for (const f of S.flying.values()) f.finish();
  S = null;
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
  const yes = node(n.yes), rest = node(n.rest);
  const title = S.nodeId === rootId() ? 'Photo box' : n.name;
  const root = $('#deck');
  root.classList.toggle('hide-names', !state.settings.showNames);

  ui.count = el('b', '0');
  ui.bar = el('i');
  ui.stack = el('div.stack');
  ui.note = el('div.empty-note.index-card');
  ui.labelL = el('div.side-label.left', '← ' + rest.name);
  ui.labelR = el('div.side-label.right', yes.name + ' →');
  ui.trayL = tray('left', rest);
  ui.trayR = tray('right', yes);
  ui.undo = el('button.round', { 'aria-label': 'Undo', onclick: () => undo() }, icon('undo'));
  ui.later = el('button.round', { 'aria-label': 'Later — put at the bottom', onclick: () => commit('later') }, icon('later'));

  root.replaceChildren(
    el('header.deck-top',
      el('button.icon-btn', { 'aria-label': 'Back to desk', onclick: () => closeDeck() }, icon('back')),
      el('div.deck-title', el('small', 'sorting'), el('span', title)),
      el('div.deck-count', ui.count, 'left')),
    el('div.progress', ui.bar),
    el('div.table', ui.labelL, ui.labelR, ui.stack, ui.note),
    el('footer.deck-bottom', ui.trayL.el, el('div.deck-mid', ui.undo, ui.later), ui.trayR.el),
  );
  window.addEventListener('keydown', onKey);
  updateCounts();
}

function tray(side, nd) {
  const well = el('div.tray-well', el('div.mini-arrow', icon(side === 'left' ? 'arrowL' : 'arrowR')));
  const count = el('div.tray-count', '0');
  const b = el('button.tray', { class: side, 'aria-label': `Send to ${nd.name}`, onclick: () => commit(side === 'left' ? 'rest' : 'yes') },
    well, el('div.tray-label.tape', nd.name), count);
  const t = { el: b, well, count, side, nodeId: nd.id };
  renderTray(t);
  return t;
}

function trayFor(dir) { return dir === 'yes' ? ui.trayR : ui.trayL; }

function renderTray(t, landKey) {
  const keys = S.trayKeys[t.side === 'left' ? 'rest' : 'yes'];
  t.well.querySelectorAll('.print').forEach((p) => p.remove());
  keys.slice(-3).forEach((k, i, arr) => {
    const r = (hashRand(k, 7) - .5) * 26;
    const x = (hashRand(k, 3) - .5) * 18, y = (hashRand(k, 5) - .5) * 8;
    const pr = printEl(k, { x: x.toFixed(1) + 'px', y: y.toFixed(1) + 'px', r: r.toFixed(1) + 'deg' });
    if (k === landKey && i === arr.length - 1) pr.classList.add('land');
    t.well.append(pr);
  });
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
  const card = el('div.card', { 'data-key': key },
    el('div.photo', img, el('div.noimg', 'No preview for this file type', el('br'), p.name)),
    el('div.caption', el('span', p.name.replace(/\.[^.]+$/, '')), el('small', fmtDate(p.mtime))),
    el('div.stamp.yes', node(n.yes).name),
    el('div.stamp.rest', node(n.rest).name),
    el('div.stamp.later', 'later'));
  const known = p.w && p.h ? p.w / p.h : 0.75;
  fitCard(card, known);
  img.onload = () => {
    if (img.naturalWidth) fitCard(card, img.naturalWidth / img.naturalHeight);
    img.classList.add('ready');
  };
  img.onerror = () => card.classList.add('broken');
  const setSrc = () => { img.src = displayUrl(p); };
  if (p.origin === 'local' && !p.file) fileOf(p).then(setSrc, () => card.classList.add('broken')); else setSrc();
  card.__r = (hashRand(key) - .5) * 12;
  attachDrag(card, key);
  return card;
}

function place(card, i) {
  const r = i === 0 ? card.__r * .25 : card.__r;
  card.style.setProperty('--r', r.toFixed(2) + 'deg');
  card.style.setProperty('--ty', i * 5 + 'px');
  card.style.setProperty('--tx', (i ? (card.__r > 0 ? 1 : -1) * i * 2 : 0) + 'px');
  card.style.setProperty('--s', (1 - i * .025).toFixed(3));
  card.style.setProperty('--shade', (i * .06).toFixed(2));
  card.style.zIndex = String(VISIBLE - i);
  card.classList.toggle('top', i === 0);
}

function renderCards({ deal = false, enterFrom = null } = {}) {
  const want = S.queue.slice(0, VISIBLE);
  for (const [k, c] of S.els) if (!want.includes(k)) { c.remove(); S.els.delete(k); }
  const fresh = [];
  want.forEach((k, i) => {
    let c = S.els.get(k);
    if (!c) {
      c = makeCard(k);
      S.els.set(k, c);
      fresh.push([c, i]);
    }
    place(c, i);
  });
  // DOM order bottom → top (z-index handles it, but keep order sane for a11y)
  [...want].reverse().forEach((k) => ui.stack.append(S.els.get(k)));

  for (const [c, i] of fresh) {
    if (deal) {
      c.animate([
        { transform: `translate(${40 + i * 10}px, 75vh) rotate(${25 - i * 6}deg) scale(.9)`, opacity: 0 },
        { opacity: 1, offset: .3 },
        { transform: getComputedStyle(c).transform },
      ], { duration: 650, delay: (VISIBLE - 1 - i) * 90, easing: 'cubic-bezier(.2,.9,.3,1.1)', fill: 'backwards' });
    } else if (enterFrom && i === 0) {
      // handled by caller (undo)
    } else if (i > 0) {
      c.animate([{ opacity: 0, transform: getComputedStyle(c).transform + ' translateY(16px)' }, { opacity: 1 }], { duration: 400, easing: 'ease-out' });
    }
  }
  showEmpty(!S.queue.length);
  updateCounts();
}

function topCard() { return S && S.queue.length ? S.els.get(S.queue[0]) : null; }

// ---------------------------------------------------------------- drag

function attachDrag(card, key) {
  let pid = null, sx = 0, sy = 0, dx = 0, dy = 0, t0 = 0, lx = 0, ly = 0, lt = 0, vx = 0, vy = 0, grabTop = true, armed = null;

  card.addEventListener('pointerdown', (e) => {
    if (pid !== null || card !== topCard() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pid = e.pointerId;
    card.setPointerCapture(pid);
    sx = lx = e.clientX; sy = ly = e.clientY; t0 = lt = performance.now(); dx = dy = vx = vy = 0; armed = null;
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
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(1.03)`;
    feedback(card, dx, dy);
    const a = decide(dx, dy, 0, 0);
    if (a !== armed) { armed = a; if (a && state.settings.haptics) vibrate(8); }
  });

  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = null;
    card.classList.remove('dragging');
    const dt = performance.now() - t0;
    if (Math.abs(dx) < 6 && Math.abs(dy) < 6 && dt < 350 && e.type === 'pointerup') {
      card.style.transform = '';
      feedback(card, 0, 0);
      return openBig(key);
    }
    const dir = e.type === 'pointerup' ? decide(dx, dy, vx, vy) : null;
    if (dir) commit(dir, { card, vx, vy });
    else {
      card.style.transform = '';
      feedback(card, 0, 0);
    }
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}

function decide(dx, dy, vx, vy) {
  const w = stackBox().w;
  const th = Math.min(120, w * .28);
  if (-dy > th * 1.1 && Math.abs(dy) > Math.abs(dx) * 1.2 && S.queue.length > 1) return 'later';
  if (-vy > 1.1 && Math.abs(vy) > Math.abs(vx) * 1.5 && -dy > 40 && S.queue.length > 1) return 'later';
  if (dx > th || (vx > .7 && dx > 30)) return 'yes';
  if (dx < -th || (vx < -.7 && dx < -30)) return 'rest';
  return null;
}

function feedback(card, dx, dy) {
  const th = Math.min(120, stackBox().w * .28);
  const py = Math.abs(dy) > Math.abs(dx) && dy < 0 ? clamp(-dy / th, 0, 1) : 0;
  const pr = py ? 0 : clamp(dx / th, 0, 1);
  const pl = py ? 0 : clamp(-dx / th, 0, 1);
  setStamp(card.querySelector('.stamp.yes'), pr);
  setStamp(card.querySelector('.stamp.rest'), pl);
  setStamp(card.querySelector('.stamp.later'), py);
  ui.trayR.el.style.setProperty('--hot', pr.toFixed(2));
  ui.trayL.el.style.setProperty('--hot', pl.toFixed(2));
  ui.labelR.classList.toggle('hot', pr > .5);
  ui.labelL.classList.toggle('hot', pl > .5);
}
function setStamp(s, p) { s.style.opacity = p < .15 ? 0 : Math.min(1, (p - .15) * 1.6).toFixed(2); s.style.setProperty('--p', p.toFixed(2)); }

// ---------------------------------------------------------------- actions

export function commit(dir, { card = null, vx = 0 } = {}) {
  if (!S || !S.queue.length) return;
  if (dir === 'later' && S.queue.length < 2) return;
  const key = S.queue[0];
  card = card || S.els.get(key);
  const n = node(S.nodeId);
  if (state.settings.haptics) vibrate(dir === 'later' ? 10 : 16);

  if (!card.classList.contains('dragging') && !card.style.transform) {
    // button / key press: show the stamp briefly so it still feels like a decision
    feedback(card, dir === 'yes' ? 200 : dir === 'rest' ? -200 : 0, dir === 'later' ? -200 : 0);
  }

  S.queue.shift();
  S.els.delete(key);
  if (dir === 'later') {
    S.queue.push(key);
    S.undo.push({ type: 'later', key });
    flyAway(card, -1);
  } else {
    const to = dir === 'yes' ? n.yes : n.rest;
    move(key, to);
    S.done++;
    S.undo.push({ type: 'move', key, from: S.nodeId, to, dir });
    flyToTray(card, key, dir, vx);
  }
  feedbackReset();
  renderCards();
}

function feedbackReset() {
  ui.trayR.el.style.setProperty('--hot', 0);
  ui.trayL.el.style.setProperty('--hot', 0);
  ui.labelR.classList.remove('hot'); ui.labelL.classList.remove('hot');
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
  return { cx: left + w / 2, cy: top + h / 2, w, h, tf: tf === 'none' ? 'none' : tf };
}

function flyToTray(card, key, dir, vx) {
  const t = trayFor(dir);
  const g = detach(card);
  const wr = t.well.getBoundingClientRect();
  const tx = wr.left + wr.width / 2 - g.cx;
  const ty = wr.top + wr.height / 2 - g.cy;
  const sc = 52 / g.w;
  const sign = dir === 'yes' ? 1 : -1;
  const rEnd = (hashRand(key, 7) - .5) * 26;
  // Toss outward first (in the swipe direction), then drop onto the tray.
  const m = new DOMMatrix(g.tf === 'none' ? undefined : g.tf);
  const midX = m.e + sign * Math.max(40, Math.abs(vx) * 90);
  const midY = Math.min(m.f, 0) - 30;
  const anim = card.animate([
    { transform: g.tf },
    { transform: `translate(${midX}px, ${midY}px) rotate(${sign * 22}deg) scale(.82)`, offset: .38 },
    { transform: `translate(${tx}px, ${ty}px) rotate(${rEnd}deg) scale(${sc})` },
  ], { duration: 560, easing: 'cubic-bezier(.35,.6,.3,1)', fill: 'forwards' });
  card.animate([{ boxShadow: getComputedStyle(card).boxShadow }, { boxShadow: '0 1px 2px rgba(0,0,0,.4)' }], { duration: 560, fill: 'forwards' });
  const land = () => {
    if (!S || !S.flying.has(key)) { card.remove(); return; }
    S.flying.delete(key);
    card.remove();
    const tk = S.trayKeys[dir];
    tk.push(key); if (tk.length > 6) tk.shift();
    renderTray(t, key);
  };
  S.flying.set(key, { anim, card, finish: () => { anim.finish(); }, land });
  anim.onfinish = land;
  // pile counts update right away (feels snappier); the print appears on landing
  t.count.textContent = countUnder(t.nodeId);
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
    c.animate([{ transform: `translateY(-80vh) rotate(-10deg)`, opacity: 0 }, { transform: getComputedStyle(c).transform, opacity: 1 }],
      { duration: 480, easing: 'cubic-bezier(.2,.9,.3,1.15)' });
    return;
  }
  // put it back on the pile it came from
  const f = S.flying.get(u.key);
  if (f) { S.flying.delete(u.key); f.card.remove(); }
  move(u.key, u.from);
  S.done--;
  const tk = S.trayKeys[u.dir];
  const ti = tk.lastIndexOf(u.key);
  if (ti >= 0) tk.splice(ti, 1);
  const t = trayFor(u.dir);
  const wr = t.well.getBoundingClientRect();
  renderTray(t);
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

function onKey(e) {
  if (!S || document.querySelector('.sheet.open, .lightbox')) return;
  if (e.target.closest && e.target.closest('input, textarea')) return;
  const k = e.key;
  if (k === 'ArrowRight') { e.preventDefault(); commit('yes'); }
  else if (k === 'ArrowLeft') { e.preventDefault(); commit('rest'); }
  else if (k === 'ArrowUp') { e.preventDefault(); commit('later'); }
  else if (k === 'Backspace' || k === 'z' || k === 'Z') { e.preventDefault(); undo(); }
  else if (k === ' ' || k === 'Enter') { e.preventDefault(); if (S.queue[0]) openBig(S.queue[0]); }
  else if (k === 'Escape') closeDeck();
}

function openBig(key) {
  const p = byKey.get(key);
  lightbox(displayUrl(p), `${p.relPath}  ·  ${fmtDate(p.mtime)}`);
}

// ---------------------------------------------------------------- finished pile

function showEmpty(empty) {
  ui.note.classList.toggle('show', empty);
  if (!empty) return;
  const n = node(S.nodeId);
  const yes = node(n.yes), rest = node(n.rest);
  ui.note.replaceChildren(
    el('h3', 'Pile sorted!'),
    el('p', `${yes.name}: ${countUnder(yes.id)}  ·  ${rest.name}: ${countUnder(rest.id)}`));
  const btns = el('div.btns');
  const next = pendingPiles()[0];
  if (next) {
    const nn = node(next);
    btns.append(el('button.btn.primary', { onclick: () => { const id = next; closeDeck(); setTimeout(() => openDeck(id), 380); } },
      icon('play'), `Next: ${next === rootId() ? 'Photo box' : nn.name} (${at(next).length})`));
  }
  // Offer to add a level to a pile that just received photos
  for (const c of [rest, yes]) {
    if (isLeaf(c.id) && countUnder(c.id) > 1) {
      btns.append(el('button.btn', {
        onclick: async () => {
          const ok = await hooks.splitDialog(c.id);
          if (ok) { closeDeck(); setTimeout(() => openDeck(c.id), 380); }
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
}


// Sheets (index cards that slide up), toasts (sticky notes), lightbox, icons, Android back button.

import { el, $ } from './util.js';

// ---------------------------------------------------------------- icons

const PATHS = {
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  split: '<path d="M12 21v-7M12 14 6 8M12 14l6-6M3 8h6V2M21 8h-6V2"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  later: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4.3 4.3 0 0 1-.5 8.5z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/>',
  images: '<rect x="6" y="3" width="15" height="13" rx="1.5"/><path d="M3 7v12a2 2 0 0 0 2 2h12"/><path d="m21 13-4-4-7 7"/>',
  check: '<path d="M4 12.5 9.5 18 20 6.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  back: '<path d="M15 5 8 12l7 7"/>',
  stay: '<circle cx="12" cy="12" r="8.5"/><path d="M7.5 12h9"/>',
  tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.4"/>',
  zip: '<path d="M6 3h9l4 4v14H6z"/><path d="M11 3v2M11 7v2M11 11v2M10 15h2v3h-2z"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  merge: '<path d="M6 3v6l6 6v6M18 3v6l-6 6"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  arrowR: '<path d="M4 12h15M13 6l6 6-6 6"/>',
  arrowL: '<path d="M20 12H5M11 6l-6 6 6 6"/>',
  phone: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a16 16 0 0 1-2.6 3.2M6.6 6.6C4.3 8.1 3 12 3 12s4 6 9 6c1.5 0 2.9-.5 4.1-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
};
export function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'i ' + cls);
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = PATHS[name] || '';
  return s;
}

// ---------------------------------------------------------------- back button

// One "guard" history entry is kept while anything is open, so the Android back button closes
// the top-most sheet/deck instead of leaving the app. Programmatic closes never call
// history.back() (that races with new pushes and can navigate away from the page).
const backStack = [];
let armed = false;
function arm() { if (!armed) { history.pushState({ deckhand: 1 }, ''); armed = true; } }
window.addEventListener('popstate', () => {
  armed = false;
  const entry = backStack.pop();
  if (entry) { entry.released = true; entry.fn(); }
  if (backStack.length) arm();
});
/** Register something the back button should close. Returns release() for when it closes itself. */
export function onBack(fn) {
  const entry = { fn, released: false };
  backStack.push(entry);
  arm();
  return () => {
    if (entry.released) return;
    entry.released = true;
    const i = backStack.indexOf(entry);
    if (i >= 0) backStack.splice(i, 1);
  };
}

// ---------------------------------------------------------------- sheet

const layer = () => $('#layer');
export const openSheets = [];

export function sheet({ title, body, actions = [], className = '', onClose, dismissable = true, scrim: scrimKind = '' }) {
  const scrim = el('div.scrim', { class: scrimKind });
  const head = el('div.sheet-head', el('h2', title || ''),
    dismissable ? el('button.x', { 'aria-label': 'Close', onclick: () => close() }, icon('x')) : null);
  const bodyEl = el('div.sheet-body', body);
  const foot = el('div.sheet-foot');
  const card = el('div.sheet.index-card', { class: className, role: 'dialog', 'aria-modal': 'true' }, head, bodyEl, foot);
  const api = { el: card, body: bodyEl, foot, close, setActions, setTitle: (t) => { head.firstChild.textContent = t; } };

  function setActions(list) {
    foot.replaceChildren(...list.filter(Boolean).map((a) => a instanceof Node ? a : el('button.btn', {
      class: [a.primary && 'primary', a.danger && 'danger', a.brass && 'brass'].filter(Boolean).join(' '),
      disabled: a.disabled,
      onclick: async (e) => {
        if (a.onClick) {
          const btn = e.currentTarget;
          btn.disabled = true;
          try { const r = await a.onClick(api); if (r !== false && a.close !== false) close(); }
          finally { btn.disabled = false; }
        } else close();
      },
    }, a.icon ? icon(a.icon) : null, a.label)));
    foot.style.display = list.length ? '' : 'none';
  }
  setActions(actions);

  let closed = false;
  // A sheet that can't be dismissed (e.g. filing progress) swallows the back button instead.
  let release;
  const guard = () => { release = onBack(dismissable ? () => close(true) : guard); };
  guard();
  function close(fromBack) {
    if (closed) return;
    closed = true;
    if (!fromBack) release();
    card.classList.remove('open'); scrim.classList.remove('open');
    const i = openSheets.indexOf(api); if (i >= 0) openSheets.splice(i, 1);
    setTimeout(() => { card.remove(); scrim.remove(); }, 450);
    onClose && onClose();
  }
  if (dismissable) scrim.addEventListener('click', () => close());
  layer().append(scrim, card);
  openSheets.push(api);
  requestAnimationFrame(() => requestAnimationFrame(() => { scrim.classList.add('open'); card.classList.add('open'); }));
  const first = card.querySelector('input[autofocus], textarea[autofocus]');
  if (first) setTimeout(() => first.focus(), 350);
  return api;
}

export async function withBusy(text, fn) {
  const s = sheet({ title: text, body: el('div.spinner'), dismissable: false });
  try { return await fn(); } finally { s.close(); }
}

/** Ask for one or more text fields. Resolves values object or null. */
export function ask({ title, intro, fields, ok = 'OK' }) {
  return new Promise((resolve) => {
    let done = false;
    const inputs = {};
    const form = el('form', { onsubmit: (e) => { e.preventDefault(); submit(); } },
      intro ? el('p.hand', intro) : null,
      fields.map((f, i) => el('label.field', el('span', f.label),
        inputs[f.name] = el('input', { type: 'text', value: f.value || '', placeholder: f.placeholder || '', autofocus: i === 0, autocomplete: 'off', enterkeyhint: i === fields.length - 1 ? 'done' : 'next' }))),
      el('button', { type: 'submit', hidden: true }));
    const s = sheet({
      title, body: form,
      actions: [{ label: 'Cancel' }, { label: ok, primary: true, onClick: () => { submit(); return false; } }],
      onClose: () => { if (!done) resolve(null); },
    });
    function submit() {
      const vals = {};
      for (const f of fields) vals[f.name] = inputs[f.name].value.trim();
      if (fields.some((f) => f.required && !vals[f.name])) { inputs[fields.find((f) => f.required && !vals[f.name]).name].focus(); return; }
      done = true; resolve(vals); s.close();
    }
  });
}

export function confirmBox({ title, text, ok = 'OK', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    sheet({
      title, body: el('p.hand', text),
      actions: [{ label: 'Cancel' }, { label: ok, primary: !danger, danger, onClick: () => { done = true; resolve(true); } }],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

// ---------------------------------------------------------------- toast

export function toast(text, { error = false, action, ms = 2800 } = {}) {
  const t = el('div.toast', { class: error ? 'err' : '', style: { '--r': (Math.random() * 3 - 1.5).toFixed(1) + 'deg' } }, el('span', text));
  if (action) t.append(el('button', { onclick: () => { action.fn(); dismiss(); } }, action.label));
  $('#toasts').append(t);
  const timer = setTimeout(dismiss, error ? Math.max(ms, 5000) : ms);
  function dismiss() { clearTimeout(timer); t.classList.add('out'); setTimeout(() => t.remove(), 320); }
  return dismiss;
}

// ---------------------------------------------------------------- lightbox

export function lightbox(src, info) {
  const lb = el('div.lightbox', { role: 'dialog', onclick: () => close() }, el('img', { src, alt: '' }), info ? el('div.info', info) : null);
  layer().append(lb);
  let closed = false;
  const release = onBack(() => close(true));
  function close(fromBack) { if (closed) return; closed = true; if (!fromBack) release(); lb.remove(); }
}

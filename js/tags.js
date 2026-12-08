// Extra tags (needs-editing, wrong-date, …): a rack of kraft-paper luggage tags.

import { el, vibrate } from './util.js';
import { state, tagsOf, toggleTag, addTag, removeTag, tagUsage, emit } from './store.js';
import { sheet, icon, confirmBox, toast, onBack } from './dialogs.js';

/** A kraft luggage tag chip. */
export function tagChip(tag, { on = false, num = null, onclick, removable = false, count = null } = {}) {
  return el('button.ltag', { type: 'button', class: on ? 'on' : '', 'aria-pressed': on ? 'true' : 'false', 'data-tag': tag, onclick },
    el('span.ltag-hole'),
    num != null ? el('span.ltag-num', String(num)) : null,
    el('span.ltag-text', tag),
    count != null ? el('span.ltag-count', String(count)) : null,
    removable ? el('span.ltag-x', icon('x')) : null);
}

/** The little tags hanging off the top of a print in the deck. */
export function renderCardTags(holder, key) {
  const tags = tagsOf(key);
  const prev = new Set([...holder.children].map((c) => c.dataset.tag));
  holder.replaceChildren(...tags.slice(0, 3).map((t, i) => {
    const s = el('span.ctag', { 'data-tag': t, style: { '--i': i } }, t);
    if (!prev.has(t)) s.classList.add('new');
    return s;
  }), ...(tags.length > 3 ? [el('span.ctag.more', { style: { '--i': 3 } }, `+${tags.length - 3}`)] : []));
}

/** Wide enough to show the rack beside the photo instead of over it. */
export const isWide = () => window.innerWidth >= 760 && window.innerWidth >= window.innerHeight * 1.15;

/**
 * Open the tag rack for one photo. onChange(tags) runs after every toggle.
 *
 * opts.host (deck / viewer) keeps the photo fully visible:
 *   host.reserve(side, px)  make room: 'right' (wide side panel) or 'bottom' (portrait sheet); (null, 0) to undo
 *   host.digits             whether 1–9 toggle tags (false when 1–9 already mean something, e.g. trays)
 * On wide screens the rack is a quiet side panel in the empty space next to the photo: no dimming,
 * you can keep sorting / browsing and it follows the photo (api.setKey). On portrait screens it's a
 * compact sheet and the photo shrinks into the space above it.
 */
export function openTagRack(key, onChange, { manage = false, host = null } = {}) {
  let editing = manage;
  let cur = key;
  const rack = el('div.tag-rack');
  const input = el('input', { type: 'text', placeholder: 'New tag…', autocomplete: 'off', enterkeyhint: 'done', maxlength: 40 });
  const editBtn = el('button.btn.ghost.small', { type: 'button', hidden: manage, onclick: () => { editing = !editing; draw(); } });
  const digits = !host || host.digits !== false;

  function draw() {
    const have = new Set(tagsOf(cur));
    const usage = tagUsage();
    rack.replaceChildren(...state.tagList.map((t, i) => tagChip(t, {
      on: !editing && have.has(t),
      num: !editing && digits && i < 9 ? i + 1 : null,
      removable: editing,
      count: editing ? usage.get(t)?.length || 0 : null,
      onclick: () => (editing ? drop(t) : flip(t)),
    })));
    rack.classList.toggle('editing', editing);
    editBtn.textContent = editing ? 'Done editing' : 'Edit list';
  }
  function flip(t) {
    if (!cur) return;
    const on = toggleTag(cur, t);
    if (state.settings.haptics) vibrate(on ? 12 : 6);
    draw();
    const chip = rack.querySelector(`[data-tag="${CSS.escape(t)}"]`);
    if (chip && on) chip.classList.add('punch');
    onChange?.(tagsOf(cur));
  }
  async function drop(t) {
    const n = tagUsage().get(t)?.length || 0;
    if (n && !(await confirmBox({ title: `Delete “${t}”?`, text: `It’s on ${n} photo${n === 1 ? '' : 's'}. It will be taken off them too.`, ok: 'Delete tag', danger: true }))) return;
    removeTag(t);
    draw();
    onChange?.(tagsOf(cur));
  }
  function add() {
    const t = addTag(input.value);
    input.value = '';
    if (!t) return;
    if (!manage && cur) {
      if (!tagsOf(cur).includes(t)) toggleTag(cur, t);
      editing = false;
    }
    draw();
    onChange?.(tagsOf(cur));
    toast(`Tag “${t}” added`);
  }
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  const addRow = el('div.tag-add', input, el('button.btn.small', { type: 'button', onclick: add }, icon('tag'), 'Add'));
  const editRow = el('div', { style: { textAlign: 'right', marginTop: '4px' } }, editBtn);

  let api;
  if (host && !manage && isWide()) api = panel();
  else api = asSheet();

  function keys(e) {
    if (e.target === input || editing) return;
    const n = Number(e.key);
    if (digits && n >= 1 && n <= 9 && state.tagList[n - 1]) { e.preventDefault(); e.stopPropagation(); flip(state.tagList[n - 1]); }
    else if (e.key === 't' || e.key === 'T' || (e.key === 'Enter' && !api.panel) || (e.key === 'Escape' && api.panel)) { e.preventDefault(); e.stopPropagation(); api.close(); }
  }
  window.addEventListener('keydown', keys, true);
  draw();
  return api;

  // -------- portrait / narrow: compact sheet, photo kept visible above it
  function asSheet() {
    const compact = !!host;
    const s = sheet({
      title: manage ? 'Edit tags' : 'Tags',
      className: 'tag-sheet' + (compact ? ' compact' : ''),
      scrim: compact ? 'clear' : '',
      body: el('div',
        compact ? null : el('p.muted', manage
          ? 'Add new tags, or tap one to delete it. Tags are written into the files as keywords when you file away with “Write tags”.'
          : 'Tap to tie a tag on this photo. Tags are written into the file as keywords when you file away with “Write tags”.'),
        rack, addRow, editRow),
      actions: [{ label: 'Done', primary: true }],
      onClose: () => {
        window.removeEventListener('keydown', keys, true);
        if (compact) { ro.disconnect(); window.removeEventListener('resize', fit); host.reserve(null, 0); }
        emit('tags');
        api.onClose?.();
      },
    });
    let ro = null;
    const fit = () => host.reserve('bottom', s.el.offsetHeight);
    if (compact) {
      ro = new ResizeObserver(fit); ro.observe(s.el);
      window.addEventListener('resize', fit);
      fit();
    }
    return { close: () => s.close(), setKey: (k) => { cur = k; draw(); }, panel: false, el: s.el };
  }

  // -------- wide: side panel in the empty space next to the photo
  function panel() {
    const title = el('h2', 'Tags');
    const p = el('aside.tag-panel.index-card', { role: 'complementary', 'aria-label': 'Tags' },
      el('div.sheet-head', title, el('button.x', { 'aria-label': 'Close tags', onclick: () => close() }, icon('x'))),
      el('div.tag-panel-body', el('p.muted.small-note', 'Stays open while you go. ', el('b', 'T'), ' or ', el('b', 'Esc'), ' closes it.'), rack, addRow, editRow));
    document.querySelector('#layer').append(p);
    const width = () => Math.min(360, Math.max(280, Math.round(window.innerWidth * .28)));
    const place = () => { p.style.width = width() + 'px'; host.reserve('right', width() + 24); };
    place();
    window.addEventListener('resize', place);
    requestAnimationFrame(() => requestAnimationFrame(() => p.classList.add('open')));
    let closed = false;
    const release = onBack(() => close(true));
    function close(fromBack) {
      if (closed) return;
      closed = true;
      if (!fromBack) release();
      window.removeEventListener('keydown', keys, true);
      window.removeEventListener('resize', place);
      p.classList.remove('open');
      host.reserve(null, 0);
      setTimeout(() => p.remove(), 450);
      emit('tags');
      api.onClose?.();
    }
    return {
      close: () => close(), panel: true, el: p,
      setKey: (k) => { cur = k; draw(); title.textContent = 'Tags'; },
    };
  }
}

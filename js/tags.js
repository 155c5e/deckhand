// Extra tags (needs-editing, wrong-date, …): a rack of kraft-paper luggage tags.

import { el, vibrate } from './util.js';
import { state, tagsOf, toggleTag, addTag, removeTag, tagUsage, emit } from './store.js';
import { sheet, icon, confirmBox, toast } from './dialogs.js';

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

/** Open the tag rack for one photo. onChange(tags) runs after every toggle. */
export function openTagRack(key, onChange, { manage = false } = {}) {
  let editing = manage;
  const rack = el('div.tag-rack');
  const input = el('input', { type: 'text', placeholder: 'New tag…', autocomplete: 'off', enterkeyhint: 'done', maxlength: 40 });
  const editBtn = el('button.btn.ghost.small', { type: 'button', hidden: manage, onclick: () => { editing = !editing; draw(); } });

  function draw() {
    const have = new Set(tagsOf(key));
    const usage = tagUsage();
    rack.replaceChildren(...state.tagList.map((t, i) => tagChip(t, {
      on: !editing && have.has(t),
      num: !editing && i < 9 ? i + 1 : null,
      removable: editing,
      count: editing ? usage.get(t)?.length || 0 : null,
      onclick: () => (editing ? drop(t) : flip(t)),
    })));
    rack.classList.toggle('editing', editing);
    editBtn.textContent = editing ? 'Done editing' : 'Edit list';
  }
  function flip(t) {
    const on = toggleTag(key, t);
    if (state.settings.haptics) vibrate(on ? 12 : 6);
    draw();
    const chip = rack.querySelector(`[data-tag="${CSS.escape(t)}"]`);
    if (chip && on) chip.classList.add('punch');
    onChange?.(tagsOf(key));
  }
  async function drop(t) {
    const n = tagUsage().get(t)?.length || 0;
    if (n && !(await confirmBox({ title: `Delete “${t}”?`, text: `It’s on ${n} photo${n === 1 ? '' : 's'}. It will be taken off them too.`, ok: 'Delete tag', danger: true }))) return;
    removeTag(t);
    draw();
    onChange?.(tagsOf(key));
  }
  function add() {
    const t = addTag(input.value);
    input.value = '';
    if (!t) return;
    if (!manage) {
      if (!tagsOf(key).includes(t)) toggleTag(key, t);
      editing = false;
    }
    draw();
    onChange?.(tagsOf(key));
    toast(`Tag “${t}” added`);
  }
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });

  const s = sheet({
    title: manage ? 'Edit tags' : 'Tags',
    className: 'tag-sheet',
    body: el('div',
      el('p.muted', manage
        ? 'Add new tags, or tap one to delete it. Tags are written into the files as keywords when you file away with “Write tags”.'
        : 'Tap to tie a tag on this photo. Tags are written into the file as keywords when you file away with “Write tags”.'),
      rack,
      el('div.tag-add', input, el('button.btn.small', { type: 'button', onclick: add }, icon('tag'), 'Add')),
      el('div', { style: { textAlign: 'right', marginTop: '4px' } }, editBtn)),
    actions: [{ label: 'Done', primary: true }],
    onClose: () => { window.removeEventListener('keydown', keys, true); emit('tags'); },
  });
  function keys(e) {
    if (e.target === input || editing) return;
    const n = Number(e.key);
    if (n >= 1 && n <= 9 && state.tagList[n - 1]) { e.preventDefault(); e.stopPropagation(); flip(state.tagList[n - 1]); }
    else if (e.key === 'Enter' || e.key === 't' || e.key === 'T') { e.preventDefault(); e.stopPropagation(); s.close(); }
  }
  window.addEventListener('keydown', keys, true);
  draw();
  return s;
}

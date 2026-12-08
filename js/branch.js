// "Folder, tag or nothing?" editor for one pile (a branch of the tree).
//
//  📁 Folder  → (•) sub-folder of the parent pile's folder   Sorted/Main/Family
//               ( ) custom path                               Pictures/Memes  or  /Memes (pCloud top)
//  🏷 Tag     → no folder; the pile name is saved as a tag.
//  ⊖ Nothing → no folder, no tag: the photos stay where they are (or in the parent pile's folder).

import { el } from './util.js';
import { state, node, folderOf, cleanPath, outOf, roleOf, configure, rootId } from './store.js';
import { icon, sheet, toast } from './dialogs.js';
import { choosePcloudFolder } from './pcloudui.js';
import { basePath } from './apply.js';

/** Human-readable folder path for a folderOf() result. */
export function folderLabel(f) {
  if (!f) return '';
  if (f.anchor === 'base') return [...basePath(), ...f.segs].join('/');
  if (f.anchor === 'cloud') return 'pCloud: /' + f.segs.join('/');
  return (f.anchor === 'root' ? '/' : '') + f.segs.join('/');
}

/** The folder a new sub-folder pile under `parentId` would sit in. */
function parentFolder(parentId) {
  const f = parentId === rootId() ? null : folderOf(parentId, { asSplit: true, flatten: false });
  return f ? folderLabel(f) : basePath().join('/');
}

/**
 * opts: { cfg:{name,out,folderMode,folderPath}, parentId, badge, removable, onRemove, placeholder, nameLabel }
 * returns { el, value(), focus() }
 */
export function branchEditor(opts) {
  const cfg = { name: '', out: 'folder', folderMode: 'sub', folderPath: '', cloud: false, ...opts.cfg };
  let cloud = !!cfg.cloud;
  const isPcloud = state.source?.type === 'pcloud';
  const nameIn = el('input', { type: 'text', value: cfg.name, placeholder: opts.placeholder || 'Pile name', autocomplete: 'off', 'aria-label': opts.nameLabel || 'Pile name' });
  const pathIn = el('input', { type: 'text', value: cfg.folderPath, placeholder: isPcloud ? 'e.g. Pictures/Memes  or  /Memes' : 'e.g. Pictures/Memes', autocomplete: 'off', 'aria-label': 'Folder path' });
  const subPrev = el('code.path-prev');
  const tagPrev = el('span');
  const grp = 'm' + Math.random().toString(36).slice(2, 8);
  const subRadio = el('input', { type: 'radio', name: grp, checked: cfg.folderMode !== 'custom' });
  const cusRadio = el('input', { type: 'radio', name: grp, checked: cfg.folderMode === 'custom' });
  const segFolder = el('button.seg', { type: 'button', onclick: () => setOut('folder') }, icon('folder'), 'Folder');
  const segTag = el('button.seg', { type: 'button', onclick: () => setOut('tag') }, icon('tag'), 'Tag');
  const segStay = el('button.seg', { type: 'button', onclick: () => setOut('stay') }, icon('stay'), 'Nothing');
  const cloudTag = el('span.cloud-tag', icon('cloud'), 'pCloud',
    isPcloud ? null : el('button.x', { type: 'button', 'aria-label': 'Use a path on this device instead', title: 'Not pCloud: a path on this device', onclick: (e) => { e.preventDefault(); cloud = false; draw(); pathIn.focus(); } }, icon('x')));
  const pathHint = el('small');
  const pickBtn = el('button.btn.small.pc-pick', { type: 'button', onclick: (e) => { e.preventDefault(); pick(); } }, icon('cloud'), 'Choose in pCloud…');
  const folderBox = el('div.branch-folder',
    el('label.radio', subRadio, el('span', el('b', 'Sub-folder of the parent'), subPrev)),
    el('label.radio', cusRadio, el('span', el('b', 'Custom folder path'), el('span.path-row', cloudTag, pathIn), pathHint, pickBtn)));
  async function pick() {
    const nm = nameIn.value.trim() || 'this pile';
    const r = await choosePcloudFolder({ title: `Folder for “${nm}”`, ok: 'Use this folder', allowCreate: true, start: cloud ? pathIn.value : '/' });
    if (!r) return;
    if (r.path === '/') { toast('Pick a folder inside your pCloud, not the very top', { error: true }); return; }
    pathIn.value = r.path;
    cloud = true;
    cusRadio.checked = true;
    draw();
  }
  const tagBox = el('div.branch-tag', icon('tag'), tagPrev);
  const stayPrev = el('span');
  const stayBox = el('div.branch-tag', icon('stay'), stayPrev);
  const box = el('div.branch',
    el('div.branch-row',
      opts.badge != null ? el('span.branch-badge', opts.badge) : null,
      nameIn,
      opts.removable ? el('button.x', { type: 'button', 'aria-label': 'Remove', onclick: () => opts.onRemove?.(box) }, icon('x')) : null),
    el('div.segs', segFolder, segTag, segStay),
    folderBox, tagBox, stayBox);

  let out = cfg.out === 'tag' || cfg.out === 'stay' ? cfg.out : 'folder';
  function setOut(o) { out = o; draw(); }
  function draw() {
    const nm = nameIn.value.trim() || nameIn.placeholder.replace(/^e\.g\. /, '') || 'Pile';
    segFolder.setAttribute('aria-pressed', out === 'folder' ? 'true' : 'false');
    segTag.setAttribute('aria-pressed', out === 'tag' ? 'true' : 'false');
    folderBox.hidden = out !== 'folder';
    segStay.setAttribute('aria-pressed', out === 'stay' ? 'true' : 'false');
    tagBox.hidden = out !== 'tag';
    stayBox.hidden = out !== 'stay';
    const inFolder = opts.parentId && opts.parentId !== rootId() ? folderOf(opts.parentId, { asSplit: true, flatten: false }) : null;
    stayPrev.textContent = inFolder
      ? `No folder and no tag of its own: files go where the parent pile puts them (${folderLabel(inFolder)}).`
      : 'Files stay where they are and get no tags. Just a way to set photos aside as sorted.';
    const parent = parentFolder(opts.parentId);
    subPrev.textContent = (parent ? parent + '/' : '') + nm;
    tagPrev.textContent = `Files stay where they are and get the keyword “${nm}”.`;
    pathIn.classList.toggle('dim', !cusRadio.checked);
    cloudTag.hidden = !cloud;
    pathIn.placeholder = cloud ? '/Photos/Trips' : isPcloud ? 'e.g. Pictures/Memes  or  /Memes' : 'e.g. Pictures/Memes';
    pathHint.textContent = cloud
      ? (isPcloud ? 'A folder in your pCloud, counted from the top.' : 'A folder in your pCloud. The photos are uploaded there when you file away.')
      : (isPcloud ? 'Inside the folder you opened. Start with / for the top of your pCloud.' : 'Inside the folder you opened (or the ZIP). Or pick a folder in your pCloud:');
  }
  [nameIn, pathIn].forEach((i) => i.addEventListener('input', draw));
  [subRadio, cusRadio].forEach((r) => r.addEventListener('change', () => { draw(); if (cusRadio.checked) pathIn.focus(); }));
  pathIn.addEventListener('focus', () => { cusRadio.checked = true; draw(); });
  draw();

  return {
    el: box,
    focus: () => nameIn.focus(),
    nameInput: nameIn,
    value: () => ({
      name: nameIn.value.trim(),
      out,
      folderMode: cusRadio.checked && cleanPath(pathIn.value) ? 'custom' : 'sub',
      folderPath: cusRadio.checked ? cleanPath(pathIn.value, true) : '',
      cloud: cusRadio.checked && cloud && !!cleanPath(pathIn.value),
    }),
  };
}

/** Sheet to change one existing pile's name and folder/tag setting. */
export function pileSettings(id) {
  const n = node(id);
  const role = roleOf(id);
  const ed = branchEditor({ cfg: { name: n.name, out: outOf(n), folderMode: n.folderMode, folderPath: n.folderPath, cloud: n.cloud }, parentId: n.parent });
  const body = el('div',
    role === 'pass' ? el('p.muted', '“The rest” piles that are split again don’t make a folder or a tag of their own — this setting applies if you remove the level below.') : null,
    ed.el);
  sheet({
    title: 'Pile settings', body,
    actions: [{ label: 'Cancel' }, {
      label: 'Save', primary: true, icon: 'check',
      onClick: () => {
        const v = ed.value();
        if (!v.name) { ed.focus(); return false; }
        configure(id, v);
        toast(v.out === 'tag' ? `“${v.name}” is now a tag pile` : v.out === 'stay' ? `“${v.name}” leaves its photos where they are, untagged` : `“${v.name}” → ${folderLabel(folderOf(id, { flatten: false }))}`);
        return true;
      },
    }],
  });
  setTimeout(() => ed.focus(), 350);
}

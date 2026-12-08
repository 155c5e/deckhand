import { el, $, plural, fmtBytes, debounce } from './util.js';
import * as store from './store.js';
import { state, photos, on } from './store.js';
import { local, pcloud, releaseUrls } from './sources.js';
import { initDesk, renderDesk, splitDialog } from './desk.js';
import { initDeck, openDeck, deckOpen, relayout } from './deck.js';
import { initViewer, openViewer } from './viewer.js';
import { sheet, toast, icon, confirmBox } from './dialogs.js';
import { plan, run, target } from './apply.js';
import { saveProgress, downloadSession, loadSessionFile, offerPcloudSession, savedLabel } from './session.js';

store.load();

initDesk({ openDeck, openSource, openApply, openSettings, reopenLocal, reloadPcloud, openViewer });
initViewer({ onClose: () => renderDesk() });
initDeck({ onClose: () => renderDesk(), splitDialog });
on(() => { if (!deckOpen()) renderDesk(); });
renderDesk();
window.addEventListener('resize', debounce(() => relayout(), 150));
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S') && !deckOpen()) { e.preventDefault(); saveProgress(); }
});

// ---------------------------------------------------------------- startup

(async function start() {
  if (pcloud.finishOAuth()) {
    toast('Signed in to pCloud');
    pickPcloudFolder();
    return;
  }
  if (state.source?.type === 'pcloud' && pcloud.ok) reloadPcloud(true);
})();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------------------------------------------------------------- loading photos

function useLoaded(list, source) {
  releaseUrls();
  state.source = source;
  store.setPhotos(list);
  const pend = store.totalPending();
  if (!list.length) toast('No photos found there', { error: true });
  else toast(`${plural(list.length, 'photo')} on the desk${pend ? ` · ${pend} to sort` : ''}`);
}

async function withBusy(text, fn) {
  const s = sheet({ title: text, body: el('div.spinner'), dismissable: false });
  try { return await fn(); } finally { s.close(); }
}

function openSource() {
  const s = sheet({
    title: 'Where are your photos?',
    body: el('div',
      el('h4', 'On this device'),
      el('div.choice-grid',
        local.canPickDirectory
          ? choice('folder', 'Open a folder', 'Sorted photos are moved into sub-folders right there, or tagged in place.', async () => {
            s.close();
            try {
              const r = await withBusy('Reading folder…', () => local.pickDirectory());
              useLoaded(r.photos, { type: 'local', label: r.label, hasHandle: true });
            } catch (e) { if (e.name !== 'AbortError') toast(e.message, { error: true }); }
          })
          : choice('folder', 'Choose a folder', 'Your browser can only read files, so you’ll get a ZIP with the folders (or tagged files) at the end.', () => { s.close(); pickInput('#pick-dir'); }),
        choice('images', 'Pick photos', 'Choose photos from your gallery.', () => { s.close(); pickInput('#pick-files'); })),
      el('label.check', { style: { marginTop: '6px' } },
        el('input', { type: 'checkbox', checked: state.settings.recursive, onchange: (e) => { state.settings.recursive = e.target.checked; store.save(); } }),
        el('span', el('b', 'Include sub-folders'), el('small', `Skips the “${state.settings.baseFolder || 'Sorted'}” output folder.`))),
      el('h4', 'pCloud'),
      el('div.choice-grid',
        pcloud.ok
          ? choice('cloud', 'Choose a pCloud folder', 'Connected. Photos are moved and tagged directly in your pCloud.', () => { s.close(); pickPcloudFolder(); })
          : choice('cloud', 'Connect pCloud', 'With an access token / API key, or by signing in.', () => { s.close(); connectPcloud(); })),
      pcloud.ok ? el('button.btn.ghost.small', { style: { marginTop: '8px' }, onclick: () => { pcloud.logout(); s.close(); toast('Disconnected from pCloud'); } }, icon('logout'), 'Disconnect pCloud') : null),
  });
}

function choice(ic, title, sub, onclick) {
  return el('button.choice', { type: 'button', onclick }, el('span.ico', icon(ic)), el('span', el('b', title), el('small', sub)));
}

function pickInput(sel) {
  const input = $(sel);
  input.value = '';
  input.onchange = () => {
    if (!input.files.length) return;
    const r = local.fromFileList(input.files);
    useLoaded(r.photos, { type: 'local', label: r.label, hasHandle: false });
  };
  input.click();
}

async function reopenLocal() {
  try {
    const r = await withBusy('Reading folder…', () => local.reopen());
    if (!r) return openSource();
    useLoaded(r.photos, { type: 'local', label: r.label, hasHandle: true });
  } catch (e) { toast(e.message, { error: true }); }
}

// ---------------------------------------------------------------- pCloud

function connectPcloud() {
  const tokenIn = el('textarea', { placeholder: 'Paste your pCloud access token here', autocomplete: 'off', spellcheck: false, value: '' });
  const idIn = el('input', { type: 'text', placeholder: 'Client ID', value: state.pcloud.clientId || '' });
  const emailIn = el('input', { type: 'email', placeholder: 'you@example.com', autocomplete: 'username' });
  const passIn = el('input', { type: 'password', autocomplete: 'current-password' });
  const redirect = location.origin + location.pathname;

  const s = sheet({
    title: 'Connect pCloud',
    body: el('div',
      el('p.muted', 'Everything happens between this page and pCloud: your token is kept only in this browser.'),
      el('label.field', el('span', 'Access token (API key)'), tokenIn),
      el('button.btn.primary.wide', {
        onclick: async () => {
          if (!tokenIn.value.trim()) return tokenIn.focus();
          try {
            const u = await withBusy('Checking token…', () => pcloud.connect(tokenIn.value));
            s.close(); toast(`Connected${u.email ? ' as ' + u.email : ''}`); pickPcloudFolder();
          } catch (e) { toast(`pCloud said: ${e.message}`, { error: true }); }
        },
      }, icon('key'), 'Connect with token'),
      el('details.more',
        el('summary', 'Sign in with pCloud (OAuth)'),
        el('p.muted', 'Create an app at ', el('b', 'docs.pcloud.com → My applications'), ', add this page as a redirect URI, then paste its Client ID here:'),
        el('p', el('code', redirect)),
        el('label.field', el('span', 'Client ID'), idIn),
        el('button.btn.wide', { onclick: () => { if (idIn.value.trim()) pcloud.beginOAuth(idIn.value); else idIn.focus(); } }, icon('cloud'), 'Sign in with pCloud')),
      el('details.more',
        el('summary', 'Log in with email & password'),
        el('p.muted', 'Your password goes straight to pCloud to get a token and is not saved. Doesn’t work with two-factor login.'),
        el('label.field', el('span', 'Email'), emailIn),
        el('label.field', el('span', 'Password'), passIn),
        el('button.btn.wide', {
          onclick: async () => {
            try {
              const u = await withBusy('Logging in…', () => pcloud.login(emailIn.value.trim(), passIn.value));
              passIn.value = '';
              s.close(); toast(`Connected as ${u.email}`); pickPcloudFolder();
            } catch (e) { toast(`pCloud said: ${e.message}`, { error: true }); }
          },
        }, 'Log in'))),
  });
}

async function pickPcloudFolder() {
  let trail = [{ id: 0, name: 'pCloud' }];
  const list = el('div.menu-list');
  const crumbs = el('div.crumbs');
  const rec = el('input', { type: 'checkbox', checked: state.settings.recursive, onchange: (e) => { state.settings.recursive = e.target.checked; store.save(); } });
  const s = sheet({
    title: 'Choose a pCloud folder',
    body: el('div', crumbs, list, el('label.check', rec, el('span', el('b', 'Include sub-folders'), el('small', `Skips the “${state.settings.baseFolder || 'Sorted'}” output folder.`)))),
    actions: [{ label: 'Cancel' }, { label: 'Use this folder', primary: true, icon: 'check', onClick: () => { load(); } }],
  });

  async function go(id, name, push = true) {
    list.replaceChildren(el('div.spinner'));
    try {
      const { meta, folders } = await pcloud.subfolders(id);
      if (push) {
        const i = trail.findIndex((t) => t.id === id);
        if (i >= 0) trail = trail.slice(0, i + 1); else trail.push({ id, name: meta.name || name });
      }
      crumbs.replaceChildren(...trail.map((t) => el('button', { onclick: () => go(t.id, t.name) }, t.id === 0 ? '/' : t.name)));
      list.replaceChildren(...(folders.length ? folders.map((f) => el('button.menu-item', { onclick: () => go(f.folderid, f.name) }, icon('folder'), f.name))
        : [el('p.muted', { style: { padding: '8px 10px' } }, 'No sub-folders here.')]));
    } catch (e) {
      list.replaceChildren(el('p.hand', `Couldn’t open that folder: ${e.message}`));
      if (e.code === 1000 || e.code === 2000 || e.code === 2094) { pcloud.logout(); s.close(); connectPcloud(); }
    }
  }
  async function load() {
    const cur = trail[trail.length - 1];
    const path = '/' + trail.slice(1).map((t) => t.name).join('/');
    state.source = { type: 'pcloud', folderId: cur.id, path };
    store.save();
    await reloadPcloud();
  }
  go(0, 'pCloud');
}

async function reloadPcloud(quiet) {
  const src = state.source;
  if (!pcloud.ok) return connectPcloud();
  try {
    const r = await withBusy('Fetching photo list from pCloud…', () => pcloud.loadPhotos(src.folderId, state.settings.recursive));
    useLoaded(r.photos, { type: 'pcloud', folderId: src.folderId, path: src.path || r.path });
    offerPcloudSession(r.session);
  } catch (e) {
    toast(`pCloud: ${e.message}`, { error: true });
    if (!quiet && (e.code === 1000 || e.code === 2000 || e.code === 2094)) connectPcloud();
  }
}

// ---------------------------------------------------------------- filing away

function openApply() {
  const pl = plan();
  const tgt = target();
  const base = el('input', { type: 'text', value: state.settings.baseFolder, placeholder: '(none)' });
  const moveCb = el('input', { type: 'checkbox', checked: state.settings.moveFiles });
  const tagCb = el('input', { type: 'checkbox', checked: state.settings.writeTags });
  const nestCb = el('input', { type: 'checkbox', checked: state.settings.nested });
  const kwCb = el('input', { type: 'checkbox', checked: state.settings.tagFolders });
  let zipMode = 'zip';

  const folders = el('ul.folder-list');
  const drawFolders = () => {
    const pl2 = plan();
    const list = [...pl2.folders].sort((a, b2) => a[0].localeCompare(b2[0]));
    folders.replaceChildren(...list.map(([f, n]) => el('li', el('span', '📁 ' + (f || '(the folder you opened)')), el('span', n))));
    if (!list.length) folders.append(el('li.muted', el('span', 'No folder piles: every pile is a tag.')));
    rootNote.hidden = tgt === 'pcloud' || !list.some(([f]) => f.startsWith('/'));
  };
  const rootNote = el('p.muted', { hidden: true }, 'Paths starting with / are pCloud top-level folders. Here they are made inside the folder you opened (or the ZIP).');
  const tagNote = el('p.tag-warn');
  const drawTagNote = () => {
    const warn = [];
    if (pl.tagPiled && !tagCb.checked) warn.push(`🏷 ${plural(pl.tagPiled, 'photo is', 'photos are')} in tag piles. Without “Write tags” that sorting isn’t saved into the files at all.`);
    else if (pl.tagged && !tagCb.checked) warn.push(`🏷 ${plural(pl.tagged, 'photo has', 'photos have')} tags. Tick “Write tags” to save them into the files, or they stay only in this app.`);
    if (!moveCb.checked && !tagCb.checked) warn.push('Pick at least one: move or write tags.');
    tagNote.textContent = warn.join(' ');
    tagNote.hidden = !tagNote.textContent;
  };
  drawTagNote();
  const sync = () => {
    drawTagNote();
    state.settings.baseFolder = base.value.trim();
    state.settings.moveFiles = moveCb.checked;
    state.settings.writeTags = tagCb.checked;
    state.settings.nested = nestCb.checked;
    state.settings.tagFolders = kwCb.checked;
    kwRow.hidden = !tagCb.checked;
    store.save();
    drawFolders();
    s.setActions(actions());
  };
  [base, moveCb, tagCb, nestCb, kwCb].forEach((i) => i.addEventListener('input', sync));
  const kwRow = el('label.check.sub', { hidden: !tagCb.checked }, kwCb, el('span', el('b', 'Also add folder-pile names as keywords'), el('small', 'e.g. a photo in Main/Family also gets “Main” and “Family”. Tag piles and your own tags are always written.')));

  const where = {
    pcloud: `Folders are created in pCloud under ${state.source?.path || '/'}${state.source?.path === '/' ? '' : '/'}…  Files are moved, not copied. Tagged files are re-uploaded with the same name and date (pCloud keeps the previous version).`,
    folder: `Files are moved inside “${state.source?.label}”. Tags are written into the files in place.`,
    zip: 'Your browser can’t change files on this device, so you’ll get a ZIP containing the folders (and/or tagged copies). Unzip it wherever you like.',
  }[tgt];

  const zipChoice = tgt === 'zip' && local.canPickDirectory ? el('div',
    el('label.check', el('input', { type: 'radio', name: 'zm', checked: true, onchange: () => { zipMode = 'zip'; } }), el('span', el('b', 'Download a ZIP'))),
    el('label.check', el('input', { type: 'radio', name: 'zm', onchange: () => { zipMode = 'copyto'; } }), el('span', el('b', 'Copy into a folder I choose'), el('small', 'The originals stay where they are.')))) : null;

  const body = el('div',
    el('p.hand', `${plural(pl.items.length, 'photo')} ready to file${pl.untouched ? `. ${plural(pl.untouched, 'photo')} still unsorted at the top stay where they are.` : '.'}`),
    pl.copies ? el('p.muted', `${plural(pl.copies, 'photo')} ${pl.copies === 1 ? 'is' : 'are'} in more than one pile: moved into the first folder and copied into the others.`) : null,
    tagNote,
    el('h4', 'What to do'),
    el('label.check', moveCb, el('span', el('b', 'Move into folders'), el('small', 'Folder piles go to their folder (set per pile on the desk: ⋯ → Name, folder or tag).'))),
    el('label.check', tagCb, el('span', el('b', 'Write tags into the files'), el('small', 'Tag piles, ♥ favourite, NSFW and your tags (needs-editing, wrong-date…) become keywords (EXIF XPKeywords + XMP). Windows Explorer, Lightroom, digiKam and others can search and filter by them. Formats that can’t hold tags (HEIC, WebP…) get a .xmp sidecar.'))),
    kwRow,
    el('h4', 'Folders'),
    el('label.field', el('span', 'Sub-folder piles go inside'), base),
    el('label.check', nestCb, el('span', el('b', 'Nested folders'), el('small', 'Main/Family instead of just Family. Custom folder paths are used exactly as typed.'))),
    folders, rootNote,
    el('h4', 'Where'),
    el('p.muted', where),
    zipChoice);

  const actions = () => [
    { label: 'Cancel' },
    { label: 'File them away', primary: true, icon: 'folder', disabled: !plan({ tags: tagCb.checked, tagFolders: kwCb.checked }).items.length || (!moveCb.checked && !tagCb.checked), onClick: () => { go(); } },
  ];
  const s = sheet({ title: 'File them away', body, actions: actions() });
  drawFolders();

  async function go() {
    const opts = { move: moveCb.checked, tags: tagCb.checked, tagFolders: kwCb.checked, dest: tgt === 'zip' ? zipMode : tgt };
    if (opts.dest === 'copyto') {
      try { opts.destDir = await window.showDirectoryPicker({ id: 'deckhand-out', mode: 'readwrite' }); }
      catch { return; }
    }
    if (opts.dest === 'folder' && opts.tags && !opts.move) {
      const ok = await confirmBox({ title: 'Write tags into the originals?', text: 'The files are changed in place. Their “modified” date will change to today (the photo’s own capture date inside the file is kept).', ok: 'Write tags' });
      if (!ok) return;
    }
    s.close();
    progress(opts);
  }
}

async function progress(opts) {
  let stop = false;
  const meter = el('i');
  const line = el('p.muted', 'Starting…');
  const s = sheet({
    title: opts.move || opts.dest === 'copyto' ? 'Filing…' : 'Tagging…', body: el('div', el('div.meter', meter), line), dismissable: false,
    actions: [{ label: 'Stop', onClick: () => { stop = true; line.textContent = 'Stopping after this file…'; return false; } }],
  });
  const res = await run({
    ...opts,
    shouldStop: () => stop,
    onProgress: (i, n, name) => { meter.style.width = (n ? (i / n) * 100 : 100) + '%'; line.textContent = name ? `${i + 1} / ${n} · ${name}` : 'Done'; },
  });
  s.close();
  if (res.filedKeys.length) store.removePhotos(res.filedKeys);
  done(res);
}

function done(res) {
  const body = el('div',
    el('p.hand', `${plural(res.done, 'photo')} done.${res.sidecars ? ` ${plural(res.sidecars, 'sidecar .xmp file')} written for formats that can’t hold tags.` : ''}`));
  if (res.failed.length) {
    body.append(el('h4', `${res.failed.length} didn’t work`), el('div.log', res.failed.map((f) => el('div', `${f.name}: ${f.error}`))));
  }
  let url;
  const acts = [{ label: 'Close', onClick: () => { if (url) setTimeout(() => URL.revokeObjectURL(url), 60000); } }];
  if (res.zip) {
    url = URL.createObjectURL(res.zip);
    const name = `deckhand-${new Date().toISOString().slice(0, 10)}.zip`;
    const a = el('a.btn.primary', { href: url, download: name }, icon('download'), `Download ZIP (${fmtBytes(res.zip.size)})`);
    body.append(el('p', { style: { marginTop: '12px' } }, a));
    setTimeout(() => a.click(), 300);
  }
  if (res.filedKeys.length) body.append(el('p.muted', 'Filed photos were taken off the desk. Your piles stay set up for next time.'));
  sheet({ title: res.failed.length ? 'Finished, with problems' : 'All filed away', body, actions: acts });
}

// ---------------------------------------------------------------- settings

function openSettings() {
  const cb = (key, title, sub) => el('label.check',
    el('input', { type: 'checkbox', checked: state.settings[key], onchange: (e) => { state.settings[key] = e.target.checked; store.save(); } }),
    el('span', el('b', title), sub ? el('small', sub) : null));
  const order = el('select', { onchange: (e) => { state.settings.order = e.target.value; store.save(); } },
    ['date', 'name', 'shuffle'].map((v) => el('option', { value: v, selected: state.settings.order === v }, { date: 'Oldest first', name: 'By file name', shuffle: 'Shuffled' }[v])));
  sheet({
    title: 'Settings',
    body: el('div',
      el('label.field', el('span', 'Deck order'), order),
      cb('haptics', 'Vibrate on swipe'),
      cb('showNames', 'Show file names on prints'),
      cb('blurNsfw', 'Blur NSFW thumbnails', 'On the desk, in trays and when browsing piles. The deck itself always shows the photo.'),
      el('h4', 'Saved progress'),
      el('p.muted', `${savedLabel()}. Sorting is kept in this browser as you go. Save also puts a copy in your pCloud folder (.deckhand-session.json) so another device can pick it up. Nothing is filed until you press File away.`),
      el('div.src-actions',
        el('button.btn.small', { onclick: () => saveProgress() }, icon('save'), 'Save now'),
        el('button.btn.small', { onclick: () => downloadSession() }, icon('download'), 'Download session file'),
        el('button.btn.small', { onclick: () => loadSessionFile() }, icon('refresh'), 'Load session file')),
      el('h4', 'Gestures'),
      el('p.muted', 'Two-way piles: swipe right → named pile, left → the rest. Several piles: tap a tray or drag the print onto it; turn on “Several” to pick more than one. Everywhere: swipe up → later, tap → view big, ♥ → favourite, 18+ → NSFW, tag button → more tags. Keyboard: ← → ↑, 1–9 for trays, S for Several, H for ♥, N for NSFW, T for tags, Z to undo, Space to view, Ctrl+S to save.'),
      el('h4', 'pCloud'),
      el('p.muted', pcloud.ok ? `Connected (${state.pcloud.host === 'eapi.pcloud.com' ? 'EU' : 'US'} region).` : 'Not connected.'),
      pcloud.ok ? el('button.btn.small', { onclick: () => { pcloud.logout(); toast('Disconnected from pCloud'); } }, icon('logout'), 'Disconnect') : null,
      el('h4', 'Start over'),
      el('button.btn.danger.small', {
        onclick: async () => {
          if (await confirmBox({ title: 'Start over?', text: 'All piles and sorting decisions are forgotten. Your files are not touched.', ok: 'Start over', danger: true })) {
            store.resetAll(); toast('Fresh desk');
          }
        },
      }, 'Reset piles & sorting')),
  });
}


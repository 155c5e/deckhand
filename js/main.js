import { el, $, plural, fmtBytes, debounce } from './util.js';
import * as store from './store.js';
import { state, photos, on } from './store.js';
import { local, pcloud, releaseUrls } from './sources.js';
import { initDesk, renderDesk, splitDialog } from './desk.js';
import { initDeck, openDeck, deckOpen, relayout } from './deck.js';
import { initViewer, openViewer } from './viewer.js';
import { sheet, toast, icon, confirmBox, withBusy } from './dialogs.js';
import { connectPcloud as connectUi, browsePcloud } from './pcloudui.js';
import { plan, run, target, isFiling } from './apply.js';
import { saveProgress, downloadSession, loadSessionFile, offerPcloudSession, savedLabel } from './session.js';
import { loadDbTags, dbWhereText, hasPending, listBackups, restoreBackup, DB_NAME, BACKUP_DIR, SLOTS } from './tagdb.js';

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

async function useLoaded(list, source) {
  releaseUrls();
  const prev = state.source;
  // Device photos are keyed by their path inside the folder, so a *different* folder with the
  // same file names would look already sorted (and get filed without you seeing it). Ask first.
  if (prev && prev.type === 'local' && source.type === 'local' && prev.label !== source.label) {
    const hits = list.filter((p) => (state.assign[p.key] || []).some((id) => id !== store.rootId()) || store.tagsOf(p.key).length).length;
    if (hits) {
      const fresh = await confirmBox({
        title: 'Start fresh for this folder?',
        text: `Your sorting so far was for “${prev.label}”. ${plural(hits, 'photo')} in “${source.label}” ${hits === 1 ? 'has' : 'have'} the same name as one you sorted there, so ${hits === 1 ? 'it' : 'they'} would look already sorted. Start fresh? Your piles and tags list stay; only the decisions are cleared.`,
        ok: 'Start fresh',
      });
      if (fresh) { state.assign = {}; state.photoTags = {}; }
    }
  }
  state.source = source;
  store.setPhotos(list);
  const pend = store.totalPending();
  if (!list.length) { toast('No photos found there', { error: true }); return; }
  const fromDb = await loadDbTags();
  toast(`${plural(list.length, 'photo')} on the desk${pend ? ` · ${pend} to sort` : ''}${fromDb ? ` · tags for ${fromDb} from the tag database` : ''}`);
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

function connectPcloud() { connectUi(() => pickPcloudFolder()); }

async function pickPcloudFolder() {
  const rec = el('input', { type: 'checkbox', checked: state.settings.recursive, onchange: (e) => { state.settings.recursive = e.target.checked; store.save(); } });
  const r = await browsePcloud({
    footer: el('label.check', rec, el('span', el('b', 'Include sub-folders'), el('small', `Skips the “${state.settings.baseFolder || 'Sorted'}” output folder.`))),
  });
  if (!r) return;
  state.source = { type: 'pcloud', folderId: r.id, path: r.path };
  store.save();
  await reloadPcloud();
}

async function reloadPcloud(quiet) {
  const src = state.source;
  if (!pcloud.ok) return connectPcloud();
  try {
    const r = await withBusy('Fetching photo list from pCloud…', () => pcloud.loadPhotos(src.folderId, state.settings.recursive));
    await useLoaded(r.photos, { type: 'pcloud', folderId: src.folderId, path: src.path || r.path });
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
  const dbCb = el('input', { type: 'checkbox', checked: state.settings.dbTags });
  const tagCb = el('input', { type: 'checkbox', checked: state.settings.embedTags });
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
    const saved = dbCb.checked || tagCb.checked;
    if (pl.tagPiled && !saved) warn.push(`🏷 ${plural(pl.tagPiled, 'photo is', 'photos are')} in tag piles. Without “Save tags” that sorting isn’t saved anywhere outside this app.`);
    else if (pl.tagged && !saved) warn.push(`🏷 ${plural(pl.tagged, 'photo has', 'photos have')} tags. Tick “Save tags” to keep them, or they stay only in this app.`);
    if (!moveCb.checked && !saved) warn.push('Pick at least one: move or save tags.');
    if (pl.cloud && moveCb.checked && !pcloud.ok) warn.push(`☁ ${plural(pl.cloud, 'photo goes', 'photos go')} to a pCloud folder. Connect pCloud first (button below).`);
    tagNote.textContent = warn.join(' ');
    tagNote.hidden = !tagNote.textContent;
  };
  drawTagNote();
  const sync = () => {
    drawTagNote();
    state.settings.baseFolder = base.value.trim();
    state.settings.moveFiles = moveCb.checked;
    state.settings.dbTags = dbCb.checked;
    state.settings.embedTags = tagCb.checked;
    state.settings.nested = nestCb.checked;
    state.settings.tagFolders = kwCb.checked;
    kwRow.hidden = !dbCb.checked && !tagCb.checked;
    store.save();
    drawFolders();
    s.setActions(actions());
  };
  [base, moveCb, dbCb, tagCb, nestCb, kwCb].forEach((i) => i.addEventListener('input', sync));
  const kwRow = el('label.check.sub', { hidden: !dbCb.checked && !tagCb.checked }, kwCb, el('span', el('b', 'Also add folder-pile names as tags'), el('small', 'e.g. a photo in Main/Family also gets “Main” and “Family”. Tag piles and your own tags are always saved.')));

  const where = {
    pcloud: `Folders are created in pCloud under ${state.source?.path || '/'}${state.source?.path === '/' ? '' : '/'}…  Files are moved, not copied.`,
    folder: `Files are moved inside “${state.source?.label}”.`,
    zip: 'Your browser can’t change files on this device, so you’ll get a ZIP containing the folders. Unzip it wherever you like.',
  }[tgt];

  const cloudNote = pl.cloud ? el('div',
    el('p.muted', `☁ ${plural(pl.cloud, 'photo is', 'photos are')} in piles set to a pCloud folder. ${{
      folder: 'They’re uploaded to pCloud and then removed from this folder.',
      zip: 'They’re uploaded to pCloud and left out of the ZIP. The photos on this device aren’t touched.',
    }[tgt] || ''}`),
    pcloud.ok ? null : el('button.btn.small', { onclick: () => { s.close(); connectUi(() => openApply()); } }, icon('cloud'), 'Connect pCloud')) : null;
  const zipChoice = tgt === 'zip' && local.canPickDirectory ? el('div',
    el('label.check', el('input', { type: 'radio', name: 'zm', checked: true, onchange: () => { zipMode = 'zip'; } }), el('span', el('b', 'Download a ZIP'))),
    el('label.check', el('input', { type: 'radio', name: 'zm', onchange: () => { zipMode = 'copyto'; } }), el('span', el('b', 'Copy into a folder I choose'), el('small', 'The originals stay where they are.')))) : null;

  const body = el('div',
    el('p.hand', `${plural(pl.items.length, 'photo')} ready to file${pl.untouched - pl.kept ? `. ${plural(pl.untouched - pl.kept, 'photo')} still unsorted at the top stay where they are.` : '.'}`),
    pl.kept ? el('p.muted', `${plural(pl.kept, 'photo is', 'photos are')} in “nothing” piles: left where they are, with no tags.`) : null,
    pl.copies ? el('p.muted', `${plural(pl.copies, 'photo')} ${pl.copies === 1 ? 'is' : 'are'} in more than one pile: moved into the first folder and copied into the others.`) : null,
    tagNote,
    el('h4', 'What to do'),
    el('label.check', moveCb, el('span', el('b', 'Move into folders'), el('small', 'Folder piles go to their folder (set per pile on the desk: ⋯ → Name, folder, tag or nothing).'))),
    el('label.check', dbCb, el('span', el('b', 'Save tags in the tag database'), el('small', `Tag piles, ♥ favourite, NSFW and your tags go into one file, ${DB_NAME}, ${dbWhereText()}. Your photos aren’t changed. The previous version is kept as a backup (the last ${SLOTS}).`))),
    kwRow,
    el('details.adv', tagCb.checked ? { open: true } : {},
      el('summary', 'Advanced'),
      el('label.check', tagCb, el('span', el('b', 'Also write tags into the photo files'), el('small', 'Changes the files themselves: keywords go into EXIF/XMP so Windows Explorer, Lightroom, digiKam… can search them. HEIC, WebP… get a .xmp sidecar. Off unless you need it.')))),
    el('h4', 'Folders'),
    el('label.field', el('span', 'Sub-folder piles go inside'), base),
    el('label.check', nestCb, el('span', el('b', 'Nested folders'), el('small', 'Main/Family instead of just Family. Custom folder paths are used exactly as typed.'))),
    folders, rootNote,
    el('h4', 'Where'),
    el('p.muted', where),
    tgt === 'pcloud' ? null : cloudNote,
    zipChoice);

  const actions = () => [
    { label: 'Cancel' },
    { label: 'File them away', primary: true, icon: 'folder', disabled: !plan({ embed: tagCb.checked, tagFolders: kwCb.checked }).items.length || (!moveCb.checked && !tagCb.checked && !dbCb.checked) || (tgt !== 'pcloud' && pl.cloud > 0 && moveCb.checked && !pcloud.ok), onClick: () => go() },
  ];
  const s = sheet({ title: 'File them away', body, actions: actions() });
  drawFolders();

  let starting = false;
  // Returns false so the sheet stays put (button disabled) until we close it ourselves.
  async function go() {
    if (starting || isFiling()) return false;
    starting = true;
    try { await start(); } finally { starting = false; }
    return false;
  }
  async function start() {
    const opts = { move: moveCb.checked, db: dbCb.checked, embed: tagCb.checked, tagFolders: kwCb.checked, dest: tgt === 'zip' ? zipMode : tgt };
    if (opts.dest === 'copyto') {
      try { opts.destDir = await window.showDirectoryPicker({ id: 'deckhand-out', mode: 'readwrite' }); }
      catch { return; }
    }
    if ((opts.dest === 'folder' || opts.dest === 'pcloud') && opts.embed) {
      const ok = await confirmBox({ title: 'Write tags into the photo files?', text: opts.dest === 'pcloud' ? 'Each tagged photo is re-uploaded with the tags inside (pCloud keeps the previous version). The tag database is enough for Deckhand; this is only for other apps.' : 'The files are changed in place and their “modified” date changes to today (the capture date inside is kept). The tag database is enough for Deckhand; this is only for other apps.', ok: 'Write into files' });
      if (!ok) return;
    }
    s.close();
    progress(opts);
  }
}

async function progress(opts) {
  if (isFiling()) { toast('Already filing, hang on', { error: true }); return; }
  let stop = false;
  const leaving = (e) => { e.preventDefault(); e.returnValue = ''; };
  window.addEventListener('beforeunload', leaving);
  const meter = el('i');
  const line = el('p.muted', 'Starting…');
  const s = sheet({
    title: opts.move || opts.dest === 'copyto' ? 'Filing…' : 'Saving tags…', body: el('div', el('div.meter', meter), line), dismissable: false,
    actions: [{ label: 'Stop', onClick: () => { stop = true; line.textContent = 'Stopping after this file…'; return false; } }],
  });
  let res;
  try {
    res = await run({
      ...opts,
      shouldStop: () => stop,
      onProgress: (i, n, name) => { meter.style.width = (n ? (i / n) * 100 : 100) + '%'; line.textContent = name ? `${i + 1} / ${n} · ${name}` : 'Done'; },
    });
  } catch (e) {
    toast(e.message || String(e), { error: true });
    return;
  } finally {
    window.removeEventListener('beforeunload', leaving);
    s.close();
  }
  if (res.filedKeys.length) store.removePhotos(res.filedKeys);
  done(res);
}

function done(res) {
  const body = el('div',
    el('p.hand', `${plural(res.done, 'photo')} done.${res.uploaded ? ` ${plural(res.uploaded, 'photo')} uploaded to pCloud.` : ''}${res.sidecars ? ` ${plural(res.sidecars, 'sidecar .xmp file')} written for formats that can’t hold tags.` : ''}`));
  if (res.db) {
    body.append(el('p.muted', `🏷 Tag database saved ${dbWhereText(res.db.where)}: ${plural(res.db.files, 'photo')} with tags.${res.db.backedUp ? ' The previous version was kept as a backup.' : ''}`));
    if (res.db.note) body.append(el('p.tag-warn', res.db.note));
  }
  if (res.dbError) {
    body.append(el('p.tag-warn', `🏷 The tag database couldn’t be saved: ${res.dbError}. Your tags are kept in the app and saved next time (or Settings → Tag database → Save tags now).`));
  }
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
  sheet({ title: res.failed.length || res.dbError ? 'Finished, with problems' : 'All filed away', body, actions: acts });
}

// ---------------------------------------------------------------- settings

function closeSheetOf(e) { e.target.closest('.sheet')?.querySelector('button.x')?.click(); }

/** Write the tag database for the photos on the desk without moving anything. */
function saveTagsNow() {
  if (!photos.length && !hasPending()) { toast('No photos on the desk', { error: true }); return; }
  progress({ move: false, db: true, embed: false, tagFolders: state.settings.tagFolders, dest: target() });
}

async function openBackups() {
  let info;
  try { info = await withBusy('Looking for backups…', () => listBackups()); } catch (e) { toast(e.message, { error: true }); return; }
  const when = (ms) => new Date(ms).toLocaleString();
  const rows = info.backups.length ? info.backups.map((b) => el('li',
    el('span', el('b', when(b.modified)), el('small', b.files == null ? ' · can’t be read' : ` · ${plural(b.files, 'photo')}`)),
    b.files == null ? el('span') : el('button.btn.small', { onclick: async () => {
      const ok = await confirmBox({ title: 'Restore this backup?', text: `The tag database goes back to how it was on ${when(b.modified)} (${plural(b.files, 'photo')}). The current one is backed up first, so you can undo this.`, ok: 'Restore' });
      if (!ok) return;
      try {
        await withBusy('Restoring…', () => restoreBackup(b.text));
        const n = await loadDbTags({ quiet: false, replace: true });
        s.close();
        toast(`Backup restored${n ? ` · tags for ${plural(n, 'photo')} on the desk updated` : ''}`);
      } catch (e) { toast(e.message, { error: true }); }
    } }, 'Restore'))) : [el('li.muted', el('span', 'No backups yet. One is made every time the database is saved over.'))];
  const s = sheet({
    title: 'Tag database backups',
    body: el('div',
      el('p.muted', info.current ? `Current database: ${info.current.files == null ? 'can’t be read' : plural(info.current.files, 'photo')}. Backups (newest first, up to ${SLOTS}) are in “${BACKUP_DIR}” ${dbWhereText(info.where)}.` : `No tag database ${dbWhereText(info.where)} yet.`),
      el('ul.folder-list.backups', rows)),
    actions: [{ label: 'Close' }],
  });
}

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
      el('h4', 'Tag database'),
      el('p.muted', `Tags are kept in ${DB_NAME} ${dbWhereText()}, with the last ${SLOTS} versions in “${BACKUP_DIR}”. Your photo files aren’t changed. ${state.dbWrittenAt ? `Last saved ${new Date(state.dbWrittenAt).toLocaleString()}.` : 'Not saved yet.'}`),
      hasPending() ? el('p.tag-warn', `🏷 Some tag changes haven’t reached the database yet (${Object.keys(state.dbPending.set || {}).length + (state.dbPending.remove || []).length}). They’re saved with the next “Save tags now” or File away.`) : null,
      el('div.src-actions',
        el('button.btn.small', { onclick: (e) => { closeSheetOf(e); saveTagsNow(); } }, icon('save'), 'Save tags now'),
        el('button.btn.small', { onclick: async () => {
          try {
            const n = await withBusy('Reading tag database…', () => loadDbTags({ quiet: false }));
            toast(n ? `Tags for ${plural(n, 'photo')} loaded` : 'Nothing new: photos you’ve tagged here keep their tags');
          } catch (e) { toast(e.message, { error: true }); }
        } }, icon('refresh'), 'Load tags from database'),
        el('button.btn.small', { onclick: () => openBackups() }, icon('folder'), 'Backups…')),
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


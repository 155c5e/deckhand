// Saving progress without filing anything: on this device, in pCloud, or as a session file.

import { el, fmtDate } from './util.js';
import { state, saveNow, exportSession, importSession, emit } from './store.js';
import { pcloud } from './sources.js';
import { toast, confirmBox } from './dialogs.js';
import { loadDbTags } from './tagdb.js';

const time = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
export const savedLabel = () => (state.savedAt ? `Saved ${sameDay(state.savedAt) ? time(state.savedAt) : fmtDate(state.savedAt)}` : 'Not saved yet');
const sameDay = (ms) => new Date(ms).toDateString() === new Date().toDateString();

let busy = false;
/** The Save button. Never files or changes any photo. */
export async function saveProgress() {
  if (busy) return;
  busy = true;
  try {
    if (!saveNow()) { toast('Couldn’t save in this browser (storage full or blocked). Use “Download session file” in Settings.', { error: true }); return; }
    let where = 'on this device';
    if (state.source?.type === 'pcloud' && pcloud.ok) {
      try {
        await pcloud.saveSession(state.source.folderId, exportSession());
        where = 'here and in pCloud';
      } catch (e) {
        toast(`Saved on this device, but not to pCloud: ${e.message}`, { error: true });
        emit('saved');
        return;
      }
    }
    toast(`Progress saved ${where}. Nothing filed yet.`, { action: { label: 'Backup file', fn: downloadSession } });
    emit('saved');
  } finally { busy = false; }
}

export function downloadSession() {
  if (!state.savedAt) saveNow();
  const blob = new Blob([JSON.stringify(exportSession(), null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `deckhand-session-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function loadSessionFile() {
  const input = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  input.onchange = async () => {
    const f = input.files[0];
    input.remove();
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      const from = obj?.source?.label || obj?.source?.path || '';
      const here = state.source?.label || state.source?.path || '';
      const other = from && here && from !== here ? ` It was made for “${from}”, but you have “${here}” open: photos with the same names will count as sorted.` : '';
      const ok = await confirmBox({ title: 'Load this session?', text: `Saved ${fmtDate(obj.savedAt)} ${time(obj.savedAt)}. Your current piles and sorting are replaced by it. No files are changed.${other}`, ok: 'Load session' });
      if (!ok) return;
      importSession(obj);
      await loadDbTags();
      toast('Session loaded');
    } catch (e) { toast(e.message || 'Couldn’t read that file', { error: true }); }
  };
  document.body.append(input);
  input.click();
}

/** After loading a pCloud folder: offer a newer session saved there (e.g. from another device). */
export async function offerPcloudSession(sess) {
  if (!sess || sess.modified <= (state.savedAt || 0) + 5000) return;
  try {
    const obj = await pcloud.readSession(sess.fileid);
    if (!obj?.savedAt || obj.savedAt <= (state.savedAt || 0)) return;
    const ok = await confirmBox({
      title: 'Resume saved session?',
      text: `This pCloud folder has a session saved ${fmtDate(obj.savedAt)} at ${time(obj.savedAt)}, newer than the one on this device. Load it?`,
      ok: 'Resume it',
    });
    if (ok) { importSession(obj); await loadDbTags(); toast('Session resumed'); }
  } catch (e) { console.warn('session read failed', e); }
}

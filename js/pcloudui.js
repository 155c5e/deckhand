// pCloud pieces shared by the source picker and the pile editor: connect, and a folder browser.

import { el } from './util.js';
import { state } from './store.js';
import { pcloud } from './sources.js';
import { sheet, toast, icon, ask, withBusy } from './dialogs.js';

/** The connect sheet. after() runs once connected; onCancel() if closed without connecting. */
export function connectPcloud(after, onCancel) {
  let ok = false;
  const tokenIn = el('textarea', { placeholder: 'Paste your pCloud access token here', autocomplete: 'off', spellcheck: false, value: '' });
  const idIn = el('input', { type: 'text', placeholder: 'Client ID', value: state.pcloud.clientId || '' });
  const emailIn = el('input', { type: 'email', placeholder: 'you@example.com', autocomplete: 'username' });
  const passIn = el('input', { type: 'password', autocomplete: 'current-password' });
  const redirect = location.origin + location.pathname;

  const s = sheet({
    title: 'Connect pCloud',
    onClose: () => { if (!ok) onCancel?.(); },
    body: el('div',
      el('p.muted', 'Everything happens between this page and pCloud: your token is kept only in this browser.'),
      el('label.field', el('span', 'Access token (API key)'), tokenIn),
      el('button.btn.primary.wide', {
        onclick: async () => {
          if (!tokenIn.value.trim()) return tokenIn.focus();
          try {
            const u = await withBusy('Checking token…', () => pcloud.connect(tokenIn.value));
            ok = true; s.close(); toast(`Connected${u.email ? ' as ' + u.email : ''}`); after?.();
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
              ok = true; s.close(); toast(`Connected as ${u.email}`); after?.();
            } catch (e) { toast(`pCloud said: ${e.message}`, { error: true }); }
          },
        }, 'Log in'))),
  });
}

/**
 * Browse pCloud folders. Resolves { id, path } for the folder you end up in, or null.
 * opts: { title, ok, footer (extra element), allowCreate }
 */
export function browsePcloud({ title = 'Choose a pCloud folder', ok = 'Use this folder', footer = null, allowCreate = false, start = '/' } = {}) {
  return new Promise((resolve) => {
    let trail = [{ id: 0, name: 'pCloud' }];
    let done = false;
    const list = el('div.menu-list');
    const crumbs = el('div.crumbs');
    const here = el('p.muted.pc-here');
    const mk = allowCreate ? el('button.btn.small', { type: 'button', onclick: () => newFolder() }, icon('folder'), 'New folder here') : null;
    const s = sheet({
      title,
      body: el('div', crumbs, here, list, mk ? el('div', { style: { marginTop: '10px' } }, mk) : null, footer),
      actions: [{ label: 'Cancel' }, { label: ok, primary: true, icon: 'check', onClick: () => { done = true; resolve({ id: cur().id, path: pathNow() }); } }],
      onClose: () => { if (!done) resolve(null); },
    });
    const cur = () => trail[trail.length - 1];
    const pathNow = () => '/' + trail.slice(1).map((t) => t.name).join('/');

    async function go(id, name) {
      list.replaceChildren(el('div.spinner'));
      try {
        const { meta, folders } = await pcloud.subfolders(id);
        const i = trail.findIndex((t) => t.id === id);
        if (i >= 0) trail = trail.slice(0, i + 1); else trail.push({ id, name: meta.name || name });
        crumbs.replaceChildren(...trail.map((t) => el('button', { onclick: () => go(t.id, t.name) }, t.id === 0 ? '/' : t.name)));
        here.textContent = `Here: ${pathNow()}`;
        list.replaceChildren(...(folders.length ? folders.map((f) => el('button.menu-item', { onclick: () => go(f.folderid, f.name) }, icon('folder'), f.name))
          : [el('p.muted', { style: { padding: '8px 10px' } }, 'No sub-folders here.')]));
      } catch (e) {
        list.replaceChildren(el('p.hand', `Couldn’t open that folder: ${e.message}`));
        if (e.code === 1000 || e.code === 2000 || e.code === 2094) {
          pcloud.logout(); s.close();
          connectPcloud(() => browsePcloud({ title, ok, footer, allowCreate }).then(resolve), () => resolve(null));
        }
      }
    }
    async function newFolder() {
      const v = await ask({ title: 'New pCloud folder', intro: `Inside ${pathNow()}`, fields: [{ name: 'name', label: 'Folder name', required: true }], ok: 'Create' });
      if (!v) return;
      try {
        const id = await pcloud.ensureFolder(cur().id, v.name.replace(/[\\/]/g, '-'));
        await go(id, v.name);
      } catch (e) { toast(`pCloud said: ${e.message}`, { error: true }); }
    }
    // open where we were last time, if it's a simple walk from the top
    (async () => {
      await go(0, 'pCloud');
      const segs = String(start || '/').split('/').filter(Boolean);
      for (const seg of segs) {
        if (done) return;
        const btn = [...list.querySelectorAll('.menu-item')].find((b) => b.textContent === seg);
        if (!btn) break;
        btn.click();
        await new Promise((r) => { const t = setInterval(() => { if (!list.querySelector('.spinner')) { clearInterval(t); r(); } }, 50); });
      }
    })();
  });
}

/** Connect if needed, then browse. Resolves { id, path } or null. */
export function choosePcloudFolder(opts) {
  if (pcloud.ok) return browsePcloud(opts);
  return new Promise((resolve) => connectPcloud(() => browsePcloud(opts).then(resolve), () => resolve(null)));
}

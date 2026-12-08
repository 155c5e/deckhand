// Where photos come from: the device (folder / photo picker) or pCloud.

import { IMAGE_EXT, idbGet, idbSet } from './util.js';
import { state, save } from './store.js';

// ======================= pCloud =======================

const HOSTS = ['api.pcloud.com', 'eapi.pcloud.com'];
export const SESSION_FILE = '.deckhand-session.json';

export class PCloudError extends Error {
  constructor(code, msg) { super(msg || `pCloud error ${code}`); this.code = code; }
}

export const pcloud = {
  get ok() { return !!state.pcloud.token; },

  url(method, params = {}, withAuth = true) {
    const host = HOSTS.includes(state.pcloud.host) ? state.pcloud.host : 'api.pcloud.com';
    const u = new URL(`https://${host}/${method}`);
    for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
    if (withAuth) u.searchParams.set(state.pcloud.tokenType, state.pcloud.token);
    return u.toString();
  },

  async call(method, params = {}, init) {
    let res;
    try { res = await fetch(this.url(method, params), init); }
    catch (e) { throw new PCloudError(-1, `Couldn't reach pCloud (${e.message}). Check your connection.`); }
    const j = await res.json().catch(() => ({ result: -2, error: `Bad response (${res.status})` }));
    if (j.result !== 0) throw new PCloudError(j.result, j.error);
    return j;
  },

  /** Figure out which region + token type a pasted token belongs to. */
  async connect(token) {
    token = token.trim();
    let lastErr;
    for (const tokenType of ['access_token', 'auth']) {
      for (const host of HOSTS) {
        try {
          const res = await fetch(`https://${host}/userinfo?${tokenType}=${encodeURIComponent(token)}`);
          const j = await res.json();
          if (j.result === 0) {
            Object.assign(state.pcloud, { token, tokenType, host });
            save();
            return j;
          }
          lastErr = new PCloudError(j.result, j.error);
        } catch (e) { lastErr = e; }
      }
    }
    throw lastErr || new Error('Token not accepted');
  },

  /** Email + password → session auth token. The password is only sent to pCloud, never stored. */
  async login(email, password) {
    let lastErr;
    for (const host of HOSTS) {
      const body = new URLSearchParams({ getauth: '1', logout: '1', username: email, password });
      try {
        const res = await fetch(`https://${host}/userinfo`, { method: 'POST', body });
        const j = await res.json();
        if (j.result === 0 && j.auth) {
          Object.assign(state.pcloud, { token: j.auth, tokenType: 'auth', host });
          save();
          return j;
        }
        lastErr = new PCloudError(j.result, j.result === 2297
          ? 'This account uses two-factor login. Use an access token or "Sign in with pCloud" instead.'
          : j.error);
        if (j.result === 2000) continue; // wrong region also reports a login failure — try the other one
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  },

  /** OAuth implicit grant — needs a Client ID from a pCloud app whose redirect URI is this page. */
  beginOAuth(clientId) {
    state.pcloud.clientId = clientId.trim();
    save();
    const st = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem('deckhand.oauth', st);
    const u = new URL('https://my.pcloud.com/oauth2/authorize');
    u.searchParams.set('client_id', state.pcloud.clientId);
    u.searchParams.set('response_type', 'token');
    u.searchParams.set('redirect_uri', location.origin + location.pathname);
    u.searchParams.set('state', st);
    location.href = u.toString();
  },

  /** Called on startup: pick up #access_token=… after the OAuth redirect. */
  finishOAuth() {
    if (!location.hash.includes('access_token=')) return false;
    const h = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search);
    // Only accept a token we asked for in this tab (a crafted link can't swap in someone else's
    // account), and only ever talk to pCloud's own API hosts.
    const expected = sessionStorage.getItem('deckhand.oauth');
    sessionStorage.removeItem('deckhand.oauth');
    if (!expected || h.get('state') !== expected || !h.get('access_token')) return false;
    const host = h.get('hostname');
    Object.assign(state.pcloud, {
      token: h.get('access_token'), tokenType: 'access_token',
      host: HOSTS.includes(host) ? host : h.get('locationid') === '2' ? 'eapi.pcloud.com' : 'api.pcloud.com',
    });
    save();
    return true;
  },

  logout() { Object.assign(state.pcloud, { token: '', tokenType: 'access_token' }); save(); },

  async listFolder(folderId, recursive = false) {
    const j = await this.call('listfolder', { folderid: folderId, recursive: recursive ? 1 : 0 });
    return j.metadata;
  },

  async subfolders(folderId) {
    const meta = await this.call('listfolder', { folderid: folderId, nofiles: 1 });
    return { meta: meta.metadata, folders: (meta.metadata.contents || []).filter((c) => c.isfolder) };
  },

  async loadPhotos(folderId, recursive) {
    const meta = await this.listFolder(folderId, recursive);
    const out = [];
    const sess = (meta.contents || []).find((c) => !c.isfolder && c.name === SESSION_FILE);
    const skip = state.settings.baseFolder.trim().toLowerCase();
    (function walk(folder, rel, top) {
      for (const c of folder.contents || []) {
        if (c.isfolder) {
          if (recursive && !(top && c.name.toLowerCase() === skip)) walk(c, rel + c.name + '/', false);
          continue;
        }
        if (c.name === SESSION_FILE) continue;
        const isImg = c.category === 1 || /^image\//.test(c.contenttype || '') || IMAGE_EXT.test(c.name);
        if (!isImg) continue;
        out.push({
          key: 'p:' + c.fileid, origin: 'pcloud', name: c.name, relPath: rel + c.name,
          size: c.size, mtime: Date.parse(c.modified) || 0, type: c.contenttype,
          fileid: c.fileid, folderid: c.parentfolderid,
          w: c.width, h: c.height,
        });
      }
    })(meta, '', true);
    return {
      photos: out, path: meta.path || '/' + (meta.name || ''),
      session: sess ? { fileid: sess.fileid, modified: Date.parse(sess.modified) || 0 } : null,
    };
  },

  async saveSession(folderId, obj) {
    const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
    return this.upload(folderId, SESSION_FILE, blob);
  },

  async readSession(fileid) {
    const buf = await this.download(fileid);
    return JSON.parse(new TextDecoder().decode(buf));
  },

  thumb(fileid, w, h) { return this.url('getthumb', { fileid, size: `${w}x${h}`, crop: 0 }); },

  async ensureFolder(parentId, name) {
    const j = await this.call('createfolderifnotexists', { folderid: parentId, name });
    return j.metadata.folderid;
  },

  async fileNames(folderId) {
    const meta = (await this.call('listfolder', { folderid: folderId })).metadata;
    return new Set((meta.contents || []).filter((c) => !c.isfolder).map((c) => c.name.toLowerCase()));
  },

  async moveFile(fileid, toFolderId, toName) {
    return this.call('renamefile', { fileid, tofolderid: toFolderId, toname: toName });
  },

  async copyFile(fileid, toFolderId, toName) {
    return this.call('copyfile', { fileid, tofolderid: toFolderId, toname: toName, noover: 1 });
  },

  async download(fileid) {
    const j = await this.call('getfilelink', { fileid });
    const res = await fetch(`https://${j.hosts[0]}${j.path}`);
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    return res.arrayBuffer();
  },

  async upload(folderId, name, blob, mtimeMs) {
    const fd = new FormData();
    fd.append('file', blob, name);
    const params = { folderid: folderId, nopartial: 1 };
    if (mtimeMs) params.mtime = Math.floor(mtimeMs / 1000);
    return this.call('uploadfile', params, { method: 'POST', body: fd });
  },
};

// ======================= Device =======================

export const local = {
  dirHandle: null,
  canPickDirectory: typeof window.showDirectoryPicker === 'function',

  async pickDirectory() {
    const h = await window.showDirectoryPicker({ id: 'deckhand-src', mode: 'readwrite', startIn: 'pictures' });
    this.dirHandle = h;
    await idbSet('srcDir', h);
    return this.walk(h);
  },

  async savedDirectory() { return idbGet('srcDir'); },

  async reopen() {
    const h = await idbGet('srcDir');
    if (!h) return null;
    let perm = await h.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await h.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') throw new Error('Permission to the folder was not granted.');
    this.dirHandle = h;
    return this.walk(h);
  },

  async walk(root) {
    const out = [];
    const skip = state.settings.baseFolder.trim().toLowerCase();
    const recursive = state.settings.recursive;
    async function rec(dir, rel, top) {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === 'directory') {
          if (recursive && !name.startsWith('.') && !(top && name.toLowerCase() === skip)) await rec(h, rel + name + '/', false);
          continue;
        }
        if (!IMAGE_EXT.test(name)) continue;
        const f = await h.getFile();
        out.push({
          key: 'l:' + rel + name, origin: 'local', name, relPath: rel + name, size: f.size,
          mtime: f.lastModified, type: f.type, file: f, handle: h, dir,
        });
      }
    }
    await rec(root, '', true);
    return { photos: out, label: root.name };
  },

  fromFileList(fileList) {
    const out = [];
    let label = 'Picked photos';
    for (const f of fileList) {
      if (!(f.type.startsWith('image/') || IMAGE_EXT.test(f.name))) continue;
      let rel = f.webkitRelativePath || f.name;
      if (f.webkitRelativePath) {
        const parts = rel.split('/');
        label = parts[0];
        if (!state.settings.recursive && parts.length > 2) continue;
        const sub = parts.slice(1, -1)[0];
        if (sub && sub.toLowerCase() === state.settings.baseFolder.trim().toLowerCase()) continue;
        rel = parts.slice(1).join('/');
      }
      out.push({ key: 'l:' + rel, origin: 'local', name: f.name, relPath: rel, size: f.size, mtime: f.lastModified, type: f.type, file: f });
    }
    this.dirHandle = null;
    return { photos: out, label };
  },
};

// ======================= Images for display =======================

const fullUrls = new Map();
const thumbUrls = new Map();
const thumbWaiters = new Map();
let thumbQueue = [];
let thumbActive = 0;

// pCloud images: fetched and shown from blob: URLs, so the access token never sits in an <img>
// address (long-press → copy / share image would hand it out). Falls back to the plain URL if the
// fetch is refused, so pictures still show.
const pcFull = new Map();            // key -> blob URL, most recent last (small LRU)
const pcFullWaiters = new Map();
async function pcloudImage(url) {
  try {
    const r = await fetch(url);
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !type.startsWith('image/')) return url;
    return URL.createObjectURL(await r.blob());
  } catch { return url; }
}
function pcloudFull(p) {
  if (pcFull.has(p.key)) { const u = pcFull.get(p.key); pcFull.delete(p.key); pcFull.set(p.key, u); return Promise.resolve(u); }
  if (pcFullWaiters.has(p.key)) return pcFullWaiters.get(p.key);
  const pr = pcloudImage(pcloud.thumb(p.fileid, 1020, 1020)).then((u) => {
    pcFullWaiters.delete(p.key);
    pcFull.set(p.key, u);
    while (pcFull.size > 40) { const [k, old] = pcFull.entries().next().value; pcFull.delete(k); if (old.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(old), 60000); }
    return u;
  });
  pcFullWaiters.set(p.key, pr);
  return pr;
}

export function releaseUrls() {
  for (const u of pcFull.values()) if (u.startsWith('blob:')) URL.revokeObjectURL(u);
  pcFull.clear(); pcFullWaiters.clear();
  for (const u of fullUrls.values()) URL.revokeObjectURL(u);
  for (const u of thumbUrls.values()) if (u && u.startsWith('blob:')) URL.revokeObjectURL(u);
  fullUrls.clear(); thumbUrls.clear(); thumbWaiters.clear(); thumbQueue = [];
}

export async function fileOf(p) {
  if (p.file) return p.file;
  if (p.handle) return (p.file = await p.handle.getFile());
  throw new Error('File is no longer available');
}

/** URL good for showing the photo big on a card ('' for pCloud until fetched: use displayUrlAsync). */
export function displayUrl(p) {
  if (p.origin === 'pcloud') return pcFull.get(p.key) || '';
  let u = fullUrls.get(p.key);
  if (!u && p.file) { u = URL.createObjectURL(p.file); fullUrls.set(p.key, u); }
  return u || '';
}

export async function displayUrlAsync(p) {
  if (p.origin === 'pcloud') return pcloudFull(p);
  if (p.origin === 'local' && !p.file) await fileOf(p);
  return displayUrl(p);
}

/** Small thumbnail URL (for piles and grids). Resolves null if the browser can't decode it. */
export function thumbUrl(p) {
  if (thumbUrls.has(p.key)) return Promise.resolve(thumbUrls.get(p.key));
  if (p.origin === 'pcloud') {
    if (thumbWaiters.has(p.key)) return thumbWaiters.get(p.key);
    const pr = pcloudImage(pcloud.thumb(p.fileid, 240, 240)).then((u) => { thumbWaiters.delete(p.key); thumbUrls.set(p.key, u); return u; });
    thumbWaiters.set(p.key, pr);
    return pr;
  }
  if (thumbWaiters.has(p.key)) return thumbWaiters.get(p.key);
  const pr = new Promise((resolve) => { thumbQueue.push({ p, resolve }); });
  thumbWaiters.set(p.key, pr);
  pumpThumbs();
  return pr;
}

export function thumbUrlSync(p) {
  return thumbUrls.get(p.key);
}

function pumpThumbs() {
  while (thumbActive < 3 && thumbQueue.length) {
    const { p, resolve } = thumbQueue.pop(); // newest requests first: what's on screen now
    thumbActive++;
    makeThumb(p).then((u) => {
      thumbUrls.set(p.key, u);
      resolve(u);
    }).finally(() => { thumbActive--; pumpThumbs(); });
  }
}

async function makeThumb(p) {
  try {
    const f = await fileOf(p);
    const bmp = await createImageBitmap(f, { resizeWidth: 320, resizeQuality: 'medium' });
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  }
}

export async function readBytes(p) {
  if (p.origin === 'pcloud') return pcloud.download(p.fileid);
  return (await fileOf(p)).arrayBuffer();
}

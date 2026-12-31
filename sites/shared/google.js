/* Google Drive and Google Photos for the ailona.io apps. No secrets here: both values below are public by design
   and only work on the web addresses allowed in Google Cloud (see README, "Google Drive and Google Photos").
   Sign-in tokens stay in this page's memory and are never stored. */
window.AilonaGoogle = (() => {
  const cfg = Object.assign({ clientId: '832704889089-du17qhqpmuse091v0b386rg0v9acb734.apps.googleusercontent.com', apiKey: 'AIzaSyBTuiF8iY9DKzNust0zynjtQCUxTU709i0' }, window.AILONA_GOOGLE), A = 'https://www.googleapis.com/auth/';
  const SC = { drive: A + 'drive.file', pick: A + 'photospicker.mediaitems.readonly', photos: A + 'photoslibrary.appendonly ' + A + 'photoslibrary.readonly.appcreateddata' };
  const tok = {}; let gis, pick;
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('Google could not be reached. Check your connection or ad blocker.')); }; document.head.append(s); });
  const keep = (get, f) => { const p = f(); p.catch(() => get(null)); return p; };
  const loadGis = () => gis ||= keep(v => { gis = v; }, () => window.google?.accounts?.oauth2 ? Promise.resolve() : script('https://accounts.google.com/gsi/client'));
  const loadPicker = () => pick ||= keep(v => { pick = v; }, async () => { if (window.google?.picker) return; await script('https://apis.google.com/js/api.js'); await new Promise((ok, no) => gapi.load('picker', { callback: ok, onerror: () => no(new Error('The Google Drive window could not load.')) })); });
  const err = (m, code) => Object.assign(new Error(m), { code });
  const has = k => !!tok[k] && tok[k].until > Date.now() + 60000;
  /* call from a click: Google opens its own window */
  async function token(k) {
    if (has(k)) return tok[k].v; await loadGis();
    return new Promise((ok, no) => google.accounts.oauth2.initTokenClient({ client_id: cfg.clientId, scope: SC[k],
      callback: r => { if (r.error) return no(err(r.error === 'access_denied' ? 'Google access was not allowed.' : 'Google said: ' + (r.error_description || r.error), 'cancel')); if (!google.accounts.oauth2.hasGrantedAllScopes(r, ...SC[k].split(' '))) return no(err('Tick every box in the Google window so this can work.')); tok[k] = { v: r.access_token, until: Date.now() + (+r.expires_in || 3600) * 1000 }; ok(r.access_token); },
      error_callback: e => no(e.type === 'popup_failed_to_open' ? err('Your browser blocked the Google window. Allow pop-ups for this site and try again.') : err('Google sign-in was closed.', 'cancel')) }).requestAccessToken({ prompt: '' }));
  }
  async function call(k, url, o = {}) {
    const r = await fetch(url, { ...o, headers: { ...(o.json !== undefined && { 'Content-Type': 'application/json' }), ...o.headers, Authorization: 'Bearer ' + await token(k) }, body: o.json !== undefined ? JSON.stringify(o.json) : o.body });
    if (!r.ok) { if (r.status === 401) delete tok[k]; const j = await r.json().catch(() => ({})), m = j.error?.message || ''; throw err(r.status === 401 ? 'Google sign-in ran out. Try again.' : /storage ?quota/i.test(m + JSON.stringify(j.error?.errors || '')) ? 'Your Google storage is full.' : `Google refused this (${r.status})${m ? ': ' + m : ''}`, r.status); } return r;
  }
  /* send bytes with progress */
  const send = (method, url, body, headers, on, signal) => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open(method, url); for (const h in headers) x.setRequestHeader(h, headers[h]); x.upload.onprogress = e => e.lengthComputable && on?.(e.loaded / e.total); x.onload = () => x.status < 300 ? ok(x.responseText) : no(err(`The upload was refused (${x.status}).`, x.status)); x.onerror = () => no(err('The connection dropped during the upload.')); x.onabort = () => no(err('Stopped', 'cancel')); signal?.addEventListener('abort', () => x.abort()); if (signal?.aborted) return no(err('Stopped', 'cancel')); x.send(body); });
  async function grab(r, on, total) { total ||= +r.headers.get('Content-Length'); if (!r.body || !on) return r.blob(); const rd = r.body.getReader(), p = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; p.push(value); n += value.length; if (total) on(Math.min(1, n / total)); } return new Blob(p); }

  /* ---- Drive ---- */
  const D = 'https://www.googleapis.com/drive/v3/files', FOLDER = 'application/vnd.google-apps.folder';
  async function picker(build) {
    const t = await token('drive'); await loadPicker();
    return new Promise(ok => { const P = google.picker, b = new P.PickerBuilder().setOAuthToken(t).setDeveloperKey(cfg.apiKey).setAppId(cfg.clientId.split('-')[0]).setOrigin(location.origin).enableFeature(P.Feature.SUPPORT_DRIVES); build(b, P); const w = b.setCallback(d => { if (d.action === P.Action.PICKED) ok(d.docs); else if (d.action === P.Action.CANCEL) ok(null); else return; setTimeout(() => w.dispose?.(), 0); }).build(); w.setVisible(true); });
  }
  const pickFolder = () => picker((b, P) => { const v = s => new P.DocsView(P.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(FOLDER).setMode(P.DocsViewMode.LIST), a = v().setParent('root').setLabel?.('My Drive') || v().setParent('root'), c = v().setEnableDrives(true); b.setTitle('Choose a folder').addView(a).addView(v()).addView(c); }).then(d => d && { id: d[0].id, name: d[0].name });
  const pickFiles = multi => picker((b, P) => { b.setTitle(multi ? 'Choose photos' : 'Choose a photo').addView(new P.DocsView(P.ViewId.DOCS_IMAGES).setMode(P.DocsViewMode.GRID)).addView(new P.DocsView(P.ViewId.DOCS).setIncludeFolders(true).setParent('root').setMode(P.DocsViewMode.LIST)); if (multi) b.enableFeature(P.Feature.MULTISELECT_ENABLED); }).then(d => d && d.filter(x => !x.mimeType.startsWith('application/vnd.google-apps')).map(x => ({ id: x.id, name: x.name, type: x.mimeType, size: +x.sizeBytes || 0, time: +x.lastEditedUtc || 0 })));
  const newFolder = (name, parent) => call('drive', D + '?supportsAllDrives=true&fields=id,name', { method: 'POST', json: { name, mimeType: FOLDER, ...(parent && { parents: [parent] }) } }).then(r => r.json());
  const driveGet = async (f, on, signal) => new File([await grab(await call('drive', `${D}/${encodeURIComponent(f.id)}?alt=media&supportsAllDrives=true`, { signal }), on, f.size)], f.name, { type: f.type, ...(f.time && { lastModified: f.time }) });
  /* o.id replaces that file's content; otherwise a new file goes into o.folder (or the top of My Drive) */
  async function drivePut(blob, name, o = {}, on, signal) {
    const type = blob.type || 'application/octet-stream', r = await call('drive', `https://www.googleapis.com/upload/drive/v3/files${o.id ? '/' + encodeURIComponent(o.id) : ''}?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink`, { method: o.id ? 'PATCH' : 'POST', headers: { 'X-Upload-Content-Type': type }, json: o.id ? { name } : { name, mimeType: type, ...(o.folder && { parents: [o.folder] }) }, signal });
    return JSON.parse(await send('PUT', r.headers.get('Location'), blob, { 'Content-Type': type }, on, signal));
  }

  /* ---- Photos: saving. Google only lets an app see and fill the albums it made itself ---- */
  const L = 'https://photoslibrary.googleapis.com/v1/';
  async function albums() { let l = [], t = ''; do { const j = await (await call('photos', `${L}albums?pageSize=50${t ? '&pageToken=' + encodeURIComponent(t) : ''}`)).json(); l = l.concat(j.albums || []); t = j.nextPageToken; } while (t && l.length < 500); return l.map(a => ({ id: a.id, name: a.title || 'Untitled album' })); }
  const newAlbum = async title => { const a = await (await call('photos', L + 'albums', { method: 'POST', json: { album: { title } } })).json(); return { id: a.id, name: a.title || title }; };
  async function photosPut(blob, name, album, on, signal) {
    const up = await send('POST', L + 'uploads', blob, { Authorization: 'Bearer ' + await token('photos'), 'Content-Type': 'application/octet-stream', 'X-Goog-Upload-Content-Type': blob.type, 'X-Goog-Upload-Protocol': 'raw' }, on, signal);
    const j = await (await call('photos', L + 'mediaItems:batchCreate', { method: 'POST', json: { ...(album && { albumId: album }), newMediaItems: [{ simpleMediaItem: { fileName: name, uploadToken: up } }] }, signal })).json(), x = j.newMediaItemResults?.[0]; if (!x?.mediaItem) throw err('Google Photos did not accept it' + (x?.status?.message ? ': ' + x.status.message : '.')); return { webViewLink: x.mediaItem.productUrl };
  }
  /* ---- Photos: choosing. Google's own page does the picking; we wait until it says it is finished ---- */
  const S = 'https://photospicker.googleapis.com/v1/', secs = (s, d) => (parseFloat(s) || d) * 1000;
  async function photosPick(max) {
    const s = await (await call('pick', S + 'sessions', { method: 'POST', json: max ? { pickingConfig: { maxItemCount: String(max) } } : {} })).json(), end = () => call('pick', S + 'sessions/' + encodeURIComponent(s.id), { method: 'DELETE' }).catch(() => {});
    return { uri: s.pickerUri.replace(/\/$/, '') + '/autoclose', end,
      async wait(signal) { let c = s.pollingConfig || {}; const until = Date.now() + secs(c.timeoutIn, 1800); for (;;) { await new Promise(r => setTimeout(r, Math.max(1000, secs(c.pollInterval, 4)))); if (signal?.aborted) throw err('Stopped', 'cancel'); if (Date.now() > until) throw err('Google Photos took too long. Try again.'); const j = await (await call('pick', S + 'sessions/' + encodeURIComponent(s.id))).json(); if (j.mediaItemsSet) break; c = j.pollingConfig || c; }
        let l = [], t = ''; do { const j = await (await call('pick', `${S}mediaItems?sessionId=${encodeURIComponent(s.id)}&pageSize=100${t ? '&pageToken=' + encodeURIComponent(t) : ''}`)).json(); l = l.concat(j.mediaItems || []); t = j.nextPageToken; } while (t); return l.filter(m => m.type !== 'VIDEO' && m.mediaFile).map(m => ({ ...m.mediaFile, time: Date.parse(m.createTime) || 0 })); } };
  }
  /* Google's picture host refuses sign-in headers from web pages, so the bytes pass through our own server (deploy/nginx.conf). HEIC comes back as JPEG. */
  async function photosGet(m, on, signal) {
    const u = new URL(m.baseUrl); if (u.hostname !== 'lh3.googleusercontent.com') throw err('Google sent an address this app does not know.'); const plain = /jpe?g|png|webp|gif|avif|bmp|dng|raw|x-/i.test(m.mimeType) && !/hei[cf]/i.test(m.mimeType); const b = await grab(await call('pick', '/api/gphotos' + u.pathname + (plain ? '=d' : '=w16000-h16000'), { signal }), on), type = b.type || (plain ? m.mimeType : 'image/jpeg');
    return new File([b], plain ? m.filename : m.filename.replace(/\.[^.]+$/, '') + '.jpg', { type, ...(m.time && { lastModified: m.time }) });
  }
  return { get ready() { return !!(cfg.clientId && cfg.apiKey); }, warm: () => { if (cfg.clientId && cfg.apiKey) { loadGis().catch(() => {}); loadPicker().catch(() => {}); } }, has, token, pickFolder, pickFiles, newFolder, driveGet, drivePut, albums, newAlbum, photosPut, photosPick, photosGet };
})();

/* Google Drive, Google Photos and sharing for LumaRoom. shared/google.js does the talking to Google. */
const G = () => window.AilonaGoogle, SOCIAL = [['WhatsApp', 'https://web.whatsapp.com/'], ['Instagram', 'https://www.instagram.com/'], ['Facebook', 'https://www.facebook.com/'], ['LinkedIn', 'https://www.linkedin.com/feed/?shareActive=true'], ['X', 'https://x.com/compose/post'], ['Pinterest', 'https://www.pinterest.com/pin-creation-tool/']];
export function cloud(X) {
  const { $, esc, dialog, toast, saveK } = X, ui = () => X.K().ui; let albums = null;
  const setup = () => { if (G()?.ready) return true; dialog('<h2>Google is not connected yet</h2><p>Google Drive and Google Photos need to be set up once for ailona.io before they work here. Until then, choose another place to save.</p><div class="dlgb"><button class="primary" data-x>Close</button></div>'); return false; };
  const where = to => to === 'gdrive' ? { name: ui().gf?.name || 'My Drive' } : { name: ui().ga ? `the album ${ui().ga.name}` : 'Google Photos' };
  /* the rows under "Save to" in the export window */
  function rows(to) {
    if (!G()?.ready) return '<p class="muted full">Google still needs its one-time setup for ailona.io.</p>'; const b = (id, t) => `<button type="button" class="ghost sm" data-g="${id}">${t}</button>`, mk = (id, ph) => `<div class="xr full" id="gmk" hidden><input type="text" id="gnm" maxlength="100" placeholder="${ph}" aria-label="${ph}" data-g="${id}"><button type="button" class="primary sm" data-g="${id}">Create</button></div>`;
    if (to === 'gdrive') return `<label>Folder</label><div class="xr" style="flex-wrap:wrap"><b id="gfn" style="flex:1 0 100%">${esc(where(to).name)}</b>${b('folder', 'Choose folder…')}${b('mk', 'New folder…')}${ui().gf ? b('root', 'Use My Drive') : ''}</div>` + mk('mkfolder', ui().gf ? `New folder inside ${esc(ui().gf.name)}` : 'New folder in My Drive');
    const l = [...(albums || [])], a = ui().ga; if (a && !l.some(x => x.id === a.id)) l.unshift(a); return `<label for="galb">Album</label><select id="galb"><option value="">No album, just my library</option>${l.map(x => `<option value="${esc(x.id)}" ${a?.id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select><span></span><div class="xr">${albums ? '' : b('albums', 'Show my albums')}${b('mk', 'New album…')}</div>` + mk('mkalbum', 'New album name') + '<p class="muted full">Google only lets LumaRoom add to albums made by ailona apps, not to your older ones.</p>';
  }
  const change = t => { if (t.id !== 'galb') return false; ui().ga = [...(albums || []), ui().ga].find(x => x && x.id === t.value) || null; saveK(); return true; };
  /* true when the click was one of ours. redraw() rebuilds the window */
  function click(b, D, redraw) {
    const a = b.dataset.g; if (!a) return false; const go = async f => { b.disabled = true; try { await f(); } catch (e) { toast(e.message || 'Google did not answer', 5000); } b.disabled = false; redraw(); };
    if (a === 'mk') { const m = $('#gmk', D); m.hidden = false; $('#gnm', D).focus(); G().token(ui().xto === 'gdrive' ? 'drive' : 'photos').catch(e => toast(e.message, 5000)); $('#gnm', D).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('button', m).click(); } }; }
    else if (a === 'root') { ui().gf = null; saveK(); redraw(); } else if (a === 'albums') go(async () => { albums = await G().albums(); if (!albums.length) toast('No albums from ailona apps yet. Make a new one.'); });
    /* Google's window cannot show above an open dialog, so step aside while it is up */
    else if (a === 'folder') go(async () => { await G().token('drive'); D.close(); try { const f = await G().pickFolder(); if (f) { ui().gf = f; saveK(); } } finally { D.showModal(); } });
    else { const n = $('#gnm', D).value.trim(); if (!n) { $('#gnm', D).focus(); return true; } go(async () => { if (a === 'mkfolder') { const f = await G().newFolder(n, ui().gf?.id); ui().gf = { id: f.id, name: f.name }; toast('Folder created'); } else { const x = await G().newAlbum(n); (albums ||= []).unshift(x); ui().ga = x; toast('Album created'); } saveK(); }); } return true;
  }
  /* where the exporter hands over each finished file */
  function target(to, signal) {
    const sub = new Map(), top = ui().gf?.id, alb = ui().ga?.id; return async (folder, name, blob, on) => {
      if (to === 'gphotos') { if (/\.(xmp|psd)$/i.test(name)) { if (/psd$/i.test(name)) throw new Error('Google Photos does not take PSD files'); return false; } if (blob.size > 200e6 && !/^video/.test(blob.type)) throw new Error('over Google Photos’ 200 MB limit'); await G().photosPut(blob, name, alb, on, signal); return true; }
      if (folder && !sub.has(folder)) sub.set(folder, G().newFolder(folder, top).then(f => f.id)); let id; try { id = folder ? await sub.get(folder) : top; } catch (e) { sub.delete(folder); throw e; } await G().drivePut(blob, name, { folder: id }, on, signal); return true; };
  }
  /* import: the chosen files go through the same "Add photos" window as files from this computer */
  async function get(from) {
    if (!setup()) return; const ab = new AbortController(), job = t => { const D = dialog(`<h2>${t}</h2><p id="gst">Connecting to Google…</p><progress></progress><div id="gact"></div><div class="dlgb"><button class="ghost" data-x>Stop</button></div>`, () => ab.abort()); D.classList.add('gjob'); }, say = (t, p) => { const n = $('#gst'); if (!n) return; n.textContent = t; const P = $('.gjob progress'); if (P) p == null ? P.removeAttribute('value') : P.value = p; }; let list, one, s;
    try {
      if (from === 'drive') { list = await G().pickFiles(true); if (!list?.length) return; job('Google Drive'); one = G().driveGet; }
      else { job('Google Photos'); await G().token('pick'); s = await G().photosPick(); if (ab.signal.aborted) return s.end(); say('Choose photos in Google Photos, then press Done there.'); $('#gact').innerHTML = '<button type="button" class="primary" id="gopen">Open Google Photos</button>'; $('#gopen').onclick = e => { window.open(s.uri, 'gphotos', 'width=1000,height=760') || toast('Allow pop-ups for this site, then try again.', 5000); e.target.textContent = 'Open it again'; }; $('#gopen').focus(); list = (await s.wait(ab.signal)).map(m => ({ ...m, name: m.filename })); $('#gact').innerHTML = ''; if (!list.length) throw new Error('No photos were chosen. Videos can’t come from Google Photos.'); one = G().photosGet; }
      const files = [], bad = []; for (const [i, f] of list.entries()) { const t = list.length > 1 ? `${i + 1} of ${list.length}: ${f.name}` : 'Downloading ' + f.name; say(t, i / list.length); try { files.push(await one(f, p => say(t, (i + p) / list.length), ab.signal)); } catch (e) { if (ab.signal.aborted || e.code === 'cancel' || e.code === 401) throw e; console.warn(e); bad.push(f.name); } }
      s?.end(); X.done(); X.dlg.close(); if (files.length) X.review(files); if (bad.length || !files.length) toast(`Could not download ${bad.length} file${bad.length === 1 ? '' : 's'}: ${bad.slice(0, 3).join(', ')}`, 6000);
    } catch (e) { s?.end(); if (ab.signal.aborted) return; X.done(); if (X.dlg.open) X.dlg.close(); toast(e.message || 'Google did not answer', 6000); }
  }
  /* files are finished pictures; png() makes a copy of the first for the clipboard */
  function share(files, png) {
    const can = !!navigator.canShare?.({ files }), url = URL.createObjectURL(files[0]), D = dialog(`<h2>Share</h2><img class="shp" src="${url}" alt="Picture to share"><p>${files.length > 1 ? files.length + ' pictures' : esc(files[0].name)}, ${(files.reduce((n, f) => n + f.size, 0) / 1e6).toFixed(1)} MB</p>${can ? '<button class="primary shb" id="shgo">Share to an app…</button>' : ''}<p class="muted">${can ? 'Or copy' : 'Copy'} ${files.length > 1 ? 'the first picture' : 'the picture'} and open a site, then paste it into your post.</p><div class="shn">${SOCIAL.map(([n], i) => `<button class="ghost" data-s="${i}">${n}</button>`).join('')}</div><div class="dlgb"><button class="ghost" data-x>Close</button></div>`, () => URL.revokeObjectURL(url));
    if (can) $('#shgo').onclick = () => navigator.share({ files }).then(() => toast('Shared'), e => { if (e.name !== 'AbortError') toast('This device could not share it. Use a button below.'); }); const copy = png();
    D.onclick = async e => { const b = e.target.closest('[data-s]'); if (!b) return; const [n, u] = SOCIAL[b.dataset.s]; let ok = false; try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': copy })]); ok = true; } catch (x) { console.warn(x); } if (!ok) { const a = document.createElement('a'); a.href = url; a.download = files[0].name; a.click(); } const w = window.open(u, '_blank'); if (w) w.opener = null; toast(ok ? `Copied. Paste it into ${n}` : `Saved to your device. Add it to your ${n} post`, 5000); };
  }
  return { setup, rows, change, click, target, where, get, share, token: to => G().token(to === 'gdrive' ? 'drive' : 'photos'), warm: () => G()?.warm(), get ready() { return !!G()?.ready; } };
}

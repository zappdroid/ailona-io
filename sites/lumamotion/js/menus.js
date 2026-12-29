// The menu bar: opens on click, follows the pointer or arrow keys, and becomes a folding list on phones.
// defs(): [[title, [[label, shortcut, run, {on, off}] | null (a line)]]]; on = ticked, off = greyed out.
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`), mac = /Mac|iPhone|iPad/.test(navigator.platform);
const keyName = k => mac ? k.replace(/Ctrl\+/g, '⌘').replace(/Shift\+/g, '⇧').replace('Del', '⌫') : k;
export function initMenus(bar, sheet, defs, shown = k => k, info = null) {
  let open = -1, items = []; const pop = document.createElement('div'); pop.className = 'menu mpop'; pop.setAttribute('role', 'menu'); pop.hidden = true; document.body.append(pop);
  const names = defs().map(d => d[0]); bar.setAttribute('role', 'menubar');
  bar.innerHTML = names.map((n, i) => `<button role="menuitem" aria-haspopup="true" aria-expanded="false" tabindex="${i ? -1 : 0}" data-i="${i}">${n}</button>`).join('');
  const heads = [...bar.children], row = (x, i) => x ? `<button role="${x[3]?.on != null ? 'menuitemcheckbox' : 'menuitem'}" ${x[3]?.on != null ? `aria-checked="${!!x[3].on}"` : ''} tabindex="-1" data-i="${i}" ${x[3]?.off ? 'disabled' : ''}><span class="tick">${x[3]?.on ? '✓' : ''}</span><span>${esc(x[0])}</span><kbd>${esc(keyName(shown(x[1] || '')))}</kbd></button>` : '<hr>';
  function show(i, focus) { open = i; items = defs()[i][1]; heads.forEach((h, j) => { h.classList.toggle('on', i === j); h.setAttribute('aria-expanded', i === j); h.tabIndex = i === j ? 0 : -1; }); pop.innerHTML = items.map(row).join(''); pop.hidden = false; const b = heads[i].getBoundingClientRect(); pop.style.left = Math.max(4, Math.min(b.left, innerWidth - pop.offsetWidth - 6)) + 'px'; pop.style.top = b.bottom + 'px'; pop.style.maxHeight = innerHeight - b.bottom - 8 + 'px'; pop.scrollTop = 0; if (focus) step(0, 1); }
  function close(back) { if (open < 0) return; const i = open; open = -1; pop.hidden = true; heads.forEach(h => { h.classList.remove('on'); h.setAttribute('aria-expanded', false); }); if (back) heads[i].focus(); }
  const live = () => [...pop.querySelectorAll('button:not(:disabled)')];
  function step(from, d) { const L = live(); if (L.length) L[(from + L.length) % L.length].focus(); }
  function run(x) { close(); x[2](); }
  bar.addEventListener('pointerdown', e => { const b = e.target.closest('[data-i]'); if (!b) return; e.preventDefault(); const i = +b.dataset.i; open === i ? close() : show(i); });
  bar.addEventListener('pointerover', e => { const b = e.target.closest('[data-i]'); if (b && open >= 0 && +b.dataset.i !== open) show(+b.dataset.i); });
  pop.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) run(items[b.dataset.i]); });
  pop.addEventListener('contextmenu', e => { const b = e.target.closest('[data-i]'); if (b && !b.disabled) { e.preventDefault(); e.stopPropagation(); const x = items[b.dataset.i]; info?.(b, x[0], x[1]); } });
  pop.addEventListener('pointerover', e => { const b = e.target.closest('button:not(:disabled)'); if (b) b.focus({ preventScroll: true }); });
  document.addEventListener('pointerdown', e => { if (open >= 0 && !pop.contains(e.target) && !bar.contains(e.target)) close(); }, true); addEventListener('blur', () => close()); addEventListener('resize', () => close());
  const keys = e => {
    const n = names.length, inPop = pop.contains(document.activeElement), at = open >= 0 ? open : heads.indexOf(document.activeElement), k = e.key; if (at < 0) return; let used = true;
    if (k === 'ArrowRight' || k === 'ArrowLeft') { const j = (at + (k === 'ArrowRight' ? 1 : n - 1)) % n; open >= 0 ? show(j, true) : (heads[j].focus(), heads.forEach((h, q) => h.tabIndex = q === j ? 0 : -1)); }
    else if (k === 'ArrowDown') inPop ? step(live().indexOf(document.activeElement) + 1) : show(at, true); else if (k === 'ArrowUp') { if (inPop) step(live().indexOf(document.activeElement) - 1); else { show(at); step(-1); } }
    else if (k === 'Enter' || k === ' ') { if (inPop) document.activeElement.click(); else show(at, true); } else if (k === 'Escape') close(true); else if (k === 'Tab') { close(); used = false; } else used = false;
    if (used) { e.preventDefault(); } e.stopPropagation();
  };
  bar.addEventListener('keydown', keys); pop.addEventListener('keydown', keys);
  document.addEventListener('keydown', e => { if (open >= 0 && !pop.contains(e.target) && !bar.contains(e.target)) keys(e); }, true);
  return {
    close, list() {                                         // phone version, drawn into a dialog
      const D = defs(); sheet.innerHTML = `<div class="mhead"><h2>Menu</h2><button class="ghost sm" data-x>Close</button></div>` + D.map(([n, L], i) => `<details name="m"><summary>${n}</summary>${L.map((x, j) => x ? row(x, `${i}.${j}`) : '<hr>').join('')}</details>`).join('');
      sheet.classList.add('msheet'); sheet.onclose = () => sheet.classList.remove('msheet'); sheet.showModal(); sheet.querySelector('[data-x]').onclick = () => sheet.close();
      sheet.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const [i, j] = b.dataset.i.split('.'); sheet.close(); setTimeout(() => D[i][1][j][2](), 0); });
    },
  };
}

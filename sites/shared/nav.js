/* ailona.io shared brand menu. Put <div data-ailona-nav></div> where the brand goes
   (add data-fixed for a fixed top-left brand, data-compact for a small one) and load this file. */
(function () {
  var ROOT = 'https://ailona.io';
  var APPS = [
    ['LumaPixel', 'Image tools', 'https://lumapixel.ailona.io', 'lumapixel'],
    ['LumaMotion', 'Video tools', 'https://lumamotion.ailona.io', 'lumamotion'],
    ['LumaPDF', 'PDF tools', 'https://lumapdf.ailona.io', 'lumapdf'],
    ['LumaMonitor', 'Token monitoring', 'https://lumamonitor.ailona.io', 'lumamonitor'],
  ];
  // On localhost / previews keep links relative so the menu can be tested without DNS.
  var local = !/ailona\.io$/.test(location.hostname);
  var host = location.hostname.split('.')[0];
  function url(u, slug) { return local ? (slug ? '/' + slug + '/' : u.replace(ROOT, '') || '/') : u; }
  var chev = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  function build(slot) {
    var nav = document.createElement('div');
    nav.className = 'ai-nav' + (slot.hasAttribute('data-fixed') ? ' ai-nav-fixed' : '') + (slot.hasAttribute('data-compact') ? ' compact' : '');
    nav.innerHTML =
      '<button type="button" aria-haspopup="true" aria-expanded="false"><b>ailona<span>.io</span></b>' + chev + '</button>' +
      '<div class="ai-menu" role="menu">' +
        '<a role="menuitem" href="' + url(ROOT + '/') + '"><i></i>Home<small>AILONA</small></a>' +
        '<a role="menuitem" href="' + url(ROOT + '/about/') + '"><i></i>About us</a>' +
        '<a role="menuitem" href="' + url(ROOT + '/projects/') + '"><i></i>Projects<small>4 tools</small></a>' +
        '<div class="ai-sub">' + APPS.map(function (a) {
          return '<a role="menuitem" href="' + url(a[2], a[3]) + '"' + (host === a[3] ? ' aria-current="page"' : '') + '><i></i>' + a[0] + '<small>' + a[1] + '</small></a>';
        }).join('') + '</div>' +
      '</div>';
    var btn = nav.querySelector('button');
    btn.addEventListener('click', function (e) { e.stopPropagation(); var o = nav.classList.toggle('open'); btn.setAttribute('aria-expanded', o); });
    document.addEventListener('click', function (e) { if (!nav.contains(e.target)) { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); } });
    nav.addEventListener('keydown', function (e) { if (e.key === 'Escape') { nav.classList.remove('open'); btn.focus(); } });
    slot.replaceWith(nav);
  }
  function init() { Array.prototype.forEach.call(document.querySelectorAll('[data-ailona-nav]'), build); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

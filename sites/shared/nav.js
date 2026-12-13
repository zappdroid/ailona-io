/* ailona.io shared brand menu.
   Put <div data-ailona-nav></div> where the brand goes and load this file.
   data-context="home"  → main site (home, About, Projects): the dropdown offers only About us and Projects; the tools are the neural buttons.
   (default) project    → inside a tool: About us plus the Projects list.
   data-fixed = fixed top-left · data-compact = small version for app toolbars. */
(function () {
  var ROOT = 'https://ailona.io';
  var APPS = [
    ['LUMA•PIXEL', 'https://lumapixel.ailona.io', 'lumapixel'],
    ['LUMA•MOTION', 'https://lumamotion.ailona.io', 'lumamotion'],
    ['LUMA•PDF', 'https://lumapdf.ailona.io', 'lumapdf'],
    ['LUMA•MONITOR', 'https://lumamonitor.ailona.io', 'lumamonitor'],
  ];
  var local = !/ailona\.io$/.test(location.hostname);      // previews: keep links relative
  var here = location.hostname.split('.')[0];
  function url(u, slug) { return local ? (slug ? '/' + slug + '/' : u.replace(ROOT, '') || '/') : u; }
  var chev = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  function build(slot) {
    var home = slot.getAttribute('data-context') === 'home';
    var nav = document.createElement('div');
    nav.className = 'ai-nav' + (slot.hasAttribute('data-fixed') ? ' ai-nav-fixed' : '') + (slot.hasAttribute('data-compact') ? ' compact' : '');
    var items = '<a role="menuitem" href="' + url(ROOT + '/about/') + '">About us</a>';
    if (home) {
      items += '<a role="menuitem" href="' + url(ROOT + '/projects/') + '">Projects</a>';
    } else {
      items += '<div class="ai-label">Projects</div>' + APPS.map(function (a) {
        return '<a role="menuitem" href="' + url(a[1], a[2]) + '"' + (here === a[2] ? ' aria-current="page"' : '') + '>' + a[0] + '</a>';
      }).join('');
    }
    nav.innerHTML =
      '<a class="ai-home" href="' + url(ROOT + '/') + '" title="ailona.io home">ailona<span>.io</span></a>' +
      '<button type="button" class="ai-toggle" aria-haspopup="true" aria-expanded="false" aria-label="ailona.io menu">' + chev + '</button>' +
      '<div class="ai-menu" role="menu">' + items + '</div>';
    var btn = nav.querySelector('.ai-toggle');
    btn.addEventListener('click', function (e) { e.stopPropagation(); var o = nav.classList.toggle('open'); btn.setAttribute('aria-expanded', o); });
    document.addEventListener('click', function (e) { if (!nav.contains(e.target)) { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); } });
    nav.addEventListener('keydown', function (e) { if (e.key === 'Escape') { nav.classList.remove('open'); btn.focus(); } });
    slot.replaceWith(nav);
  }
  function init() { Array.prototype.forEach.call(document.querySelectorAll('[data-ailona-nav]'), build); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

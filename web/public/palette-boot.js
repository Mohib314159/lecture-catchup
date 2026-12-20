/* Runs before first paint (classic script in index.html) so the page never flashes the wrong palette.
   Mirrors components/shell/appearance.ts: the saved choice lives in prefs.appearance.palette and is
   cached in localStorage for this early read. */
(function () {
  var d = document.documentElement;
  var palette = 'night';
  var theme = 'sky';
  try {
    var p = localStorage.getItem('lc:palette');
    if (p === 'night' || p === 'stone' || p === 'paper') palette = p;
    if (localStorage.getItem('lc:theme') === 'plain') theme = 'plain';
  } catch (e) {}
  d.setAttribute('data-palette', palette);
  d.setAttribute('data-theme', theme);
  d.setAttribute('data-backdrop', palette === 'night' && theme === 'sky' ? 'sky' : 'plain');
})();

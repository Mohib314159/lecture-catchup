/* Runs before first paint (classic script in index.html) so the page never flashes the wrong colours.
   Mirrors components/shell/appearance.ts: the saved choices live in prefs.appearance and are cached in
   localStorage for this early read. */
(function () {
  var d = document.documentElement;
  var look = 'band';
  var palette = 'night';
  var theme = 'sky';
  var shade = 'paper';
  try {
    var l = localStorage.getItem('lc:look');
    if (l === 'pad' || l === 'proof' || l === 'classic') look = l;
    var p = localStorage.getItem('lc:palette');
    if (p === 'night' || p === 'stone' || p === 'paper') palette = p;
    if (localStorage.getItem('lc:theme') === 'plain') theme = 'plain';
    if (localStorage.getItem('lc:shade') === 'dark') shade = 'night';
  } catch (e) {}
  if (look === 'pad' || look === 'proof') palette = shade; // PAPER_LOOKS: the saved palette is left alone
  d.setAttribute('data-look', look);
  d.setAttribute('data-palette', palette);
  d.setAttribute('data-theme', theme);
  d.setAttribute('data-backdrop', look === 'classic' && palette === 'night' && theme === 'sky' ? 'sky' : 'plain');
})();

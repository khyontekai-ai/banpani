/* Banpani light/dark theme. Load in <head> (before CSS paints) on every page.
   Light by default. A visitor who switches to dark with the ☀️/🌙 button keeps dark on this device.
   Sets <html data-theme="light|dark"> and fires a 'banpani:theme' event so the map can swap tiles. */
(function () {
  var KEY = 'banpani.theme';
  var root = document.documentElement;
  function saved() { try { var s = localStorage.getItem(KEY); return s === 'light' || s === 'dark' ? s : null; } catch (e) { return null; } }
  function system() { return 'light'; }
  function apply(t) {
    root.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', t === 'light' ? '#ffffff' : '#0f1419');
  }
  var current = saved() || system();
  apply(current);
  function announce() { try { document.dispatchEvent(new CustomEvent('banpani:theme', { detail: current })); } catch (e) {} }
  window.BanpaniTheme = {
    get: function () { return current; },
    set: function (t) { current = t === 'light' ? 'light' : 'dark'; try { localStorage.setItem(KEY, current); } catch (e) {} apply(current); announce(); },
    toggle: function () { this.set(current === 'light' ? 'dark' : 'light'); },
  };
  // Any element with data-theme-toggle switches the theme.
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-theme-toggle]');
    if (!b) return;
    e.preventDefault();
    window.BanpaniTheme.toggle();
  });
})();

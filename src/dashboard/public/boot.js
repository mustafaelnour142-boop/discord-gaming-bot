/* Runs before first paint: theme, accent, language direction, splash text, service worker. CSP-safe (external file). */
(function () {
  'use strict';
  var p = {}; try { p = JSON.parse(localStorage.getItem('nx.prefs') || '{}') || {}; } catch (e) { p = {}; }
  var d = document.documentElement;
  var th = p.theme || 'dark';
  if (th === 'system') th = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  d.setAttribute('data-theme', th === 'light' ? 'light' : 'dark');
  var lang = { ar: 1, en: 1, de: 1 }[p.lang] ? p.lang : 'ar';
  d.lang = lang; d.dir = lang === 'ar' ? 'rtl' : 'ltr';
  if (/^#[0-9a-f]{6}$/i.test(p.accent || '')) {
    var n = parseInt(p.accent.slice(1), 16);
    d.style.setProperty('--a1', p.accent); d.style.setProperty('--a1-rgb', ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255));
  }
  var L = {
    ar: { back: 'أهلاً بعودتك، {n} — جارِ استعادة جلستك…', signing: 'جارِ تسجيل دخولك…', load: 'جارِ التحميل…' },
    en: { back: 'Welcome back, {n} — restoring your session…', signing: 'Signing you in…', load: 'Loading…' },
    de: { back: 'Willkommen zurück, {n} — Sitzung wird wiederhergestellt…', signing: 'Du wirst angemeldet…', load: 'Wird geladen…' },
  }[lang];
  var text = L.load;
  try {
    var u = JSON.parse(localStorage.getItem('nx.user') || 'null');
    if (sessionStorage.getItem('nx.login') === '1') text = L.signing;
    else if (u && u.name) text = L.back.replace('{n}', u.name);
  } catch (e) { /* ignore */ }
  document.addEventListener('DOMContentLoaded', function () { var s = document.getElementById('splashSub'); if (s) s.textContent = text; });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
  }
})();

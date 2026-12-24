/* Runs before first paint: theme, accent, language direction, splash text, service worker. CSP-safe (external file). */
(function () {
  'use strict';
  var p = {}; try { p = JSON.parse(localStorage.getItem('nx.prefs') || '{}') || {}; } catch (e) { p = {}; }
  var d = document.documentElement;
  var th = p.theme || 'dark';
  if (th === 'system') th = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  d.setAttribute('data-theme', th === 'light' ? 'light' : 'dark');
  var lang = { ar:1,en:1,de:1,fr:1,es:1,pt:1,it:1,nl:1,ru:1,tr:1,fa:1,ur:1,hi:1,zh:1,ja:1,ko:1,id:1,pl:1,uk:1,sv:1 }[p.lang] ? p.lang : 'ar';
  d.lang = lang; d.dir = (lang === 'ar' || lang === 'fa' || lang === 'ur') ? 'rtl' : 'ltr';
  if (/^#[0-9a-f]{6}$/i.test(p.accent || '')) {
    var n = parseInt(p.accent.slice(1), 16);
    d.style.setProperty('--a1', p.accent); d.style.setProperty('--a1-rgb', ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255));
  }
  var L = {
    ar: { back: 'أهلاً بعودتك، {n} — جارِ استعادة جلستك…', signing: 'جارِ تسجيل دخولك…', load: 'جارِ التحميل…', slow: 'الاتصال بطيء أو الخادم يستيقظ… انتظر قليلًا أو أعد المحاولة.', retry: 'إعادة المحاولة' },
    en: { back: 'Welcome back, {n} — restoring your session…', signing: 'Signing you in…', load: 'Loading…', slow: 'Slow connection or the server is waking up… wait a bit or retry.', retry: 'Try again' },
    de: { back: 'Willkommen zurück, {n} — Sitzung wird wiederhergestellt…', signing: 'Du wirst angemeldet…', load: 'Wird geladen…', slow: 'Langsame Verbindung oder der Server startet… kurz warten oder erneut versuchen.', retry: 'Erneut versuchen' },
  }[lang];
  var text = L.load;
  try {
    var u = JSON.parse(localStorage.getItem('nx.user') || 'null');
    if (sessionStorage.getItem('nx.login') === '1') text = L.signing;
    else if (u && u.name) text = L.back.replace('{n}', u.name);
  } catch (e) { /* ignore */ }
  document.addEventListener('DOMContentLoaded', function () {
    var s = document.getElementById('splashSub'); if (s) s.textContent = text;
    // Splash watchdog: if boot has not finished in 15s (stalled request,
    // script error, host cold start), offer a retry instead of hanging forever.
    setTimeout(function () {
      var splash = document.getElementById('splash');
      if (!splash || splash.classList.contains('gone') || splash.hasAttribute('hidden')) return;
      if (s) s.textContent = L.slow;
      var btn = document.getElementById('splashRetry');
      if (btn) { btn.textContent = L.retry; btn.removeAttribute('hidden'); btn.addEventListener('click', function () { location.reload(); }); }
    }, 15000);
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
  }
})();

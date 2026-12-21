'use strict';
// Small standalone HTML pages (no app JS) — used when login isn't configured, on auth errors and for unknown URLs.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const LOGO = '<svg class="logo-mark" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="lgP" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset=".55" stop-color="#6366f1"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><path d="M32 3 57 17.5v29L32 61 7 46.5v-29z" fill="url(#lgP)"/><path d="M32 9.5 51.5 20.8v22.4L32 54.5 12.5 43.2V20.8z" fill="#0b0d1c"/><path d="M23.5 42V22l17 20V22" fill="none" stroke="url(#lgP)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function layout(title, body) {
  return `<!doctype html><html lang="ar" dir="rtl" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#05060d"><title>${esc(title)} · NEXORA</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/app.css"></head>
<body class="standalone"><main class="center-page"><div class="card state-card hero-card">${body}</div></main></body></html>`;
}

function message(title, text, retryHref = '/') {
  return layout(title, `${LOGO}<h1>${esc(title)}</h1><p class="muted">${esc(text)}</p><div class="row"><a class="btn btn-primary" href="${esc(retryHref)}">المحاولة مرة أخرى</a> <a class="btn btn-ghost" href="/">الرئيسية</a></div>`);
}

function notConfigured() {
  return layout('تسجيل الدخول غير مفعّل بعد', `${LOGO}<h1>تسجيل الدخول غير مُعدّ بعد</h1>
<p class="muted">لوحة التحكم تعمل، لكن تسجيل الدخول عبر ديسكورد يحتاج إلى <b>Client Secret</b> الخاص بالتطبيق.</p>
<ol class="steps"><li>افتح Discord Developer Portal ← تطبيقك ← <b>OAuth2</b>.</li><li>انسخ <b>Client Secret</b> وضعه في المتغير <code>DISCORD_CLIENT_SECRET</code>.</li>
<li>أضف رابط إعادة التوجيه (Redirect) الظاهر في الملف README.</li><li>أعد تشغيل اللوحة: <code>pm2 restart discord-dashboard --update-env</code></li></ol>
<div class="row"><a class="btn btn-ghost" href="/">الرئيسية</a></div>`);
}

function notFound() {
  return layout('404', `<div class="big-404 grad-text">404</div><h1>الصفحة غير موجودة</h1>
<p class="muted">الصفحة التي تبحث عنها غير موجودة أو تم نقلها.<br><span dir="ltr">Page not found · Seite nicht gefunden</span></p>
<div class="row"><a class="btn btn-primary" href="/">العودة للرئيسية · Home</a></div>`);
}

module.exports = { notConfigured, message, notFound, layout, esc };

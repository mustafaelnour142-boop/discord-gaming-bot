'use strict';
// Small standalone HTML pages (no JS) — used when login isn't configured or on auth errors.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout(title, body) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0b0d17"><title>${esc(title)}</title><link rel="stylesheet" href="/app.css"></head>
<body class="standalone"><main class="center-card"><div class="card hero-card">${body}</div></main></body></html>`;
}

function message(title, text, retryHref = '/') {
  return layout(title, `<div class="hero-emoji">🎮</div><h1>${esc(title)}</h1><p class="muted">${esc(text)}</p><a class="btn btn-primary" href="${esc(retryHref)}">المحاولة مرة أخرى</a> <a class="btn btn-ghost" href="/">الرئيسية</a>`);
}

function notConfigured() {
  return layout('تسجيل الدخول غير مفعّل بعد', `<div class="hero-emoji">🔐</div><h1>تسجيل الدخول غير مُعدّ بعد</h1>
<p class="muted">لوحة التحكم تعمل، لكن تسجيل الدخول عبر ديسكورد يحتاج إلى <b>Client Secret</b> الخاص بالتطبيق.</p>
<ol class="steps"><li>افتح Discord Developer Portal ← تطبيقك ← <b>OAuth2</b>.</li><li>انسخ <b>Client Secret</b> وضعه في المتغير <code>DISCORD_CLIENT_SECRET</code>.</li>
<li>أضف رابط إعادة التوجيه (Redirect) الظاهر في الملف README.</li><li>أعد تشغيل اللوحة: <code>pm2 restart discord-dashboard --update-env</code></li></ol>
<a class="btn btn-ghost" href="/">الرئيسية</a>`);
}

module.exports = { notConfigured, message, layout, esc };

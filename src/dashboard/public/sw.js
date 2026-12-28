/* NEXORA service worker: app-shell caching + offline page. Never caches /api or /auth (private, session-bound). */
'use strict';
const VERSION = 'nexora-refactor-20261227';
const SHELL = ['/', '/app.css?v=20261228-saas-rebuild', '/icons.js?v=20261228-saas-rebuild', '/app.js?v=20261228-saas-rebuild', '/i18n.js?v=20261228-saas-rebuild', '/boot.js?v=20261228-saas-rebuild', '/offline.html', '/favicon.svg', '/manifest.webmanifest', '/fonts/inter.woff2', '/fonts/cairo.woff2', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (/^\/(api|auth|health|healthz)(\/|$)/.test(url.pathname)) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }
  if (/^\/(fonts|icons)\//.test(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); return res; })));
    return;
  }
  // app code: network first (always fresh), cache fallback when offline
  e.respondWith(fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); } return res; }).catch(() => caches.match(req)));
});

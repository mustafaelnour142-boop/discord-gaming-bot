'use strict';
/** Build/parse component customIds: "system:action:arg1:arg2" */
const cid = (...parts) => parts.join(':').slice(0, 100);
const parseCid = (id) => { const [system, action, ...args] = id.split(':'); return { system, action, args }; };
const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function shuffle(arr) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const truncate = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');
const isUrl = (s) => /^https?:\/\/\S+$/i.test(s || '');
const isHexColor = (s) => /^#?[0-9a-f]{6}$/i.test(s || '');
const num = (n) => Number(n || 0).toLocaleString('en-US');
/** Fetch with timeout + JSON; throws on non-2xx. */
async function fetchJson(url, { headers = {}, timeout = 10_000 } = {}) {
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'discord-gaming-bot/1.0', ...headers }, signal: ctrl.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.status = res.status; e.body = body; throw e; }
    return body;
  } finally { clearTimeout(tm); }
}
module.exports = { cid, parseCid, chunk, pick, shuffle, truncate, isUrl, isHexColor, num, fetchJson };

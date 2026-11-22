'use strict';
/**
 * Server-side sessions stored in the database (dashboard_sessions) — so they survive restarts, also on
 * Render where the database is the remote Turso DB. The cookie holds only a random 256-bit id
 * (HttpOnly, SameSite=Lax, Secure on https). Each session has a CSRF token required on every
 * state-changing request.
 *
 * With SESSION_SECRET set (Render generates one), sessions are protected at rest:
 *   - the DB row id is HMAC-SHA256(secret, cookie id) → a leaked DB cannot be replayed as cookies
 *   - the session JSON (incl. the user's Discord OAuth token) is encrypted with AES-256-GCM
 * Without it (local box) rows are stored as plain JSON, as before.
 */
const crypto = require('node:crypto');
const repos = require('../db/repositories');

function sessionCodec(secret = process.env.SESSION_SECRET || '') {
  if (!secret) return { id: (sid) => sid, encode: (d) => d, decode: (d) => d, enabled: false };
  const macKey = crypto.createHmac('sha256', secret).update('gbd-session-id').digest();
  const encKey = crypto.createHmac('sha256', secret).update('gbd-session-enc').digest();
  return {
    enabled: true,
    id: (sid) => crypto.createHmac('sha256', macKey).update(sid).digest('base64url'),
    encode(data) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', encKey, iv);
      const ct = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
      return { enc: 1, d: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64') };
    },
    decode(stored) {
      if (!stored || stored.enc !== 1 || typeof stored.d !== 'string') return null; // plain/foreign rows are ignored
      try {
        const buf = Buffer.from(stored.d, 'base64');
        const dc = crypto.createDecipheriv('aes-256-gcm', encKey, buf.subarray(0, 12));
        dc.setAuthTag(buf.subarray(12, 28));
        return JSON.parse(Buffer.concat([dc.update(buf.subarray(28)), dc.final()]).toString('utf8'));
      } catch { return null; } // wrong secret / tampered
    },
  };
}
let codec = sessionCodec();
/** Re-read SESSION_SECRET (tests). */
function configureSessions(secret) { codec = sessionCodec(secret); return codec.enabled; }
const dashboard = {
  getSession: (sid) => codec.decode(repos.dashboard.getSession(codec.id(sid))),
  saveSession: (sid, data, ttl) => repos.dashboard.saveSession(codec.id(sid), codec.encode(data), ttl),
  deleteSession: (sid) => repos.dashboard.deleteSession(codec.id(sid)),
};

const COOKIE = 'gbd_sid';
const TTL = 7 * 864e5;

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { const k = part.slice(0, i).trim(); try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore */ } }
  }
  return out;
}

const randomId = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function sessionMiddleware({ secure }) {
  return (req, res, next) => {
    const sid = parseCookies(req.headers.cookie)[COOKIE];
    req.session = (sid && /^[\w-]{43}$/.test(sid) && dashboard.getSession(sid)) || null;
    req.sessionId = req.session ? sid : null;
    let snapshot = req.session ? JSON.stringify(req.session) : null;
    // keep active sessions alive (rolling expiry) without writing on every request
    if (req.session && Date.now() - (req.session.touchedAt || 0) > 3600_000) { req.session.touchedAt = Date.now(); snapshot = null; }

    const setCookie = (id, maxAgeSec) => res.append('Set-Cookie', `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure() ? '; Secure' : ''}`);
    /** Create a session if needed (lazily — anonymous visitors get none). */
    req.ensureSession = () => {
      if (!req.session) { req.sessionId = randomId(); req.session = { csrf: randomId(24), createdAt: Date.now() }; setCookie(req.sessionId, TTL / 1000); }
      return req.session;
    };
    /** Rotate id on login to prevent session fixation. */
    req.regenerateSession = () => {
      const data = { ...(req.session || {}), csrf: randomId(24) };
      if (req.sessionId) dashboard.deleteSession(req.sessionId);
      req.sessionId = randomId(); req.session = data; setCookie(req.sessionId, TTL / 1000);
      return data;
    };
    req.destroySession = () => { if (req.sessionId) dashboard.deleteSession(req.sessionId); req.session = null; req.sessionId = null; setCookie('', 0); };
    req.saveSession = () => {
      if (!req.sessionId || !req.session) return;
      const json = JSON.stringify(req.session);
      if (json !== snapshot) { dashboard.saveSession(req.sessionId, req.session, TTL); snapshot = json; }
    };

    const end = res.end;
    res.end = function patchedEnd(...args) { try { req.saveSession(); } catch { /* ignore */ } return end.apply(this, args); };
    next();
  };
}

/** Require x-csrf-token header on unsafe methods + same-origin check. */
function csrfProtection({ allowedOrigin }) {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    const allowed = allowedOrigin();
    if (origin && allowed && origin !== allowed) return res.status(403).json({ error: 'BAD_ORIGIN', message: 'طلب من مصدر غير مسموح.' });
    if (!req.session || !safeEqual(req.headers['x-csrf-token'], req.session.csrf)) return res.status(403).json({ error: 'CSRF', message: 'انتهت صلاحية الصفحة، حدّثها وحاول مجدداً.' });
    next();
  };
}

module.exports = { sessionMiddleware, csrfProtection, parseCookies, randomId, safeEqual, configureSessions, sessionCodec, COOKIE, TTL };

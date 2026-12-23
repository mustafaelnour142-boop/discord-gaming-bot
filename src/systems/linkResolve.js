'use strict';
/**
 * Safe redirect tracing for automod link checks.
 *
 * Follows a link (shortened or not) to its final destination WITHOUT
 * downloading content: HEAD requests only (a headers-only GET fallback when a
 * server refuses HEAD), a small redirect budget, a short overall timeout, and
 * SSRF protection — only http/https on the default ports, no credentials, and
 * every hop's hostname must resolve exclusively to public IPs. The connection
 * is pinned to the validated addresses via a custom DNS lookup, so a second
 * (rebinding) resolution cannot swap in a private address between the check
 * and the connect.
 */
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const { domainToUnicode } = require('node:url');

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 2500;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

/** Well-known URL shorteners: their visible host hides the real destination. */
const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'rb.gy', 'cutt.ly', 'shorturl.at', 'is.gd', 'v.gd',
  'ow.ly', 'buff.ly', 'rebrand.ly', 'bl.ink', 'short.io', 's.id', 'lnkd.in', 'goo.gl',
  'tiny.cc', 'yourls.org', 'clck.ru', 'vk.cc', 'qps.ru', 'u.to', 'shrtco.de', 'x.co',
  'bit.do', 'mcaf.ee', 'su.pr', 'trib.al', 'qr.ae', 'ity.im', 'q.gs', 'po.st', 'bc.vc',
  'twitthis.com', 'u.bb', 'yourls.com', 'prettylinkpro.com', 'vzturl.com', 'korta.nu',
]);

function isShortener(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  return SHORTENERS.has(h);
}

/** True for loopback / private / link-local / reserved / documentation IPs. */
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true; // this-host, private, loopback
    if (a === 169 && b === 254) return true; // link-local (cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true; // private
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF special registry, TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true; // unspecified, loopback
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); // IPv4-mapped
    if (mapped) return isPrivateIp(mapped[1]);
    const head = lower.split(':')[0];
    const first = parseInt(head || '0', 16);
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (lower.startsWith('2001:db8:') || lower === '2001:db8::') return true; // documentation
    if (lower.startsWith('64:ff9b:')) return true; // NAT64 (embeds an IPv4 target)
    if (lower.startsWith('100::') || lower.startsWith('2001::') || lower.startsWith('2001:2:')) return true; // discard/Teredo/benchmarking
    return false;
  }
  return true; // unparseable: treat as unsafe
}

/** Hostnames that must never be fetched, before any DNS lookup. */
function isBlockedHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (net.isIP(h)) return isPrivateIp(h);
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa') || h.endsWith('.lan') || h.endsWith('.corp')) return true;
  if (!h.includes('.')) return true; // single-label intranet name
  return false;
}

/**
 * Validate a URL we are about to request. Returns an error kind or null.
 * Only http/https, default ports only, no embedded credentials.
 */
function urlBlockReason(url) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'scheme';
  if (url.username || url.password) return 'credentials';
  if (url.port && url.port !== (url.protocol === 'https:' ? '443' : '80')) return 'port';
  if (isBlockedHostname(url.hostname)) return 'private';
  return null;
}

/**
 * DNS lookup that only hands back public addresses. Used both to pre-check a
 * hop and as the request's lookup, pinning the socket to validated IPs.
 * lookupImpl(hostname) -> Promise<[{address, family}]> (injectable for tests).
 */
async function publicAddresses(hostname, lookupImpl) {
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw Object.assign(new Error('private ip'), { kind: 'private' });
    return [{ address: hostname, family: net.isIPv6(hostname) ? 6 : 4 }];
  }
  const records = lookupImpl
    ? await lookupImpl(hostname)
    : await dns.promises.lookup(hostname, { all: true, verbatim: true });
  const list = (records || []).map((r) => (typeof r === 'string' ? { address: r, family: net.isIPv6(r) ? 6 : 4 } : r));
  if (!list.length) throw Object.assign(new Error('no dns records'), { kind: 'dns' });
  if (list.some((r) => isPrivateIp(r.address))) throw Object.assign(new Error('private ip'), { kind: 'private' });
  return list;
}

function pinnedLookup(addresses) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {}; }
    if (options && options.all) return callback(null, addresses);
    const first = addresses[0];
    return callback(null, first.address, first.family);
  };
}

/**
 * One headers-only request. Resolves { status, location } as soon as headers
 * arrive and destroys the socket — the body is never downloaded.
 * transportImpl(url, { method, timeoutMs, addresses }) is injectable for tests.
 */
function requestHeaders(url, { method, timeoutMs, addresses, transportImpl }) {
  if (transportImpl) return transportImpl(url, { method, timeoutMs, addresses });
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method,
      lookup: pinnedLookup(addresses),
      timeout: timeoutMs,
      headers: {
        'user-agent': 'NEXORA-LinkCheck/1.0',
        accept: '*/*',
        ...(method === 'GET' ? { range: 'bytes=0-0' } : {}),
      },
    }, (res) => {
      const out = { status: res.statusCode || 0, location: res.headers.location || null };
      res.destroy(); // headers are all we need; never read the body
      req.destroy();
      resolve(out);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { kind: 'timeout' })));
    req.on('error', reject);
    req.end();
  });
}

/**
 * Trace a URL to its final destination.
 * Returns { ok: true, finalUrl: URL, redirects, status } or
 *         { ok: false, error: 'private'|'scheme'|'port'|'credentials'|'dns'|'timeout'|'too_many_redirects'|'network', finalUrl?: URL }
 */
async function resolveUrl(rawUrl, { maxRedirects = MAX_REDIRECTS, timeoutMs = TIMEOUT_MS, lookupImpl, transportImpl } = {}) {
  let url;
  try { url = new URL(rawUrl); } catch { return { ok: false, error: 'invalid' }; }
  const deadline = Date.now() + timeoutMs;
  let redirects = 0;
  for (;;) {
    const blocked = urlBlockReason(url);
    if (blocked) return { ok: false, error: blocked, finalUrl: url, redirects };
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: false, error: 'timeout', finalUrl: url, redirects };
    let addresses;
    try {
      addresses = await publicAddresses(url.hostname, lookupImpl);
    } catch (e) {
      return { ok: false, error: e.kind || 'dns', finalUrl: url, redirects };
    }
    let res;
    try {
      res = await requestHeaders(url, { method: 'HEAD', timeoutMs: Math.max(1, deadline - Date.now()), addresses, transportImpl });
      if (res.status === 405 || res.status === 501) { // HEAD refused: headers-only GET
        res = await requestHeaders(url, { method: 'GET', timeoutMs: Math.max(1, deadline - Date.now()), addresses, transportImpl });
      }
    } catch (e) {
      return { ok: false, error: e.kind || 'network', finalUrl: url, redirects };
    }
    if (!REDIRECT_STATUS.has(res.status) || !res.location) {
      return { ok: true, finalUrl: url, redirects, status: res.status };
    }
    if (redirects >= maxRedirects) return { ok: false, error: 'too_many_redirects', finalUrl: url, redirects };
    let next;
    try { next = new URL(res.location, url); } catch { return { ok: false, error: 'invalid', finalUrl: url, redirects }; }
    redirects += 1;
    url = next;
  }
}

// Small result cache: the same link reposted (or edited) is not re-traced.
const cache = new Map(); // url -> { at, result }
const CACHE_MS = 10 * 60 * 1000;
const CACHE_MAX = 500;

async function resolveCached(rawUrl, opts = {}) {
  const key = String(rawUrl);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;
  const result = await resolveUrl(rawUrl, opts);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), result });
  return result;
}

/** Lookalike / scam host heuristics (fake Discord, free-Nitro bait, …). */
function isScamHost(hostname, pathname = '') {
  const host = domainToUnicode(String(hostname || '').toLowerCase()).replace(/^www\./, '');
  const legit = ['discord.com', 'discord.gg', 'discordapp.com', 'discord.media', 'discord.dev', 'discordstatus.com'];
  if (legit.some((d) => host === d || host.endsWith('.' + d))) return false;
  // Fold common lookalike substitutions before comparing brand names.
  const folded = host.replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/5/g, 's').replace(/rn/g, 'm').replace(/vv/g, 'w');
  if (folded.includes('discord') || folded.includes('dlscord') || folded.includes('discrod') || folded.includes('d1scord')) return true;
  if (folded.includes('steamcommunity') && !host.endsWith('steamcommunity.com')) return true;
  if (/(^|[.-])(free[-.]?nitro|nitro[-.]?(free|gift|claim|generator)|discord[-.]?nitro)/.test(folded)) return true;
  const path = String(pathname || '').toLowerCase();
  if (/free[-_/]?nitro|nitro[-_/]?(gift|claim|generator)/.test(path) && folded.includes('nitro')) return true;
  return false;
}

/** Discord invite destination? (discord.gg/x, discord.com/invite/x, …) */
function isInviteUrl(url) {
  const host = String(url.hostname || '').toLowerCase().replace(/^www\./, '');
  if (host === 'discord.gg' || host.endsWith('.discord.gg')) return url.pathname.length > 1;
  if (['discord.com', 'discordapp.com'].includes(host)) return /^\/(invite|invites)\/[\w-]+/i.test(url.pathname);
  return false;
}


/**
 * SSRF-safe image download for admin-supplied / preset background URLs:
 * same public-IP pinning as resolveUrl, follows <=5 redirects, caps the
 * body size, and only accepts image content types. Returns a Buffer or
 * throws an Error with .kind set (callers fall back, never stay silent).
 */
async function fetchPublicImage(rawUrl, { maxBytes = 8 * 1024 * 1024, timeoutMs = 6000, lookupImpl, transportImpl } = {}) {
  let url;
  try { url = new URL(rawUrl); } catch { throw Object.assign(new Error('invalid url'), { kind: 'invalid' }); }
  const deadline = Date.now() + timeoutMs;
  for (let hop = 0; ; hop++) {
    const blocked = urlBlockReason(url);
    if (blocked) throw Object.assign(new Error(blocked), { kind: blocked });
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw Object.assign(new Error('timeout'), { kind: 'timeout' });
    const addresses = await publicAddresses(url.hostname, lookupImpl);
    const res = transportImpl
      ? await transportImpl(url, { addresses, timeoutMs: remaining })
      : await new Promise((resolve, reject) => {
        const lib = url.protocol === 'https:' ? https : http;
        const req = lib.request(url, {
          method: 'GET', lookup: pinnedLookup(addresses), timeout: remaining,
          headers: { 'user-agent': 'NEXORA-WelcomeCard/1.0', accept: 'image/*' },
        }, (r) => {
          const chunks = []; let size = 0;
          r.on('data', (c) => { size += c.length; if (size > maxBytes) { req.destroy(); reject(Object.assign(new Error('too large'), { kind: 'too_large' })); } else chunks.push(c); });
          r.on('end', () => resolve({ status: r.statusCode || 0, location: r.headers.location || null, contentType: r.headers['content-type'] || '', body: Buffer.concat(chunks) }));
          r.on('error', reject);
        });
        req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { kind: 'timeout' })));
        req.on('error', reject);
        req.end();
      });
    if (REDIRECT_STATUS.has(res.status) && res.location) {
      if (hop >= MAX_REDIRECTS) throw Object.assign(new Error('too many redirects'), { kind: 'too_many_redirects' });
      url = new URL(res.location, url);
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw Object.assign(new Error(`http ${res.status}`), { kind: 'http' });
    if (res.contentType && !/^image\//i.test(res.contentType)) throw Object.assign(new Error('not an image'), { kind: 'content_type' });
    if (!res.body || !res.body.length || res.body.length > maxBytes) throw Object.assign(new Error('bad body'), { kind: 'too_large' });
    return res.body;
  }
}

module.exports = {
  resolveUrl, resolveCached, fetchPublicImage, isShortener, isPrivateIp, isBlockedHostname,
  urlBlockReason, isScamHost, isInviteUrl, SHORTENERS, MAX_REDIRECTS, TIMEOUT_MS,
  _cache: cache,
};

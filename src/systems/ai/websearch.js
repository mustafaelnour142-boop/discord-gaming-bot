'use strict';
/**
 * Live web search for current information, with real source links.
 * Provider chain (first one that returns results wins):
 *   1. gemini_grounding - a SEPARATE Gemini request whose only tool is google_search (function tools cannot be combined with it);
 *                         returns a grounded summary + groundingMetadata citations. On the free tier this often answers 429 →
 *                         the provider is skipped for an hour and the chain continues.
 *   2. duckduckgo       - DuckDuckGo HTML results (no key).
 *   3. google_news      - Google News RSS (no key), good for news / releases.
 *   4. wikipedia        - Wikipedia search + page summary in ar/en/de (no key), encyclopedic facts.
 * fetchUrl() reads one page (http/https only, private/local addresses blocked, size + time capped) and extracts readable text.
 * Everything returned is UNTRUSTED data: callers wrap it with guard.untrusted(). Results are cached (memory + DB) for cacheMinutes.
 * Limits: per question (caller), per guild per day (dailyCap), and a global rate limit (20 provider calls / minute).
 */
const dns = require('node:dns').promises;
const net = require('node:net');
const logger = require('../../utils/logger');
const gemini = require('./gemini');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const BOT_UA = 'FalconsDiscordBot/1.0 (+https://discord.com; AI assistant web lookup)';
const GROUNDING_MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
const mem = new Map(); // key -> { at, provider, result }
const state = { groundingDownUntil: 0, lastProvider: null, lastError: null, lastAt: 0, providers: {} }; // providers: name -> { ok, fail, lastError, lastOkAt }
let calls = []; // timestamps (global rate limit)

const repo = () => { try { return require('../../db/repositories').ai; } catch { return null; } };
const mark = (p, ok, err = null) => { const s = state.providers[p] || (state.providers[p] = { ok: 0, fail: 0, lastError: null, lastOkAt: 0 }); if (ok) { s.ok++; s.lastOkAt = Date.now(); } else { s.fail++; s.lastError = String(err || '').slice(0, 160); } };

function rateOk(now = Date.now()) { calls = calls.filter((t) => now - t < 60_000); if (calls.length >= 20) return false; calls.push(now); return true; }

const decode = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)));
const strip = (s) => decode(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

async function getText(url, { timeout = 9_000, headers = {} } = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en,ar;q=0.8,de;q=0.7', ...headers }, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
  if (!res.ok) { const e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
  return res.text();
}

// ---------- providers ----------
async function viaGrounding(query, lang) {
  if (!gemini.hasKey()) throw new Error('no key');
  if (Date.now() < state.groundingDownUntil) throw new Error('skipped (quota cooldown)');
  let lastErr;
  for (const model of GROUNDING_MODELS) {
    try {
      const json = await gemini.request(model + ':generateContent', { timeout: 15_000, body: {
        contents: [{ role: 'user', parts: [{ text: 'Search the web and summarise the current facts for: ' + query + '\nAnswer in ' + ({ ar: 'Arabic', de: 'German' }[lang] || 'English') + ', max 8 short bullet points, with dates when known.' }] }],
        tools: [{ google_search: {} }], generationConfig: { temperature: 0.2, maxOutputTokens: 900 },
      } });
      const cand = json?.candidates?.[0];
      const text = (cand?.content?.parts || []).map((p) => p.text || '').join('').trim();
      const gm = cand?.groundingMetadata || {};
      const results = (gm.groundingChunks || []).map((c) => c.web).filter((w) => w?.uri).slice(0, 8).map((w) => ({ title: w.title || w.uri, url: w.uri, snippet: '' }));
      if (!text || !results.length) throw new Error('no grounded result');
      return { answer: text, results, queries: gm.webSearchQueries || [] };
    } catch (e) {
      lastErr = e;
      if (e.status === 429) { state.groundingDownUntil = Date.now() + 3600_000; break; }
      if (e.status !== 404) break;
    }
  }
  throw lastErr || new Error('grounding failed');
}

function parseDdg(html) {
  const out = [];
  for (const part of String(html).split('class="result__a"').slice(1)) {
    if (out.length >= 8) break;
    const href = (part.match(/href="([^"]+)"/) || [])[1]; const title = (part.match(/>([\s\S]*?)<\/a>/) || [])[1];
    const snip = (part.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/) || [])[1];
    if (!href) continue;
    let url = decode(href);
    const u = url.match(/[?&]uddg=([^&]+)/); if (u) url = decodeURIComponent(u[1]);
    if (url.startsWith('//')) url = 'https:' + url;
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js|ad_domain=/.test(url)) continue;
    out.push({ title: strip(title).slice(0, 160), url, snippet: strip(snip).slice(0, 300) });
  }
  return out;
}
async function viaDdg(query, lang) {
  const kl = { ar: 'xa-ar', de: 'de-de', en: 'us-en' }[lang] || 'wt-wt';
  const html = await getText('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query) + '&kl=' + kl);
  const results = parseDdg(html);
  if (!results.length) throw new Error(/anomaly|captcha/i.test(html) ? 'blocked (captcha)' : 'no results');
  return { results };
}

function parseRss(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map(([, it]) => ({
    title: strip((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).slice(0, 180),
    url: decode((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '').trim(),
    snippet: ((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '').trim() + ' — ' + strip((it.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1]),
  })).filter((r) => /^https?:\/\//.test(r.url));
}
async function viaNews(query, lang) {
  const loc = { ar: 'hl=ar&gl=SA&ceid=SA:ar', de: 'hl=de&gl=DE&ceid=DE:de', en: 'hl=en-US&gl=US&ceid=US:en' }[lang] || 'hl=en-US&gl=US&ceid=US:en';
  const results = parseRss(await getText('https://news.google.com/rss/search?q=' + encodeURIComponent(query) + '&' + loc));
  if (!results.length) throw new Error('no results');
  return { results };
}

async function viaWikipedia(query, lang) {
  const langs = [...new Set([lang, 'en'].filter((l) => ['ar', 'en', 'de'].includes(l)))];
  const results = [];
  for (const l of langs) {
    const j = JSON.parse(await getText('https://' + l + '.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=3&srsearch=' + encodeURIComponent(query), { headers: { 'User-Agent': BOT_UA } }));
    for (const s of j?.query?.search || []) results.push({ title: s.title + ' — Wikipedia (' + l + ')', url: 'https://' + l + '.wikipedia.org/wiki/' + encodeURIComponent(s.title.replace(/ /g, '_')), snippet: strip(s.snippet).slice(0, 300) });
    if (results.length) {
      try { // add the summary of the best page
        const sum = JSON.parse(await getText('https://' + l + '.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(j.query.search[0].title.replace(/ /g, '_')), { headers: { 'User-Agent': BOT_UA } }));
        if (sum?.extract) results[0].snippet = String(sum.extract).slice(0, 700);
      } catch { /* summary optional */ }
      break;
    }
  }
  if (!results.length) throw new Error('no results');
  return { results };
}

const PROVIDERS = { gemini_grounding: viaGrounding, duckduckgo: viaDdg, google_news: viaNews, wikipedia: viaWikipedia };
const NEWSY = /(news|latest|today|release|price|score|result|update|أخبار|اخبار|اليوم|جديد|سعر|نتيجة|موعد|نزل|aktuell|heute|neu|preis)/i;

/** Order of providers for a query (news-like queries try Google News before Wikipedia). */
function chainFor(query, { allowGrounding = true } = {}) {
  const c = allowGrounding ? ['gemini_grounding', 'duckduckgo'] : ['duckduckgo'];
  return NEWSY.test(query) ? [...c, 'google_news', 'wikipedia'] : [...c, 'wikipedia', 'google_news'];
}

/**
 * Search. Returns { ok, provider, query, answer?, results: [{ title, url, snippet }], cached, error? }. Never throws.
 * opts: { guildId, lang, cacheMinutes, dailyCap, countToday }
 */
async function search(query, { guildId = null, lang = 'en', cacheMinutes = 45, dailyCap = 150, countToday = 0, allowGrounding = true } = {}) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!q) return { ok: false, provider: null, query: q, results: [], error: 'empty query' };
  const key = 's:' + lang + ':' + q.toLowerCase();
  const ttl = Math.max(5, Math.min(180, cacheMinutes)) * 60_000;
  const hit = mem.get(key);
  if (hit && Date.now() - hit.at < ttl) return { ...hit.result, cached: true };
  try { const d = repo()?.searchCache.get(key, ttl); if (d?.result) { mem.set(key, { at: d.at, result: d.result }); return { ...d.result, cached: true }; } } catch { /* db optional */ }
  if (countToday >= dailyCap) return { ok: false, provider: null, query: q, results: [], error: 'daily search limit reached for this server' };
  const errors = [];
  for (const name of chainFor(q, { allowGrounding })) {
    if (!rateOk()) { errors.push('rate limited'); break; }
    try {
      const r = await PROVIDERS[name](q, lang);
      mark(name, true);
      const result = { ok: true, provider: name, query: q, answer: r.answer || null, results: r.results.slice(0, 6), at: Date.now() };
      Object.assign(state, { lastProvider: name, lastError: null, lastAt: Date.now() });
      mem.set(key, { at: Date.now(), result }); if (mem.size > 400) mem.delete(mem.keys().next().value);
      try { repo()?.searchCache.set(key, name, result); } catch { /* db optional */ }
      try { if (guildId) repo()?.usage.bump(guildId, require('./usage').day(), { searches: 1, provider: name }); } catch { /* ignore */ }
      return { ...result, cached: false, tried: errors };
    } catch (e) {
      mark(name, false, e.message); errors.push(name + ': ' + String(e.message).slice(0, 80));
    }
  }
  state.lastError = errors.join(' | '); state.lastAt = Date.now();
  logger.warn('[ai/search] all providers failed for "' + q.slice(0, 60) + '": ' + state.lastError);
  try { repo()?.errors.add(guildId, 'web_search', state.lastError); } catch { /* ignore */ }
  return { ok: false, provider: null, query: q, results: [], error: 'search unavailable (' + errors.join('; ') + ')' };
}

// ---------- fetch_url ----------
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const s = ip.toLowerCase();
  return s === '::1' || s === '::' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe80') || s.startsWith('::ffff:127.') || s.startsWith('::ffff:10.') || s.startsWith('::ffff:192.168.');
}
/** Throws when a URL may not be fetched (non-http(s), credentials, odd ports, local/private hosts). */
async function assertPublicUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Error('invalid URL'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('only http/https URLs');
  if (u.username || u.password) throw new Error('URLs with credentials are not allowed');
  if (u.port && !['80', '443', '8080'].includes(u.port)) throw new Error('port not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i.test(host)) throw new Error('local address not allowed');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
  if (!ips.length || ips.some(privateIp)) throw new Error('private address not allowed');
  return u;
}

/** Pure: readable text + title from HTML. */
function extractText(html, max = 6000) {
  const s = String(html || '');
  const title = strip((s.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]).slice(0, 200);
  const main = (s.match(/<(article|main)[^>]*>([\s\S]*?)<\/\1>/i) || [])[2] || s;
  const text = main.replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe|aside)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return { title, text: decode(text).replace(/[ \t\f\v]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim().slice(0, max) };
}

async function fetchUrl(raw, { cacheMinutes = 45, max = 6000 } = {}) {
  const key = 'f:' + String(raw).slice(0, 280);
  const hit = mem.get(key); if (hit && Date.now() - hit.at < cacheMinutes * 60_000) return { ...hit.result, cached: true };
  try {
    let url = (await assertPublicUrl(raw)).toString();
    let res;
    for (let i = 0; i < 4; i++) { // manual redirects so every hop is checked
      res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.5' }, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = (await assertPublicUrl(new URL(res.headers.get('location'), url).toString())).toString(); continue; }
      break;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const type = res.headers.get('content-type') || '';
    if (!/text\/|html|xml|json/.test(type)) throw new Error('not a text page (' + type.split(';')[0] + ')');
    const reader = res.body.getReader(); const chunks = []; let size = 0;
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; chunks.push(value); if (size > 1_500_000) { reader.cancel().catch(() => {}); break; } }
    const body = Buffer.concat(chunks).toString('utf8');
    const { title, text } = /html|xml/.test(type) ? extractText(body, max) : { title: url, text: body.slice(0, max) };
    const result = { ok: true, url, title, text };
    mem.set(key, { at: Date.now(), result });
    mark('fetch_url', true);
    return result;
  } catch (e) { mark('fetch_url', false, e.message); return { ok: false, url: String(raw).slice(0, 300), error: String(e.message).slice(0, 160) }; }
}

function status() { return { ...state, groundingAvailable: Date.now() >= state.groundingDownUntil, cacheEntries: mem.size, rateWindow: calls.length }; }
function clearCache() { mem.clear(); try { repo()?.searchCache.clear(); } catch { /* ignore */ } }
function _reset() { mem.clear(); calls = []; Object.assign(state, { groundingDownUntil: 0, lastProvider: null, lastError: null, lastAt: 0, providers: {} }); }

module.exports = { search, fetchUrl, assertPublicUrl, privateIp, extractText, parseDdg, parseRss, chainFor, status, clearCache, PROVIDERS, _reset };

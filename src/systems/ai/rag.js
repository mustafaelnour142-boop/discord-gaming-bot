'use strict';
/**
 * Retrieval (RAG): chunks of the bot docs, commands, systems config, live server info and the custom KB are stored in ai_chunks
 * with an optional Gemini embedding (256-d). search() is hybrid: BM25 keyword score (always available, Arabic-normalised)
 * + cosine similarity of the query embedding (when embeddings work). No external vector DB; everything is plain JS.
 * Re-index without a restart: on KB edits (dashboard), when settings.fnai.reindexAt is newer than the last build, and every 6 h.
 */
const crypto = require('node:crypto');
const settings = require('../../db/repositories/settings');
const logger = require('../../utils/logger');
const gemini = require('./gemini');
const kb = require('./kb');

const REFRESH_EVERY = 6 * 3600_000;
const MAX_CHUNKS = 1500;
const mem = new Map(); // guildId -> { builtAt, chunks: [{ id, source, ref, title, text, vec, tf, len }], df, avgLen }
const building = new Map(); // guildId -> Promise
const qCache = new Map(); // query -> vec

const repo = () => require('../../db/repositories').ai;
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

/** Pure: Arabic/Latin normalisation + tokens (drops diacritics/tatweel, unifies alef/yeh/teh marbuta, lowercases, removes short stop words). */
const STOP = new Set('the a an is are to of in on for and or how what who where when do does i you me my it this that be can with من في على عن الى إلى و او أو هل كيف وش ايش شو ما ماذا متى وين اين أين انا أنا انت أنت هو هي هذا هذه هذي ذا لي لك عند مع يا اللي الي der die das und ist wie was wo wer ich du ein eine zu im mit'.split(' '));
function normalizeText(s) {
  return String(s || '').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
}
function tokens(s) {
  return normalizeText(s).split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1 && !STOP.has(t)).map((t) => (t.length > 4 && t.startsWith('ال') ? t.slice(2) : t));
}
function cosine(a, b) { let s = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; }

function prepare(rows) {
  const chunks = rows.map((r) => {
    const tk = tokens(r.title + ' ' + r.text); const tf = new Map();
    for (const t of tk) tf.set(t, (tf.get(t) || 0) + 1);
    let vec = null; if (r.embedding) { try { vec = typeof r.embedding === 'string' ? JSON.parse(r.embedding) : r.embedding; } catch { vec = null; } }
    return { id: r.id, source: r.source, ref: r.ref, title: r.title, text: r.text, vec, tf, len: tk.length || 1 };
  });
  const df = new Map(); for (const c of chunks) for (const t of c.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avgLen = chunks.reduce((s, c) => s + c.len, 0) / (chunks.length || 1);
  return { chunks, df, avgLen };
}

function loadFromDb(guildId) {
  const rows = repo().chunks.list(guildId);
  const idx = { builtAt: Math.max(0, ...rows.map((r) => r.updated_at || 0)), ...prepare(rows) };
  mem.set(guildId, idx);
  return idx;
}

/** Store the chunks of one source, re-using embeddings of unchanged chunk texts; embeds the rest (best effort). */
async function storeSource(guildId, source, chunks, { embeddings = true } = {}) {
  const old = new Map(repo().chunks.list(guildId, source).map((r) => [r.hash, r.embedding]));
  const rows = chunks.slice(0, MAX_CHUNKS).map((c) => ({ ...c, hash: hash(c.title + '\n' + c.text), embedding: null }));
  for (const r of rows) { const e = old.get(r.hash); if (e) { try { r.embedding = JSON.parse(e); } catch { /* re-embed */ } } }
  const missing = rows.filter((r) => !r.embedding);
  let embedded = rows.length - missing.length; let error = null;
  if (embeddings && missing.length && gemini.hasKey()) {
    try {
      const vecs = await gemini.embed(missing.map((r) => r.title + '\n' + r.text), 'RETRIEVAL_DOCUMENT');
      missing.forEach((r, i) => { r.embedding = vecs[i]; }); embedded += missing.length;
    } catch (e) { error = e.message; logger.warn('[ai/rag] embeddings unavailable (' + String(e.message).slice(0, 80) + '), keyword search only for ' + source); try { repo().errors.add(guildId, 'embeddings', e.message); } catch { /* ignore */ } }
  }
  repo().chunks.replaceSource(guildId, source, rows);
  return { source, chunks: rows.length, embedded, error };
}

/** Full rebuild for a guild. guild/client optional: without them (dashboard-only process) only the KB + systems sources are rebuilt. */
async function indexGuild(guildId, { guild = null, client = null } = {}) {
  if (building.has(guildId)) return building.get(guildId);
  const job = (async () => {
    const cfg = settings.get(guildId).fnai || {};
    const embeddings = cfg.rag?.embeddings !== false;
    const results = [];
    results.push(await storeSource(guildId, 'kb', kb.toChunks(kb.kbDocs(guildId)), { embeddings }));
    results.push(await storeSource(guildId, 'systems', kb.toChunks(kb.systemsDocs(guildId, guild)), { embeddings }));
    if (client?.commands?.size) results.push(await storeSource(guildId, 'commands', kb.toChunks(kb.commandDocs(client.commands, guildId)), { embeddings }));
    if (guild) results.push(await storeSource(guildId, 'server', kb.toChunks(await kb.serverDocs(guild, client)), { embeddings }));
    const idx = loadFromDb(guildId); idx.builtAt = Date.now(); idx.full = Boolean(guild);
    logger.info('[ai/rag] indexed ' + guildId + ': ' + results.map((r) => r.source + '=' + r.chunks + '(' + r.embedded + ' emb)').join(' '));
    return results;
  })().finally(() => building.delete(guildId));
  building.set(guildId, job);
  return job;
}

/** Make sure the index is fresh enough; rebuilds when missing, stale (6 h) or when staff pressed re-index. Bounded wait. */
async function ensureFresh(guild, client, waitMs = 8_000) {
  const g = guild.id;
  const cfg = settings.get(g).fnai || {};
  let idx = mem.get(g) || loadFromDb(g);
  const stale = !idx.chunks.length || !idx.full || Date.now() - idx.builtAt > REFRESH_EVERY || (cfg.reindexAt || 0) > idx.builtAt;
  if (stale) {
    const job = indexGuild(g, { guild, client }).catch((e) => logger.warn('[ai/rag] index failed: ' + e.message));
    if (!idx.chunks.length || !idx.full) await Promise.race([job, new Promise((r) => setTimeout(r, waitMs))]);
    idx = mem.get(g) || idx;
  }
  return idx;
}

async function queryVec(q) {
  if (qCache.has(q)) return qCache.get(q);
  const [v] = await gemini.embed([q], 'RETRIEVAL_QUERY', 6_000);
  qCache.set(q, v); if (qCache.size > 300) qCache.delete(qCache.keys().next().value);
  return v;
}

/**
 * Hybrid search. Returns [{ source, ref, title, text, score, bm25, cos }] best first.
 * opts: { k, sources: ['kb','server',...], useEmbeddings }
 */
async function search(guildId, query, { k = 6, sources = null, useEmbeddings = true } = {}) {
  const idx = mem.get(guildId) || loadFromDb(guildId);
  let list = idx.chunks; if (sources) list = list.filter((c) => sources.includes(c.source));
  if (!list.length) return [];
  const qt = [...new Set(tokens(query))];
  const N = idx.chunks.length; const k1 = 1.4; const b = 0.75;
  const bm = list.map((c) => {
    let s = 0;
    for (const t of qt) {
      let f = c.tf.get(t) || 0;
      if (!f && t.length >= 4) for (const [w, n] of c.tf) { const sh = Math.min(w.length, t.length); if (sh >= 4 && sh / Math.max(w.length, t.length) >= 0.7 && (w.startsWith(t) || t.startsWith(w))) f += n * 0.6; }
      if (!f) continue;
      const idf = Math.log(1 + (N - (idx.df.get(t) || 0) + 0.5) / ((idx.df.get(t) || 0) + 0.5));
      s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * c.len / idx.avgLen));
    }
    return s;
  });
  const maxBm = Math.max(...bm, 0) || 1;
  let qv = null;
  if (useEmbeddings && gemini.hasKey() && list.some((c) => c.vec)) { try { qv = await queryVec(query); } catch (e) { logger.debug('[ai/rag] query embedding failed: ' + e.message); } }
  const scored = list.map((c, i) => {
    const bn = bm[i] / maxBm; const cs = qv && c.vec ? cosine(qv, c.vec) : null;
    const score = cs == null ? bn * 0.8 : 0.6 * Math.max(0, (cs - 0.45) / 0.4) + 0.4 * bn; // cosine of related texts is ~0.55-0.85 for this model
    return { source: c.source, ref: c.ref, title: c.title, text: c.text, score: Math.round(score * 1000) / 1000, bm25: Math.round(bm[i] * 100) / 100, cos: cs == null ? null : Math.round(cs * 1000) / 1000 };
  });
  return scored.filter((s) => s.score > 0.12).sort((a, b2) => b2.score - a.score).slice(0, k);
}

/** Compact text block for the prompt (trusted server knowledge). */
function contextBlock(hits, max = 3500) {
  let out = ''; for (const h of hits) { const piece = '[' + h.source + ' ' + h.ref + '] ' + h.text + '\n---\n'; if (out.length + piece.length > max) break; out += piece; }
  return out.trim();
}

function status(guildId) { const i = mem.get(guildId); return { loaded: Boolean(i), builtAt: i?.builtAt || 0, chunks: i?.chunks?.length || 0, embedded: i ? i.chunks.filter((c) => c.vec).length : 0, building: building.has(guildId) }; }
function _reset() { mem.clear(); building.clear(); qCache.clear(); }

module.exports = { tokens, normalizeText, cosine, prepare, indexGuild, ensureFresh, storeSource, search, contextBlock, status, loadFromDb, _reset };

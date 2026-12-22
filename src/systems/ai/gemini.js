'use strict';
/** Small Gemini REST helpers shared by the AI modules (the key goes in a header, never in a URL; errors never contain it). */
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const EMBED_MODEL = 'gemini-embedding-001';
const EMBED_DIM = 256;

const apiKey = () => (process.env.GEMINI_API_KEY || '').trim();
const hasKey = () => Boolean(apiKey());
// Optional second key for background/admin work (moderation classifier, admin assistant): separate quota,
// automatic fallback to the main key on 429. Never logged, header only like the main key.
const apiKey2 = () => (process.env.GEMINI_API_KEY_2 || '').trim();
const hasKey2 = () => Boolean(apiKey2());

class GeminiError extends Error { constructor(message, status) { super(message); this.status = status; } }

async function request(path, { method = 'POST', body, timeout = 20_000, key = 'key1' } = {}) {
  const k = key === 'key2' ? apiKey2() : apiKey();
  if (!k) throw new GeminiError(key === 'key2' ? 'GEMINI_API_KEY_2 missing' : 'GEMINI_API_KEY missing', 401);
  let res;
  try {
    res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-goog-api-key': k }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
  } catch (e) { throw new GeminiError('network/timeout: ' + e.message, 0); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new GeminiError(String(json?.error?.status || 'HTTP ' + res.status) + ': ' + String(json?.error?.message || '').slice(0, 160), res.status);
  return json;
}

/** texts → number[][] (L2-normalised, 256 dims). taskType: RETRIEVAL_DOCUMENT | RETRIEVAL_QUERY */
// Free tier: embedding requests are counted PER TEXT (~100/min) → batches of 80 with a pause between batches (index builds run in the background).
let batchPause = 61_000;
const setBatchPause = (ms) => { batchPause = ms; };
async function embed(texts, taskType = 'RETRIEVAL_DOCUMENT', timeout = 20_000) {
  const out = [];
  for (let i = 0; i < texts.length; i += 80) {
    if (i && batchPause) await new Promise((r) => setTimeout(r, batchPause));
    const batch = texts.slice(i, i + 80);
    const json = await request(EMBED_MODEL + ':batchEmbedContents', { body: { requests: batch.map((t) => ({ model: 'models/' + EMBED_MODEL, content: { parts: [{ text: String(t).slice(0, 6000) }] }, taskType, outputDimensionality: EMBED_DIM })) }, timeout });
    for (const e of json.embeddings || []) out.push(normalize(e.values || []));
  }
  if (out.length !== texts.length) throw new GeminiError('embedding count mismatch', 0);
  return out;
}
function normalize(v) { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return v.map((x) => Math.round((x / n) * 10000) / 10000); }

let modelsCache = { at: 0, list: [] };
/** Text models this key can use (generateContent), cached 10 min. */
async function listModels() {
  if (Date.now() - modelsCache.at < 600_000 && modelsCache.list.length) return modelsCache.list;
  const json = await request('?pageSize=200', { method: 'GET' }).catch(async (e) => { if (e.status === 404) return request('', { method: 'GET' }); throw e; });
  const list = (json.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, '')).filter((n) => /gemini/.test(n) && !/(tts|image|audio|live|embedding|omni)/.test(n));
  modelsCache = { at: Date.now(), list };
  return list;
}

module.exports = { BASE, EMBED_MODEL, EMBED_DIM, apiKey, hasKey, apiKey2, hasKey2, request, embed, setBatchPause, normalize, listModels, GeminiError };

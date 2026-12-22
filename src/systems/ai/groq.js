'use strict';
/**
 * Groq client (OpenAI-compatible, free tier): the FAST first classifier for AI moderation.
 * Gemini stays the main brain (chat assistant, admin assistant, borderline moderation cases);
 * Groq only judges suspicious messages quickly, in any language. Optional: without
 * GROQ_API_KEY everything falls back to the previous Gemini/prefilter path.
 * The key goes in the Authorization header only and never appears in errors or logs.
 */
const modclassify = require('./modclassify');

const BASE = 'https://api.groq.com/openai/v1/chat/completions';
// Open-weight models with good Arabic/multilingual coverage, fastest useful first.
// GROQ_MODEL overrides the head of the chain.
const CHAIN = ['llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'llama-3.1-8b-instant'];
const downUntil = new Map(); // model -> ms (quota/outage cooldown, same idea as modclassify)

const apiKey = () => (process.env.GROQ_API_KEY || '').trim();
const hasKey = () => Boolean(apiKey());

class GroqError extends Error { constructor(message, status) { super(message); this.status = status; } }

/** One chat completion. Returns { text, model, tokens }. Throws GroqError. */
async function chat(messages, { model, timeout = 8_000, maxTokens = 400, jsonMode = true, temperature = 0 } = {}) {
  const k = apiKey();
  if (!k) throw new GroqError('GROQ_API_KEY missing', 401);
  let res;
  try {
    res = await fetch(BASE, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + k },
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, ...(jsonMode ? { response_format: { type: 'json_object' } } : {}) }),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) { throw new GroqError('network/timeout: ' + e.message, 0); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new GroqError(String(json?.error?.code || 'HTTP ' + res.status) + ': ' + String(json?.error?.message || '').slice(0, 160), res.status);
  const text = json?.choices?.[0]?.message?.content || '';
  if (!text) throw new GroqError('empty verdict', 0);
  return { text, model, tokens: json.usage?.total_tokens || 0 };
}

/**
 * Classify one suspicious message with Groq (same prompt/verdict shape as Gemini's modclassify,
 * so thresholds, escalation and reports work unchanged). Returns { ...verdict, model, provider:'groq' }.
 * Throws GroqError when every model failed (caller falls back to Gemini, then the prefilter).
 */
async function classify({ content, context = [], rules = '', examples = [], timeout = 8_000, model = null }) {
  if (!hasKey()) throw new GroqError('GROQ_API_KEY missing', 401);
  const preferred = (model || process.env.GROQ_MODEL || '').trim(); // dashboard model (aiProviders.groq.model) wins over env
  const chain = [...new Set([preferred, ...CHAIN].filter(Boolean))];
  const now = Date.now();
  const order = [...chain.filter((m) => (downUntil.get(m) || 0) <= now), ...chain.filter((m) => (downUntil.get(m) || 0) > now)];
  const messages = [
    { role: 'system', content: modclassify.systemText(rules, examples) + '\nReply with ONE JSON object only, keys: violation (boolean), category, severity, confidence (0..1), rule_ref, reason_ar.' },
    { role: 'user', content: modclassify.userText(content, context) },
  ];
  let last;
  for (const m of order.slice(0, 3)) {
    try {
      const { text, tokens } = await chat(messages, { model: m, timeout });
      const v = modclassify.parseVerdict(text);
      return { ...v, model: 'groq:' + m, provider: 'groq', tokens };
    } catch (e) {
      last = e;
      if (e instanceof SyntaxError || /bad verdict/.test(e.message)) { last = new GroqError('unparseable verdict from ' + m, 0); continue; }
      if ([400, 404, 429, 500, 503, 0].includes(e.status)) { downUntil.set(m, Date.now() + (e.status === 404 || e.status === 400 ? 6 * 3600_000 : e.status === 429 ? 10 * 60_000 : 60_000)); continue; }
      throw e;
    }
  }
  throw last || new GroqError('no model', 0);
}

function _reset() { downUntil.clear(); }

module.exports = { BASE, CHAIN, apiKey, hasKey, chat, classify, GroqError, _reset };

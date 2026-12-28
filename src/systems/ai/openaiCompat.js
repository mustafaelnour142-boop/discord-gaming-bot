'use strict';
/**
 * Extra free-tier AI providers, all OpenAI-compatible chat-completions APIs.
 * They join the AI team (team.js) as extra members: chat / classify / summarize /
 * translate, with handoff to a teammate on failure or quota. Each one is optional —
 * without its key in the host env it simply never runs. Keys go in the Authorization
 * header only and never appear in errors or logs.
 *   openrouter  = OPENROUTER_API_KEY   (free :free models)
 *   mistral     = MISTRAL_API_KEY      (La Plateforme free tier)
 *   cerebras    = CEREBRAS_API_KEY     (very fast inference)
 *   sambanova   = SAMBANOVA_API_KEY    (fast Llama hosting)
 *   huggingface = HF_API_KEY           (Inference Providers router; HUGGINGFACE_API_KEY also accepted)
 */
const modclassify = require('./modclassify');

const PROVIDERS = {
  openrouter: {
    env: 'OPENROUTER_API_KEY',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    // Dec 2026: hard-coded :free ids keep disappearing (llama-3.3-70b-instruct:free 404s);
    // the openrouter/free router always picks a currently-available free model.
    chain: ['openrouter/free', 'deepseek/deepseek-chat-v3.1:free', 'qwen/qwen3-235b-a22b:free'],
    headers: { 'x-title': 'NEXORA Discord Bot' },
  },
  mistral: {
    env: 'MISTRAL_API_KEY',
    url: 'https://api.mistral.ai/v1/chat/completions',
    // Free-callable open models first: mistral-small/medium return 429 (limit 0) or 402 on a free key.
    chain: ['ministral-8b-latest', 'open-mistral-nemo', 'ministral-14b-latest'],
  },
  cerebras: {
    env: 'CEREBRAS_API_KEY',
    url: 'https://api.cerebras.ai/v1/chat/completions',
    // Dec 2026: llama-3.3-70b / llama3.1-8b / qwen-3-32b deprecated; production is gpt-oss + qwen-3.8.
    chain: ['gpt-oss-120b', 'qwen-3.8-27b'],
  },
  sambanova: {
    env: 'SAMBANOVA_API_KEY',
    url: 'https://api.sambanova.ai/v1/chat/completions',
    // Dec 2026: all three old ids were removed from SambaCloud; only these four models remain.
    chain: ['MiniMax-M3.1-Flash', 'gpt-oss-120b', 'gemma-4-31B-it'],
  },
  huggingface: {
    env: 'HF_API_KEY',
    envAlt: 'HUGGINGFACE_API_KEY',
    url: 'https://router.huggingface.co/v1/chat/completions',
    // :cheapest lets the router pick a served backend; bare ids 404 when no provider serves them.
    chain: ['meta-llama/Llama-3.3-70B-Instruct:cheapest', 'Qwen/Qwen2.5-72B-Instruct:cheapest', 'mistralai/Mistral-Small-24B-Instruct-2501:cheapest'],
  },
};
const IDS = Object.keys(PROVIDERS);
const downUntil = new Map(); // provider:model -> ms (quota/outage cooldown, same idea as groq.js)

const apiKey = (id) => {
  const p = PROVIDERS[id];
  if (!p) return '';
  return (process.env[p.env] || (p.envAlt ? process.env[p.envAlt] : '') || '').trim();
};
const hasKey = (id) => Boolean(apiKey(id));

class CompatError extends Error { constructor(message, status) { super(message); this.status = status; } }

/** One chat completion on one model. Returns { text, model, tokens }. Throws CompatError. */
async function chatOnce(id, messages, { model, timeout = 12_000, maxTokens = 600, jsonMode = false, temperature = 0.4 } = {}) {
  const p = PROVIDERS[id];
  if (!p) throw new CompatError('unknown provider ' + id, 400);
  const k = apiKey(id);
  if (!k) throw new CompatError(p.env + ' missing', 401);
  let res;
  try {
    res = await fetch(p.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + k, ...(p.headers || {}) },
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, ...(jsonMode ? { response_format: { type: 'json_object' } } : {}) }),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) { throw new CompatError('network/timeout: ' + e.message, 0); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new CompatError(String(json?.error?.code || json?.error?.type || 'HTTP ' + res.status) + ': ' + String(json?.error?.message || '').slice(0, 160), res.status);
  const text = json?.choices?.[0]?.message?.content || '';
  if (!text) throw new CompatError('empty reply', 0);
  return { text, model, tokens: json.usage?.total_tokens || 0 };
}

/**
 * Chat with the provider's model chain: dashboard model first, then built-in chain,
 * skipping models in cooldown. Throws when every model failed (teammate takes over).
 */
async function chat(id, messages, opts = {}) {
  const p = PROVIDERS[id];
  if (!p) throw new CompatError('unknown provider ' + id, 400);
  if (!hasKey(id)) throw new CompatError(p.env + ' missing', 401);
  const preferred = (opts.model || process.env[id.toUpperCase() + '_MODEL'] || '').trim();
  const chain = [...new Set([preferred, ...p.chain].filter(Boolean))];
  const now = Date.now();
  const order = [...chain.filter((m) => (downUntil.get(id + ':' + m) || 0) <= now), ...chain.filter((m) => (downUntil.get(id + ':' + m) || 0) > now)];
  let last;
  for (const m of order.slice(0, 3)) {
    try {
      const out = await chatOnce(id, messages, { ...opts, model: m });
      return { ...out, provider: id };
    } catch (e) {
      last = e;
      if ([400, 402, 404, 422, 429, 500, 502, 503, 0].includes(e.status)) {
        downUntil.set(id + ':' + m, Date.now() + (e.status === 404 || e.status === 400 || e.status === 422 ? 6 * 3600_000 : e.status === 429 ? 10 * 60_000 : 60_000));
        continue;
      }
      throw e; // 401/403: key problem, no point trying other models
    }
  }
  throw last || new CompatError('no model', 0);
}

/** Insult classification with the same verdict shape as Groq/Gemini (aimod thresholds unchanged). */
async function classify(id, { content, context = [], rules = '', examples = [], timeout = 10_000, model = null }) {
  const messages = [
    { role: 'system', content: modclassify.systemText(rules, examples) + '\nReply with ONE JSON object only, keys: violation (boolean), category, severity, confidence (0..1), rule_ref, reason_ar.' },
    { role: 'user', content: modclassify.userText(content, context) },
  ];
  let last;
  for (let i = 0; i < 2; i++) {
    try {
      const { text, model: used, tokens } = await chat(id, messages, { model, timeout, maxTokens: 400, jsonMode: true, temperature: 0 });
      const v = modclassify.parseVerdict(text);
      return { ...v, model: id + ':' + used, provider: id, tokens };
    } catch (e) {
      last = e;
      if (e instanceof SyntaxError || /bad verdict/.test(e.message)) { last = new CompatError('unparseable verdict from ' + id, 0); continue; }
      throw e;
    }
  }
  throw last;
}

function _reset() { downUntil.clear(); }

module.exports = { PROVIDERS, IDS, apiKey, hasKey, chat, chatOnce, classify, CompatError, _reset };

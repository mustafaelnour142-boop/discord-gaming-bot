'use strict';
/**
 * Extra free-tier AI providers, all OpenAI-compatible chat-completions APIs.
 * They join the AI team (team.js) as extra members: chat / classify / summarize /
 * translate, with handoff to a teammate on failure or quota. Each one is optional —
 * without its key in the host env it simply never runs. Keys go in the Authorization
 * header only and never appear in errors or logs.
 *   openrouter  = OPENROUTER_API_KEY   (free :free models, 50/day without credits)
 *   mistral     = keyless              (Mistral Small hosted free by OVHcloud AI Endpoints, EU;
 *                                        Mistral's own API stopped including free access Nov 2026)
 *   ovhcloud    = keyless              (OVHcloud AI Endpoints anonymous tier, 2 req/min/IP/model;
 *                                        replaces Cerebras, whose trial now needs a payment method)
 *   sambanova   = SAMBANOVA_API_KEY    (free tier only while NO payment method is linked:
 *                                        gpt-oss-120b + gemma-4-31B-it, 20 req/day each)
 *   kilo        = keyless              (Kilo Gateway free models; replaces Hugging Face, whose
 *                                        free inference credits ended Oct/Nov 2026. Optional
 *                                        KILO_API_KEY raises limits. Free prompts may be logged/
 *                                        used for improvement upstream — quiz/general only,
 *                                        never moderation second opinions on member content)
 */
const modclassify = require('./modclassify');

const PROVIDERS = {
  openrouter: {
    env: 'OPENROUTER_API_KEY',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    // Dec 2026: hard-coded :free ids keep disappearing (deepseek/qwen :free ids 404 now).
    // Current free ids first (GLM-5.3 free endpoint does not train), router as backstop.
    // A 404 here can also be the account privacy setting blocking free endpoints.
    chain: ['z-ai/glm-5.3:free', 'openrouter/free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemma-4-31b-it:free', 'prime-intellect/intellect-4:free'],
    headers: { 'x-title': 'NEXORA Discord Bot' },
  },
  mistral: {
    keyless: true, // no key at all: OVHcloud anonymous tier (EU-hosted, data not used for training)
    url: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
    // The actual Mistral model, hosted free by OVHcloud; fallbacks are other OVH models
    // (each model has its own 2 req/min anonymous allowance).
    chain: ['Mistral-Small-3.2-24B-Instruct-2506', 'Qwen3.5-9B', 'Olala-v1.0-translate'],
  },
  ovhcloud: {
    keyless: true, // OVHcloud AI Endpoints anonymous tier, no account/card
    url: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
    // Fast summarizer on OVHcloud's free anonymous tier (per-model 2 req/min).
    chain: ['gpt-oss-20b', 'Olala-v1.0-summarise', 'Qwen3.5-9B'],
  },
  sambanova: {
    env: 'SAMBANOVA_API_KEY',
    url: 'https://api.sambanova.ai/v1/chat/completions',
    // Free tier (no payment method linked) covers ONLY these two models, 20 req/day each.
    // MiniMax-M3.1-Flash etc. are paid-tier and return 402 on a free account — never list them.
    chain: ['gpt-oss-120b', 'gemma-4-31B-it'],
  },
  kilo: {
    keyless: true, env: 'KILO_API_KEY', // optional key raises limits; anonymous free use needs none
    url: 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
    // Current Kilo free models (Dec 2026); kilo-auto/free rotates whatever is free now.
    chain: ['nvidia/nemotron-3.5-lightning:free', 'kilo-auto/free', 'particle-ai/particle-1:free', 'upstage/solar-mini-4-5-free'],
  },
};
const IDS = Object.keys(PROVIDERS);
const downUntil = new Map(); // provider:model -> ms (quota/outage cooldown, same idea as groq.js)

const apiKey = (id) => {
  const p = PROVIDERS[id];
  if (!p) return '';
  return (process.env[p.env] || (p.envAlt ? process.env[p.envAlt] : '') || '').trim();
};
const hasKey = (id) => (Boolean(PROVIDERS[id]?.keyless) && process.env.NEXORA_KEYLESS_AI !== 'off') || Boolean(apiKey(id)); // keyless free routes always available (off switch is for tests)

class CompatError extends Error { constructor(message, status) { super(message); this.status = status; } }

/** One chat completion on one model. Returns { text, model, tokens }. Throws CompatError. */
async function chatOnce(id, messages, { model, timeout = 12_000, maxTokens = 600, jsonMode = false, temperature = 0.4 } = {}) {
  const p = PROVIDERS[id];
  if (!p) throw new CompatError('unknown provider ' + id, 400);
  const k = apiKey(id);
  if (!k && !p.keyless) throw new CompatError(p.env + ' missing', 401);
  let res;
  try {
    res = await fetch(p.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(k ? { authorization: 'Bearer ' + k } : {}), ...(p.headers || {}) }, // keyless routes reject fake keys (Kilo 401)
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, ...(jsonMode ? { response_format: { type: 'json_object' } } : {}) }),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) { throw new CompatError('network/timeout: ' + e.message, 0); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok && res.status === 400 && jsonMode) return chatOnce(id, messages, { model, timeout, maxTokens, temperature, jsonMode: false });
  if (!res.ok) throw new CompatError(String(json?.error?.code || json?.error?.type || 'HTTP ' + res.status) + ': ' + String(json?.error?.message || '').slice(0, 160), res.status);
  const raw = json?.choices?.[0]?.message?.content;
  const text = Array.isArray(raw) ? raw.map((part) => part?.text || '').join('') : (raw || '');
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
  for (const m of order.slice(0, 5)) { // try the whole free chain before handing to a teammate
    try {
      const out = await chatOnce(id, messages, { ...opts, model: m });
      return { ...out, provider: id };
    } catch (e) {
      last = e;
      if ([400, 402, 404, 422, 429, 500, 502, 503, 0].includes(e.status)) {
        downUntil.set(id + ':' + m, Date.now() + (e.status === 404 || e.status === 400 || e.status === 422 ? 6 * 3600_000 : e.status === 429 ? 90_000 : 60_000)); // 429 on free tiers is a per-minute window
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

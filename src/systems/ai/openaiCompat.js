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

const KILO_URL = 'https://ai-gateway.kilo.ai/api/v1/chat/completions';
const PROVIDERS = {
  openrouter: {
    env: 'OPENROUTER_API_KEY',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    // Dec 2026: hard-coded :free ids keep disappearing, and the surviving ones are
    // upstream-rate-limited (429) when the whole team asks at once — so the chain is
    // LONG (every current free id, verified against /models 2026-12-28), the router
    // sits mid-chain, and a keyless Kilo-gateway route backs it up (see fallback).
    // A 404 here can also be the account privacy setting blocking free endpoints.
    chain: ['z-ai/glm-5.3:free', 'google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3.5-lightning:free', 'recursive/flint-v1.1:free', 'openrouter/free',
      'nvidia/nemotron-3-ultra-550b-a55b:free', 'liquid/lfm-3-1.7b:free'],
    headers: { 'x-title': 'NEXORA Discord Bot' },
    // Same free models through Kilo's keyless gateway (different quota pool) when
    // OpenRouter itself 429s. Distinct models per member so fallbacks never collide.
    fallback: { url: KILO_URL, keyless: true, delayMs: 6_000,
      chain: ['prime-intellect/intellect-4:free', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'] },
  },
  mistral: {
    keyless: true, // no key at all: OVHcloud anonymous tier (EU-hosted, data not used for training)
    url: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
    // The actual Mistral model, hosted free by OVHcloud; fallbacks are other OVH models
    // (each model has its own 2 req/min anonymous allowance). Olala-v1.0-translate is
    // NOT a chat model — it 400s without source_language/target_language fields, which
    // masked the real 429s in the team room; never list it here. Qwen3.5-9B belongs to
    // ovhcloud's chain (shared models = shared allowance = both members 429 together).
    chain: ['Mistral-Small-3.2-24B-Instruct-2506', 'Meta-Llama-3_3-70B-Instruct', 'gemma-4-26b-a4b', 'Qwen3.6-27B'],
    fallback: { url: KILO_URL, keyless: true, delayMs: 2_000,
      chain: ['upstage/solar-mini-4-5-free', 'liquid/lfm-3-1.7b:free'] },
  },
  ovhcloud: {
    keyless: true, // OVHcloud AI Endpoints anonymous tier, no account/card
    url: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
    // Fast summarizer on OVHcloud's free anonymous tier (per-model 2 req/min, and the
    // shared anonymous pool 429s under parallel team questions). Olala-summarise goes
    // FIRST: it answered live while gpt-oss-20b/Qwen were already rate-limited.
    chain: ['Olala-v1.0-summarise', 'gpt-oss-20b', 'Qwen3.5-9B', 'DeepSeek-V4.1-Flash-1017'],
    fallback: { url: KILO_URL, keyless: true, delayMs: 0,
      chain: ['nvidia/nemotron-3.5-super-vl:free', 'kilo-auto/free'] },
  },
  sambanova: {
    env: 'SAMBANOVA_API_KEY',
    url: 'https://api.sambanova.ai/v1/chat/completions',
    // Free tier (no payment method linked) covers ONLY these two models, 20 req/day each.
    // MiniMax-M3.1-Flash etc. are paid-tier and return 402 on a free account — never list them.
    // Live Dec 2026 both models 402 anyway (free allowance not applied to the account),
    // so a keyless Kilo-gateway route keeps the analyst answering with no card/new key.
    chain: ['gpt-oss-120b', 'gemma-4-31B-it'],
    fallback: { url: KILO_URL, keyless: true, delayMs: 4_000,
      chain: ['recursive/flint-v1.1:free', 'reflection/beam-contributor'] },
  },
  kilo: {
    keyless: true, env: 'KILO_API_KEY', // optional key raises limits; anonymous free use needs none
    url: KILO_URL,
    // Current Kilo free models (Dec 2026), content-first: reasoning-heavy ids that burn
    // max_tokens thinking and return empty content (nemotron-lightning) and the
    // upstream-rate-limited particle-1 go last / not at all.
    chain: ['upstage/solar-mini-4-5-free', 'kilo-auto/free', 'nvidia/nemotron-3.5-super-vl:free',
      'recursive/flint-v1.1:free', 'liquid/lfm-3-1.7b:free', 'reflection/beam-contributor'],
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

const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
// OVHcloud's anonymous tier is per-IP: ovhcloud + mistral firing in parallel (team
// room asks everyone at once) 429 each other. Serialize calls per keyless host.
const hostQueues = new Map();
function serialized(host, fn) {
  const prev = hostQueues.get(host) || Promise.resolve();
  const run = prev.then(fn, fn);
  hostQueues.set(host, run.catch(() => {}));
  return run;
}

/** One chat completion on one model/route. Returns { text, model, tokens }. Throws CompatError. */
async function chatOnce(id, messages, { model, timeout = 12_000, maxTokens = 600, jsonMode = false, temperature = 0.4, route = null } = {}) {
  const p = PROVIDERS[id];
  if (!p) throw new CompatError('unknown provider ' + id, 400);
  const r = route || p;
  const k = r.keyless ? '' : apiKey(id);
  if (!k && !r.keyless) throw new CompatError(p.env + ' missing', 401);
  const attempt = async (jsonFlag = jsonMode) => {
    let res;
    try {
      res = await fetch(r.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(k ? { authorization: 'Bearer ' + k } : {}), ...(r.headers || {}) }, // keyless routes reject fake keys (Kilo 401)
        body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, ...(jsonFlag ? { response_format: { type: 'json_object' } } : {}) }),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (e) { throw new CompatError('network/timeout: ' + e.message, 0); }
    const json = await res.json().catch(() => ({}));
    if (!res.ok && res.status === 400 && jsonFlag) return attempt(false); // inside the host queue: never re-queue (deadlock)
    if (!res.ok) throw new CompatError(String(json?.error?.code || json?.error?.type || json?.message || 'HTTP ' + res.status) + ': ' + String(json?.error?.message || json?.message || '').slice(0, 160), res.status);
    const raw = json?.choices?.[0]?.message?.content;
    const text = Array.isArray(raw) ? raw.map((part) => part?.text || '').join('') : (raw || '');
    if (!text) throw new CompatError('empty reply', 0);
    return { text, model, tokens: json.usage?.total_tokens || 0 };
  };
  return r.keyless && r.url.includes('ovh.net') ? serialized('ovh', attempt) : attempt();
}

/**
 * Chat with the provider's model chain: dashboard model first, then built-in chain,
 * skipping models in cooldown, then the member's keyless backup route (Kilo gateway,
 * distinct models per member) when the primary route is rate-limited (429), wants
 * payment (402) or its models vanished (404/400). opts.freeFallback=false disables the
 * backup (moderation classify: Kilo free prompts may be logged upstream, never there).
 * opts.retry429 waits out one per-minute window and retries everything once (team room).
 * Throws when every route failed (teammate takes over) with the most informative error:
 * a real 429/402 is never masked by a later model's 400.
 */
async function chat(id, messages, opts = {}) {
  const p = PROVIDERS[id];
  if (!p) throw new CompatError('unknown provider ' + id, 400);
  if (!hasKey(id)) throw new CompatError(p.env + ' missing', 401);
  const preferred = (opts.model || process.env[id.toUpperCase() + '_MODEL'] || '').trim();
  const routes = [{ route: p, chain: [...new Set([preferred, ...p.chain].filter(Boolean))] }];
  if (p.fallback && opts.freeFallback !== false && process.env.NEXORA_KEYLESS_AI !== 'off') {
    routes.push({ route: p.fallback, chain: p.fallback.chain, delayMs: opts.fallbackDelayMs ?? p.fallback.delayMs ?? 0 });
  }
  const rank = (e) => ([429, 402].includes(e?.status) ? 2 : [404, 503, 502, 500, 0].includes(e?.status) ? 1 : 0);
  let best;
  for (let round = 0; round < 2; round++) {
    for (const { route, chain, delayMs } of routes) {
      if (delayMs && round === 0) await sleep(delayMs); // stagger backup calls so members don't collide on the gateway
      const now = Date.now();
      const order = [...chain.filter((m) => (downUntil.get(id + ':' + m) || 0) <= now),
        ...chain.filter((m) => (downUntil.get(id + ':' + m) || 0) > now)];
      for (const m of order.slice(0, 8)) { // try the whole free chain before handing to a teammate
        try {
          const out = await chatOnce(id, messages, { ...opts, model: m, route });
          return { ...out, provider: id, viaFallback: route !== p };
        } catch (e) {
          if (!best || rank(e) > rank(best)) best = e;
          if ([400, 402, 404, 422, 429, 500, 502, 503, 0].includes(e.status)) {
            downUntil.set(id + ':' + m, Date.now() + (e.status === 404 || e.status === 400 || e.status === 422 ? 6 * 3600_000 : e.status === 429 ? 90_000 : 60_000)); // 429 on free tiers is a per-minute window
            continue;
          }
          if (route === p && routes.length > 1) break; // 401/403 on primary: backup route may still answer
          throw e; // key problem with no backup: no point trying other models
        }
      }
    }
    if (!(opts.retry429 && best?.status === 429 && round === 0)) break;
    await sleep(opts.retryDelayMs ?? 15_000); // wait out the per-minute window, then one more round
  }
  throw best || new CompatError('no model', 0);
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
      // freeFallback off: backup gateway prompts may be logged upstream — member
      // moderation content never goes there; a teammate/Gemini takes over instead.
      const { text, model: used, tokens } = await chat(id, messages, { model, timeout, maxTokens: 400, jsonMode: true, temperature: 0, freeFallback: false });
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

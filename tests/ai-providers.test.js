'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const providers = require('../src/systems/ai/providers');
const { sanitizeProviders } = require('../src/dashboard/aiRoutes');

test('providers: order normalization keeps a valid permutation', () => {
  assert.deepEqual(providers.normalizeOrder(['gemini', 'gemini', 'nope']), ['gemini', 'groq', 'gemini2', 'cerebras', 'sambanova', 'openrouter', 'mistral', 'huggingface']);
  assert.deepEqual(providers.normalizeOrder(null), providers.DEFAULT_ORDER);
  assert.deepEqual(providers.ordered({ aiProviders: { fallbackOrder: ['gemini2', 'gemini', 'groq'] } }, ['gemini', 'gemini2']), ['gemini2', 'gemini']);
});

test('providers: status shows keySet booleans only, never key values', () => {
  const prev = { ...process.env };
  process.env.GEMINI_API_KEY = 'secret-main-value';
  process.env.GEMINI_API_KEY_2 = 'secret-second-value';
  process.env.GROQ_API_KEY = 'secret-groq-value';
  try {
    const st = providers.status({}, '111111111111111111');
    const json = JSON.stringify(st);
    assert.ok(!json.includes('secret-'), 'no key value leaks into dashboard status');
    assert.deepEqual(st.providers.map((p) => [p.id, p.keySet, p.enabled]).slice(0, 3), [
      ['gemini', true, true], ['gemini2', true, true], ['groq', true, true],
    ]);
    assert.equal(st.providers.length, 8, 'three originals + five extra teammates');
    assert.deepEqual(st.providers.map((p) => p.task).slice(0, 3), ['main-assistant', 'admin-assistant', 'insult-moderation']);
  } finally {
    for (const k of ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GROQ_API_KEY']) {
      if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k];
    }
  }
});

test('providers: disabled / keyless / daily cap block use, fallback can proceed', () => {
  providers._reset();
  const prev = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'fake';
  try {
    const g = '222222222222222222';
    const capped = { aiProviders: { groq: { enabled: true, dailyCap: 2 } } };
    assert.equal(providers.tryUse(capped, 'groq', g), true);
    assert.equal(providers.tryUse(capped, 'groq', g), true);
    assert.equal(providers.tryUse(capped, 'groq', g), false, 'third call hits the local daily cap');
    assert.equal(providers.blockedReason(capped, 'groq', g), 'cap');
    assert.equal(providers.tryUse({ aiProviders: { groq: { enabled: false } } }, 'groq', g), false, 'disabled in dashboard');
    delete process.env.GROQ_API_KEY;
    assert.equal(providers.blockedReason({}, 'groq', g), 'nokey');
  } finally {
    if (prev === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = prev;
    providers._reset();
  }
});

test('dashboard sanitizeProviders: validates, clamps, rejects key values and bad order', () => {
  const out = sanitizeProviders({
    gemini: { enabled: false, model: 'gemini-3.6-flash', dailyCap: 500 },
    groq: { model: 'qwen/qwen3-32b', dailyCap: -5 },
    gemini2: { model: '' },
    fallbackOrder: ['gemini', 'groq'],
  });
  assert.deepEqual(out.gemini, { enabled: false, model: 'gemini-3.6-flash', dailyCap: 500 });
  assert.equal(out.groq.dailyCap, 0);
  assert.equal(out.gemini2.model, null);
  assert.deepEqual(out.fallbackOrder, ['gemini', 'groq', 'gemini2', 'cerebras', 'sambanova', 'openrouter', 'mistral', 'huggingface']);
  assert.throws(() => sanitizeProviders({ fallbackOrder: ['openai'] }), /ترتيب/);
  assert.throws(() => sanitizeProviders({ gemini: { model: 'bad model!' } }), /نموذج/);
  const withKey = sanitizeProviders({ gemini: { apiKey: 'should-be-ignored' } });
  assert.ok(!JSON.stringify(withKey).includes('should-be-ignored'), 'key values are never accepted/stored');
});

test('aimod classifySmart respects provider toggles and fallback order', async () => {
  const aimod = require('../src/systems/aimod');
  const prevFetch = global.fetch;
  const prev = { g: process.env.GEMINI_API_KEY, g2: process.env.GEMINI_API_KEY_2, q: process.env.GROQ_API_KEY };
  process.env.GEMINI_API_KEY = 'fake'; process.env.GEMINI_API_KEY_2 = 'fake2'; process.env.GROQ_API_KEY = 'fakeq';
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    const verdict = { violation: true, category: 'insult', severity: 'medium', confidence: 0.97, rule_ref: 'الاحترام', reason_ar: 'إهانة' };
    if (String(url).includes('groq.com')) {
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(verdict) } }], usage: { total_tokens: 10 } }) };
    }
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(verdict) }] } }], usageMetadata: {} }) };
  };
  try {
    providers._reset();
    // Groq disabled in the dashboard → Gemini judges, Groq is never called.
    calls.length = 0;
    const v1 = await aimod.classifySmart({
      cfg: { groq: true }, content: 'x', context: [], rules: '', examples: [],
      guildId: '333333333333333333',
      settingsObj: { aiProviders: { groq: { enabled: false }, fallbackOrder: ['groq', 'gemini2', 'gemini'] } },
    });
    assert.equal(v1.provider, 'gemini');
    assert.ok(!calls.some((u) => u.includes('groq.com')), 'disabled Groq not called');

    // Admin moved Gemini first → Gemini judges before Groq.
    calls.length = 0;
    const v2 = await aimod.classifySmart({
      cfg: { groq: true }, content: 'x', context: [], rules: '', examples: [],
      guildId: '333333333333333333',
      settingsObj: { aiProviders: { fallbackOrder: ['gemini', 'gemini2', 'groq'] } },
    });
    assert.equal(v2.provider, 'gemini');
    assert.ok(!calls.some((u) => u.includes('groq.com')));

    // Default order → Groq first, confident verdict needs no Gemini confirmation.
    calls.length = 0;
    const v3 = await aimod.classifySmart({
      cfg: { groq: true }, content: 'x', context: [], rules: '', examples: [],
      guildId: '333333333333333333', settingsObj: {},
    });
    assert.equal(v3.provider, 'groq');
    assert.equal(calls.length, 1);
  } finally {
    global.fetch = prevFetch;
    for (const [k, v] of [['GEMINI_API_KEY', prev.g], ['GEMINI_API_KEY_2', prev.g2], ['GROQ_API_KEY', prev.q]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    providers._reset();
  }
});

test('gemini key fallback: second key 429 (quota) → main key answers', async () => {
  const modclassify = require('../src/systems/ai/modclassify');
  const prevFetch = global.fetch;
  const prev = { g: process.env.GEMINI_API_KEY, g2: process.env.GEMINI_API_KEY_2 };
  process.env.GEMINI_API_KEY = 'main-key-value';
  process.env.GEMINI_API_KEY_2 = 'second-key-value';
  const seenKeys = [];
  global.fetch = async (url, opts) => {
    const key = opts.headers['x-goog-api-key'];
    seenKeys.push(key);
    if (key === 'second-key-value') {
      return { ok: false, status: 429, json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ violation: false, category: 'none', severity: 'low', confidence: 0.1, reason_ar: 'سليم' }) }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } }) };
  };
  try {
    modclassify._reset();
    const v = await modclassify.classify({ content: 'gg nice game' });
    assert.equal(v.violation, false);
    assert.deepEqual(seenKeys, ['second-key-value', 'main-key-value'], 'quota on key2 falls back to main key');
  } finally {
    global.fetch = prevFetch;
    for (const [k, val] of [['GEMINI_API_KEY', prev.g], ['GEMINI_API_KEY_2', prev.g2]]) {
      if (val === undefined) delete process.env[k]; else process.env[k] = val;
    }
    modclassify._reset();
  }
});

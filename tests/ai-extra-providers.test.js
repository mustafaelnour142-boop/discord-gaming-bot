'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const compat = require('../src/systems/ai/openaiCompat');
const providers = require('../src/systems/ai/providers');
const team = require('../src/systems/ai/team');
const { sanitizeProviders } = require('../src/dashboard/aiRoutes');

const EXTRA = ['openrouter', 'mistral', 'cerebras', 'sambanova', 'huggingface'];
const ENV = { openrouter: 'OPENROUTER_API_KEY', mistral: 'MISTRAL_API_KEY', cerebras: 'CEREBRAS_API_KEY', sambanova: 'SAMBANOVA_API_KEY', huggingface: 'HF_API_KEY' };

function withEnv(vars, fn) {
  const prev = {};
  for (const k of [...Object.values(ENV), 'HUGGINGFACE_API_KEY', 'GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GROQ_API_KEY']) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k];
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    providers._reset(); compat._reset(); team._reset();
  });
}

test('extra providers: registered in providers + team, keyless = blocked, brief knows everyone', async () => {
  await withEnv({}, () => {
    for (const id of EXTRA) {
      assert.ok(providers.IDS.includes(id), id + ' in providers');
      assert.ok(team.MEMBERS[id], id + ' in team');
      assert.equal(providers.KEY_ENV[id], ENV[id]);
      assert.equal(providers.blockedReason({}, id, '111'), 'nokey', id + ' off without key');
    }
    const brief = team.teamBrief('openrouter');
    for (const name of ['Gemini', 'مساعد الإدارة', 'Groq', 'Cerebras', 'SambaNova', 'Mistral', 'Hugging Face']) {
      assert.ok(brief.includes(name), 'brief mentions ' + name);
    }
    // skill routing: classify prefers fast classifiers, translate prefers translators
    assert.ok(team.route('classify').indexOf('cerebras') < team.route('classify').indexOf('openrouter'));
    assert.ok(team.route('translate').includes('mistral'));
  });
});

test('extra providers: dashboard status never leaks keys; sanitize accepts them + colon models', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'secret-openrouter-value', HF_API_KEY: 'secret-hf-value' }, () => {
    const st = providers.status({}, '222');
    const json = JSON.stringify(st);
    assert.ok(!json.includes('secret-'), 'no key values in status');
    const byId = Object.fromEntries(st.providers.map((p) => [p.id, p]));
    assert.equal(byId.openrouter.keySet, true);
    assert.equal(byId.huggingface.keySet, true);
    assert.equal(byId.mistral.keySet, false);
    assert.equal(byId.mistral.blocked, 'nokey');
    const out = sanitizeProviders({
      openrouter: { enabled: true, model: 'meta-llama/llama-3.3-70b-instruct:free', dailyCap: 50 },
      cerebras: { enabled: false },
      fallbackOrder: ['cerebras', 'groq'],
    });
    assert.equal(out.openrouter.model, 'meta-llama/llama-3.3-70b-instruct:free');
    assert.equal(out.cerebras.enabled, false);
    assert.equal(out.fallbackOrder.length, 8);
    assert.equal(out.fallbackOrder[0], 'cerebras');
  });
});

test('compat chat: model chain falls over on 429, key only in Authorization header', async () => {
  const prevFetch = global.fetch;
  const seen = [];
  global.fetch = async (url, opts) => {
    seen.push({ url: String(url), auth: opts.headers.authorization, model: JSON.parse(opts.body).model });
    if (seen.length === 1) return { ok: false, status: 429, json: async () => ({ error: { message: 'quota' } }) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'تمام يا فريق' } }], usage: { total_tokens: 7 } }) };
  };
  try {
    await withEnv({ CEREBRAS_API_KEY: 'secret-cerebras' }, async () => {
      const out = await compat.chat('cerebras', [{ role: 'user', content: 'hi' }]);
      assert.equal(out.text, 'تمام يا فريق');
      assert.equal(out.provider, 'cerebras');
      assert.equal(seen.length, 2, 'second model in chain answered after 429');
      assert.ok(seen.every((x) => x.url.includes('cerebras.ai')));
      assert.ok(seen.every((x) => x.auth === 'Bearer secret-cerebras'));
    });
  } finally { global.fetch = prevFetch; }
});

test('aimod classifySmart: extra teammate classifies when originals have no keys; handoff on failure', async () => {
  const aimod = require('../src/systems/aimod');
  const prevFetch = global.fetch;
  const verdict = { violation: true, category: 'insult', severity: 'medium', confidence: 0.97, rule_ref: 'الاحترام', reason_ar: 'إهانة' };
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('cerebras.ai')) return { ok: false, status: 503, json: async () => ({ error: { message: 'down' } }) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(verdict) } }], usage: { total_tokens: 5 } }) };
  };
  try {
    await withEnv({ CEREBRAS_API_KEY: 'k1', SAMBANOVA_API_KEY: 'k2' }, async () => {
      const v = await aimod.classifySmart({
        cfg: { groq: true }, content: 'x', context: [], rules: '', examples: [],
        guildId: '333333333333333333', settingsObj: {},
      });
      assert.equal(v.provider, 'sambanova', 'Cerebras down → SambaNova teammate classified');
      assert.equal(v.violation, true);
      assert.ok(calls.some((u) => u.includes('cerebras.ai')) && calls.some((u) => u.includes('sambanova.ai')));
    });
  } finally { global.fetch = prevFetch; }
});

test('team runAsTeam: extra members hand off with reason + shared context', async () => {
  await withEnv({}, async () => {
    const { by, result, handoffs } = await team.runAsTeam({
      guildId: 'g-extra', task: 'translate', order: ['mistral', 'openrouter'],
      attempts: {
        mistral: async () => { throw new Error('quota 429'); },
        openrouter: async (handoff) => 'ترجمة (بعد تسليم من ' + handoff.from + ': ' + handoff.reason + ')',
      },
      note: 'ترجم رسالة للإدارة',
    });
    assert.equal(by, 'openrouter');
    assert.match(result, /mistral/);
    assert.equal(handoffs.length, 1);
    assert.match(team.contextFor('g-extra'), /ترجم رسالة/);
  });
});

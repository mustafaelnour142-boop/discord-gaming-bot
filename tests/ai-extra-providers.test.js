'use strict';
process.env.NEXORA_KEYLESS_AI = 'on'; // this file exercises the keyless free routes (fetch stubbed)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const compat = require('../src/systems/ai/openaiCompat');
const providers = require('../src/systems/ai/providers');
const team = require('../src/systems/ai/team');
const { sanitizeProviders } = require('../src/dashboard/aiRoutes');

const EXTRA = ['openrouter', 'mistral', 'ovhcloud', 'sambanova', 'kilo'];
const ENV = { openrouter: 'OPENROUTER_API_KEY', mistral: 'بدون مفتاح — مجاني', ovhcloud: 'بدون مفتاح — مجاني', sambanova: 'SAMBANOVA_API_KEY', kilo: 'KILO_API_KEY' };

function withEnv(vars, fn) {
  const prev = {};
  for (const k of [...Object.values(ENV), 'KILO_API_KEY', 'GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GROQ_API_KEY']) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k];
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    providers._reset(); compat._reset(); team._reset();
  });
}

test('extra providers: registered in providers + team, keyless free routes usable, brief knows everyone', async () => {
  await withEnv({}, () => {
    for (const id of EXTRA) {
      assert.ok(providers.IDS.includes(id), id + ' in providers');
      assert.ok(team.MEMBERS[id], id + ' in team');
      assert.equal(providers.KEY_ENV[id], ENV[id]);
      // mistral/ovhcloud/kilo are keyless free routes: usable with no key at all.
      // openrouter/sambanova still need their free keys.
      assert.equal(providers.blockedReason({}, id, '111'),
        ['mistral', 'ovhcloud', 'kilo'].includes(id) ? null : 'nokey', id + ' blocked state');
    }
    const brief = team.teamBrief('openrouter');
    for (const name of ['Gemini', 'مساعد الإدارة', 'Groq', 'OVHcloud', 'SambaNova', 'Mistral', 'Kilo']) {
      assert.ok(brief.includes(name), 'brief mentions ' + name);
    }
    // skill routing: classify prefers fast classifiers, translate prefers translators
    assert.ok(team.route('classify').indexOf('ovhcloud') < team.route('classify').indexOf('openrouter'));
    assert.ok(team.route('translate').includes('mistral'));
  });
});

test('extra providers: dashboard status never leaks keys; sanitize accepts them + colon models', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'secret-openrouter-value', KILO_API_KEY: 'secret-hf-value' }, () => {
    const st = providers.status({}, '222');
    const json = JSON.stringify(st);
    assert.ok(!json.includes('secret-'), 'no key values in status');
    const byId = Object.fromEntries(st.providers.map((p) => [p.id, p]));
    assert.equal(byId.openrouter.keySet, true);
    assert.equal(byId.kilo.keySet, true);
    assert.equal(byId.mistral.keySet, true, 'keyless free route counts as set');
    assert.equal(byId.mistral.keyless, true);
    assert.equal(byId.mistral.blocked, null);
    assert.equal(byId.sambanova.blocked, 'nokey');
    const out = sanitizeProviders({
      openrouter: { enabled: true, model: 'meta-llama/llama-3.3-70b-instruct:free', dailyCap: 50 },
      ovhcloud: { enabled: false },
      fallbackOrder: ['ovhcloud', 'groq'],
    });
    assert.equal(out.openrouter.model, 'meta-llama/llama-3.3-70b-instruct:free');
    assert.equal(out.ovhcloud.enabled, false);
    assert.equal(out.fallbackOrder.length, 8);
    assert.equal(out.fallbackOrder[0], 'ovhcloud');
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
    await withEnv({ OVHCLOUD_API_KEY: 'secret-ovhcloud' }, async () => {
      const out = await compat.chat('ovhcloud', [{ role: 'user', content: 'hi' }]);
      assert.equal(out.text, 'تمام يا فريق');
      assert.equal(out.provider, 'ovhcloud');
      assert.equal(seen.length, 2, 'second model in chain answered after 429');
      assert.ok(seen.every((x) => x.url.includes('ovh.net')));
      assert.ok(seen.every((x) => x.auth === undefined), 'keyless route sends no Authorization header');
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
    if (String(url).includes('ovh.net')) return { ok: false, status: 503, json: async () => ({ error: { message: 'down' } }) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(verdict) } }], usage: { total_tokens: 5 } }) };
  };
  try {
    await withEnv({ OVHCLOUD_API_KEY: 'k1', SAMBANOVA_API_KEY: 'k2' }, async () => {
      const v = await aimod.classifySmart({
        cfg: { groq: true }, content: 'x', context: [], rules: '', examples: [],
        guildId: '333333333333333333', settingsObj: {},
      });
      assert.equal(v.provider, 'sambanova', 'OVHcloud down → SambaNova teammate classified');
      assert.equal(v.violation, true);
      assert.ok(calls.some((u) => u.includes('ovh.net')) && calls.some((u) => u.includes('sambanova.ai')));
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

test('legacy settings migrate: cerebras→ovhcloud, huggingface→kilo', () => {
  const cfg = providers.cfgOf({ aiProviders: {
    cerebras: { enabled: false, dailyCap: 7 },
    huggingface: { enabled: true, dailyCap: 3 },
    fallbackOrder: ['cerebras', 'huggingface', 'groq'],
  } });
  assert.equal(cfg.ovhcloud.enabled, false);
  assert.equal(cfg.ovhcloud.dailyCap, 7);
  assert.equal(cfg.kilo.dailyCap, 3);
  assert.deepEqual(cfg.fallbackOrder.slice(0, 3), ['ovhcloud', 'kilo', 'groq']);
});

test('Dec 2026 team-room failures: 429/402/400 members answer via keyless backup route', async () => {
  const prevFetch = global.fetch;
  const seen = [];
  global.fetch = async (url, opts) => {
    const model = JSON.parse(opts.body).model;
    seen.push({ url: String(url), model, auth: opts.headers.authorization });
    if (String(url).includes('kilo.ai')) {
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'رد احتياطي من ' + model } }], usage: {} }) };
    }
    // primary routes fail exactly like live: OVH 429, SambaNova 402, OpenRouter 429
    const status = String(url).includes('sambanova') ? 402 : 429;
    return { ok: false, status, json: async () => ({ message: 'API rate limit exceeded' }) };
  };
  try {
    await withEnv({ OPENROUTER_API_KEY: 'test-or', SAMBANOVA_API_KEY: 'test-sn' }, async () => {
      for (const id of ['ovhcloud', 'mistral', 'sambanova', 'openrouter']) {
        compat._reset();
        const out = await compat.chat(id, [{ role: 'user', content: 'hi' }], { fallbackDelayMs: 0 });
        assert.match(out.text, /رد احتياطي/, id + ' answered via backup');
        assert.equal(out.viaFallback, true, id + ' viaFallback');
        assert.equal(out.provider, id, id + ' keeps its identity');
      }
      // backup calls are keyless (no Authorization) and models differ per member
      const backup = seen.filter((x) => x.url.includes('kilo.ai'));
      assert.ok(backup.every((x) => x.auth === undefined), 'backup route sends no key');
      assert.equal(new Set(backup.map((x) => x.model)).size, backup.length, 'distinct backup model per member');
    });
  } finally { global.fetch = prevFetch; }
});

test('classify never uses the logged backup gateway; 429 is not masked by a later 400', async () => {
  const prevFetch = global.fetch;
  const urls = [];
  let n = 0;
  global.fetch = async (url) => {
    urls.push(String(url)); n++;
    if (n === 1) return { ok: false, status: 429, json: async () => ({ message: 'rate limit' }) };
    return { ok: false, status: 400, json: async () => ({ message: 'source_language required' }) };
  };
  try {
    await withEnv({}, async () => {
      compat._reset();
      await assert.rejects(
        compat.classify('mistral', { content: 'x', timeout: 1000 }),
        (e) => e.status === 429,
        'real cause (429) surfaces, not the masking 400',
      );
      assert.ok(urls.every((u) => u.includes('ovh.net')), 'moderation content stayed off the backup gateway');
    });
  } finally { global.fetch = prevFetch; }
});

test('retry429 waits one window and answers on the second round', async () => {
  const prevFetch = global.fetch;
  let n = 0;
  global.fetch = async () => {
    n++;
    if (n <= 6) return { ok: false, status: 429, json: async () => ({ message: 'rate limit' }) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'بعد الانتظار' } }], usage: {} }) };
  };
  try {
    await withEnv({}, async () => {
      compat._reset();
      const out = await compat.chat('kilo', [{ role: 'user', content: 'hi' }], { retry429: true, retryDelayMs: 1 });
      assert.equal(out.text, 'بعد الانتظار');
    });
  } finally { global.fetch = prevFetch; }
});

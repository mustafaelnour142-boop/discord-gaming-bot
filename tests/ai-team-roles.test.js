'use strict';
process.env.NEXORA_KEYLESS_AI = 'on'; // this file exercises the keyless free routes (fetch stubbed)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const team = require('../src/systems/ai/team');
const providers = require('../src/systems/ai/providers');

test('roles: every provider owns a real primary job, nobody idle', () => {
  const primaries = team.IDS.map((id) => team.MEMBERS[id].primary);
  assert.equal(new Set(primaries).size, 8, '8 distinct primary jobs: ' + primaries.join(','));
  for (const [task, def] of Object.entries(team.TASKS)) {
    assert.equal(team.route(task)[0], def.primary, task + ' starts with its owner ' + def.primary);
    assert.ok(team.MEMBERS[def.primary].skills.includes(task), def.primary + ' skilled at ' + task);
  }
});

test('load balance: heavily used primary yields to least-used skilled teammate', () => {
  assert.equal(team.route('classify')[0], 'groq');
  assert.notEqual(team.route('classify', null, { groq: 50, ovhcloud: 0, sambanova: 1, kilo: 2 })[0], 'groq');
  assert.equal(team.route('summarize', null, { ovhcloud: 30, openrouter: 0, mistral: 1 })[0], 'openrouter');
  assert.equal(team.route('general', null, { openrouter: 30, gemini: 30, kilo: 0 })[0], 'kilo');
  // fresh primary keeps its job; Kilo never does moderation second opinions (free prompts may be logged)
  assert.equal(team.route('translate', null, { mistral: 2 })[0], 'mistral');
  assert.ok(!team.MEMBERS.kilo.skills.includes('second-opinion') && !team.MEMBERS.kilo.skills.includes('classify'));
});

test('work stats: runAsTeam records ok/fail/handoff per provider, status exposes it', async () => {
  team._reset(); providers._reset();
  const { by } = await team.runAsTeam({
    guildId: 'g-roles', task: 'summarize',
    attempts: {
      ovhcloud: async () => { throw new Error('quota'); },
      openrouter: async () => 'ملخص جاهز',
    },
  });
  assert.equal(by, 'openrouter');
  const work = team.workToday('g-roles');
  assert.deepEqual([work.ovhcloud.total, work.ovhcloud.fail], [1, 1]);
  assert.deepEqual([work.openrouter.total, work.openrouter.ok, work.openrouter.handoffs], [1, 1, 1]);
  assert.equal(work.openrouter.byTask.summarize, 1);
  const st = providers.status({}, 'g-roles');
  const or = st.providers.find((p) => p.id === 'openrouter');
  assert.equal(or.primaryTask, 'announce');
  assert.equal(or.work.ok, 1);
  assert.ok(or.role.includes('إعلانات'));
  team._reset();
});

test('quiz AI: Kilo makes the question keyless, bank fallback when team disabled', async () => {
  const minigames = require('../src/systems/minigames');
  const prevFetch = global.fetch;
  const prev = process.env.KILO_API_KEY;
  process.env.KILO_API_KEY = 'test-hf-key';
  global.fetch = async (url) => {
    assert.ok(String(url).includes('kilo.ai'));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ q: 'سؤال تجريبي؟', options: ['أ', 'ب', 'ج', 'د'], answer: 2 }) } }], usage: { total_tokens: 9 } }) };
  };
  try {
    team._reset(); providers._reset();
    const session = await minigames.startQuizAI('g-quiz', 'u1', {});
    assert.equal(session.item.q, 'سؤال تجريبي؟');
    assert.equal(session.item.answer, 2);
    assert.equal(team.workToday('g-quiz').kilo.byTask.quiz, 1);
    delete process.env.KILO_API_KEY;
    const off = { aiProviders: Object.fromEntries(providers.IDS.map((id) => [id, { enabled: false }])) };
    const fallback = await minigames.startQuizAI('g-quiz', 'u2', off);
    assert.ok(fallback.item.q && fallback.item.options.length === 4, 'bank question when team disabled');
  } finally {
    global.fetch = prevFetch;
    if (prev === undefined) delete process.env.KILO_API_KEY; else process.env.KILO_API_KEY = prev;
    team._reset(); providers._reset();
  }
});

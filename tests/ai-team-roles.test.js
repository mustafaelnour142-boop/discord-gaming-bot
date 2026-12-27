'use strict';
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
  assert.notEqual(team.route('classify', null, { groq: 50, cerebras: 0, sambanova: 1, huggingface: 2 })[0], 'groq');
  assert.equal(team.route('summarize', null, { cerebras: 30, openrouter: 0, mistral: 1 })[0], 'openrouter');
  assert.equal(team.route('translate', null, { mistral: 30, huggingface: 0 })[0], 'huggingface');
  // fresh primary keeps its job
  assert.equal(team.route('translate', null, { mistral: 2, huggingface: 0 })[0], 'mistral');
});

test('work stats: runAsTeam records ok/fail/handoff per provider, status exposes it', async () => {
  team._reset(); providers._reset();
  const { by } = await team.runAsTeam({
    guildId: 'g-roles', task: 'summarize',
    attempts: {
      cerebras: async () => { throw new Error('quota'); },
      openrouter: async () => 'ملخص جاهز',
    },
  });
  assert.equal(by, 'openrouter');
  const work = team.workToday('g-roles');
  assert.deepEqual([work.cerebras.total, work.cerebras.fail], [1, 1]);
  assert.deepEqual([work.openrouter.total, work.openrouter.ok, work.openrouter.handoffs], [1, 1, 1]);
  assert.equal(work.openrouter.byTask.summarize, 1);
  const st = providers.status({}, 'g-roles');
  const or = st.providers.find((p) => p.id === 'openrouter');
  assert.equal(or.primaryTask, 'announce');
  assert.equal(or.work.ok, 1);
  assert.ok(or.role.includes('إعلانات'));
  team._reset();
});

test('quiz AI: Hugging Face makes the question, bank fallback without keys', async () => {
  const minigames = require('../src/systems/minigames');
  const prevFetch = global.fetch;
  const prev = process.env.HF_API_KEY;
  process.env.HF_API_KEY = 'test-hf-key';
  global.fetch = async (url) => {
    assert.ok(String(url).includes('huggingface.co'));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ q: 'سؤال تجريبي؟', options: ['أ', 'ب', 'ج', 'د'], answer: 2 }) } }], usage: { total_tokens: 9 } }) };
  };
  try {
    team._reset(); providers._reset();
    const session = await minigames.startQuizAI('g-quiz', 'u1', {});
    assert.equal(session.item.q, 'سؤال تجريبي؟');
    assert.equal(session.item.answer, 2);
    assert.equal(team.workToday('g-quiz').huggingface.byTask.quiz, 1);
    delete process.env.HF_API_KEY;
    const fallback = await minigames.startQuizAI('g-quiz', 'u2', {});
    assert.ok(fallback.item.q && fallback.item.options.length === 4, 'bank question when no key');
  } finally {
    global.fetch = prevFetch;
    if (prev === undefined) delete process.env.HF_API_KEY; else process.env.HF_API_KEY = prev;
    team._reset(); providers._reset();
  }
});

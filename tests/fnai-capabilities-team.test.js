'use strict';
/** Capabilities questions answered locally (no AI/quota); Gemini failure hands off to an AI teammate. Offline (fetch stubbed). */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection } = require('discord.js');
const M = require('./_mocks');
const settings = require('../src/db/repositories/settings');
const ai = require('../src/systems/fnai');

const BOT = '555';
const noPerms = { has: () => false, any: () => false };
const realFetch = global.fetch;

function world() {
  const guild = M.makeGuild(); guild.name = 'UCHIHA CLAN'; guild.ownerId = '1'; guild.memberCount = 17;
  const aiCh = M.makeChannel(guild, 'اسأل-البوت');
  settings.set(guild.id, 'fnai.channelId', aiCh.id);
  settings.set(guild.id, 'fnai.rag.embeddings', false);
  const client = { user: { id: BOT } };
  const author = M.makeMember(guild, M.makeUser('10', 'Elnour')); author.permissions = noPerms;
  const msg = (content) => {
    const sent = [];
    const m = {
      id: 'm' + Math.random(), guild, channel: aiCh, author: author.user, member: author, content,
      webhookId: null, system: false, reference: null,
      mentions: { everyone: false, users: new Collection(), roles: new Collection(), repliedUser: null },
      reply: async (p) => { sent.push(p); return { id: 'r1' }; }, react: async () => {}, fetchReference: async () => null, sent,
    };
    aiCh.sendTyping = async () => {};
    return m;
  };
  return { guild, aiCh, client, msg };
}
function reset() {
  ai._reset();
  require('../src/systems/ai/providers')._reset();
  require('../src/systems/ai/team')._reset();
  require('../src/systems/ai/openaiCompat')._reset();
  for (const k of ['OPENROUTER_API_KEY', 'MISTRAL_API_KEY', 'SAMBANOVA_API_KEY', 'CEREBRAS_API_KEY', 'HF_API_KEY', 'HUGGINGFACE_API_KEY', 'GROQ_API_KEY']) delete process.env[k];
  process.env.GEMINI_API_KEY = 'test-key';
}

test('isCapabilitiesQuestion: Arabic/English/German yes, ordinary questions no', () => {
  for (const q of ['إيش هي قدراتك', 'ايش تقدر تعمل؟', 'وش مميزاتك', 'شنو تقدر تسوي', 'what can you do?', 'was kannst du?']) {
    assert.strictEqual(ai.isCapabilitiesQuestion(q), true, q);
  }
  for (const q of ['وين أنزل في فورتنايت؟', 'تقدر تساعدني أختار سكن؟', 'كم سعر السكن؟', '']) {
    assert.strictEqual(ai.isCapabilitiesQuestion(q), false, q);
  }
});

test('capabilitiesAnswer lists only enabled systems from the registry', () => {
  reset(); const w = world();
  settings.set(w.guild.id, 'giveaways.enabled', false);
  const text = ai.capabilitiesAnswer(w.guild.id, 'ar');
  assert.match(text, /NEXORA/);
  assert.match(text, /التذاكر/);
  assert.ok(!text.includes('السحوبات'), 'disabled system excluded');
});

test('«إيش هي قدراتك» in the AI channel is answered locally with zero provider calls', async () => {
  reset(); const w = world();
  let calls = 0;
  global.fetch = async () => { calls++; throw new Error('network must not be used'); };
  const m = w.msg('إيش هي قدراتك');
  assert.strictEqual(await ai.handleMessage(w.client, m), 'answered-local');
  assert.strictEqual(calls, 0, 'no AI provider called');
  assert.match(m.sent[0].content, /الأنظمة الشغالة/);
  assert.match(m.sent[0].content, /الرقابة الذكية/);
  global.fetch = realFetch;
});

test('Gemini quota (429 on every model) hands off to a teammate instead of the failure message', async () => {
  reset(); const w = world();
  process.env.OPENROUTER_API_KEY = 'test-key';
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
      return { ok: false, status: 429, json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }) };
    }
    if (String(url).startsWith('https://openrouter.ai/')) {
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'جواب من زميل الفريق' } }], usage: { total_tokens: 10 } }) };
    }
    throw new Error('unexpected url ' + url);
  };
  const m = w.msg('سؤال عام عن كرة القدم');
  assert.strictEqual(await ai.handleMessage(w.client, m), 'answered');
  assert.strictEqual(m.sent[0].content, 'جواب من زميل الفريق');
  assert.ok(urls.some((u) => u.startsWith('https://openrouter.ai/')), 'teammate was called');
  delete process.env.OPENROUTER_API_KEY;
  global.fetch = realFetch;
});

test('all providers down still answers with the short apology, never throws', async () => {
  reset(); const w = world();
  global.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: { message: 'boom' } }) });
  const m = w.msg('سؤال مختلف تمامًا عن الطقس');
  assert.strictEqual(await ai.handleMessage(w.client, m), 'error');
  assert.match(m.sent[0].content, /ما قدرت أجاوب/);
  global.fetch = realFetch;
});

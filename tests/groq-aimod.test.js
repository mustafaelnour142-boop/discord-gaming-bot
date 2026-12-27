'use strict';
/** Groq fast insult classifier in AI moderation: Groq first, Gemini confirms borderline, safe fallbacks. Offline: fetch stubbed. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection, PermissionFlagsBits } = require('discord.js');
const M = require('./_mocks');
const settings = require('../src/db/repositories/settings');
const repos = require('../src/db/repositories');
const aimod = require('../src/systems/aimod');
const groq = require('../src/systems/ai/groq');
const modclassify = require('../src/systems/ai/modclassify');

const realFetch = global.fetch;
const noPerms = { has: () => false, any: () => false };
const modPerms = { has: (f) => f === PermissionFlagsBits.ModerateMembers, any: (list) => list.includes(PermissionFlagsBits.ModerateMembers) };

function world() {
  const guild = M.makeGuild(); guild.id = 'g' + Math.random().toString(36).slice(2, 8); guild.name = 'UCHIHA CLAN'; guild.ownerId = '1';
  const chat = M.makeChannel(guild, 'general'); const sent = [];
  chat.send = async (p) => { const m = M.makeMessage(chat, p?.content); m.payload = p; m.deleted = false; m.delete = async () => { m.deleted = true; }; sent.push(m); return m; };
  const modlog = M.makeChannel(guild, 'mod-log'); const reports = [];
  modlog.send = async (p) => { const m = M.makeMessage(modlog, ''); m.payload = p; reports.push(m); return m; };
  settings.set(guild.id, 'channels.modLogs', modlog.id);
  const bot = M.makeMember(guild, M.makeUser('900', 'Bot'), 100); guild.members.me = bot;
  const mk = (id, perms = noPerms, pos = 5) => { const m = M.makeMember(guild, M.makeUser(id, 'u' + id), pos); m.permissions = perms; m.timeouts = []; m.timeout = async (ms) => { m.timeouts.push(ms); }; m.user.dms = []; m.user.send = async (p) => { m.user.dms.push(p); }; return m; };
  const member = mk('501'); const staff = mk('502', modPerms, 50);
  const say = (content, author = member, channel = chat) => {
    const msg = M.makeMessage(channel, content); msg.author = { id: author.id, bot: false, tag: 'x', username: author.user.username, send: author.user.send };
    msg.member = author; msg.client = { user: { id: '900' } }; msg.deleted = false; msg.delete = async () => { msg.deleted = true; };
    channel.messages = { fetch: async (q) => (typeof q === 'object' && q.limit ? new Collection() : msg) };
    return msg;
  };
  return { guild, chat, sent, reports, member, staff, say };
}

/** Stub both providers. groqVerdict/geminiVerdict: object | {status} for an HTTP error. */
function stub({ groqVerdict, geminiVerdict }) {
  const calls = { groq: [], gemini: [] };
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('api.groq.com')) {
      calls.groq.push(JSON.parse(opts.body));
      if (groqVerdict?.status) return { ok: false, status: groqVerdict.status, json: async () => ({ error: { message: 'rate limited' } }) };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(groqVerdict) } }], usage: { total_tokens: 10 } }) };
    }
    if (u.includes('generativelanguage')) {
      calls.gemini.push(JSON.parse(opts.body));
      if (geminiVerdict?.status) return { ok: false, status: geminiVerdict.status, json: async () => ({ error: { message: 'quota' } }) };
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(geminiVerdict) }] } }] }) };
    }
    throw new Error('no net');
  };
  return calls;
}
function reset() {
  global.fetch = realFetch;
  delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY_2; delete process.env.GROQ_API_KEY; delete process.env.GROQ_MODEL;
  aimod._reset(); groq._reset(); modclassify._reset();
}
const INSULT = { violation: true, category: 'insult', severity: 'high', confidence: 0.97, rule_ref: 'الاحترام', reason_ar: 'سب مباشر' };

test('groq confident insult (German): auto delete + official warn, Gemini never called', async () => {
  reset(); const w = world(); process.env.GROQ_API_KEY = 'gsk-test'; process.env.GEMINI_API_KEY = 'k';
  const calls = stub({ groqVerdict: INSULT, geminiVerdict: INSULT });
  const msg = w.say('Du Hurensohn, fick dich');
  assert.strictEqual(await aimod.onMessage(msg), 'auto');
  assert.strictEqual(calls.groq.length, 1);
  assert.strictEqual(calls.gemini.length, 0, 'confident Groq verdict needs no Gemini');
  assert.ok(calls.groq[0].messages[0].content.includes('ANY language'), 'multilingual prompt');
  assert.ok(msg.deleted);
  assert.strictEqual(repos.moderation.countWarns(w.guild.id, w.member.id), 1);
  assert.ok(JSON.stringify(w.reports[0].payload.embeds[0].toJSON()).includes('Groq'), 'report names Groq as source');
  reset();
});

test('groq borderline: Gemini confirms; report level warns the member immediately in-channel', async () => {
  reset(); const w = world(); process.env.GROQ_API_KEY = 'gsk-test'; process.env.GEMINI_API_KEY = 'k';
  const calls = stub({
    groqVerdict: { violation: true, category: 'insult', severity: 'medium', confidence: 0.7, reason_ar: 'إهانة' },
    geminiVerdict: { violation: true, category: 'insult', severity: 'medium', confidence: 0.72, reason_ar: 'إهانة مؤكدة' },
  });
  const msg = w.say('انت حمار');
  assert.strictEqual(await aimod.onMessage(msg), 'report');
  assert.strictEqual(calls.groq.length, 1);
  assert.strictEqual(calls.gemini.length, 1, 'borderline goes to Gemini');
  assert.ok(!msg.deleted, 'report level: staff decide, nothing deleted');
  assert.strictEqual(repos.moderation.countWarns(w.guild.id, w.member.id), 0, 'instant warn is not an official warn');
  assert.strictEqual(w.sent.length, 1, 'immediate in-channel warning');
  assert.ok(w.sent[0].payload.content.includes('<@' + w.member.id + '>'));
  assert.deepStrictEqual(w.sent[0].payload.allowedMentions, { users: [w.member.id] });
  reset();
});

test('groq down/quota (429 on every model): falls back to Gemini', async () => {
  reset(); const w = world(); process.env.GROQ_API_KEY = 'gsk-test'; process.env.GEMINI_API_KEY = 'k';
  const calls = stub({ groqVerdict: { status: 429 }, geminiVerdict: INSULT });
  const msg = w.say('يلعن ابوك يا كلب');
  assert.strictEqual(await aimod.onMessage(msg), 'auto');
  assert.ok(calls.groq.length >= 1);
  assert.strictEqual(calls.gemini.length, 1);
  assert.ok(msg.deleted);
  reset();
});

test('no Groq key: previous Gemini path unchanged; no keys at all: prefilter report only', async () => {
  reset(); const w = world(); process.env.GEMINI_API_KEY = 'k';
  const calls = stub({ groqVerdict: INSULT, geminiVerdict: INSULT });
  assert.strictEqual(await aimod.onMessage(w.say('يلعن ابوك يا كلب')), 'auto');
  assert.strictEqual(calls.groq.length, 0);
  assert.strictEqual(calls.gemini.length, 1);

  reset(); const w2 = world();
  const calls2 = stub({ groqVerdict: INSULT, geminiVerdict: INSULT });
  const msg = w2.say('يلعن ابوك يا كلب');
  assert.strictEqual(await aimod.onMessage(msg), 'auto', 'prefilter alone punishes a clear directed insult');
  assert.strictEqual(calls2.groq.length + calls2.gemini.length, 0);
  assert.ok(msg.deleted);
  assert.strictEqual(repos.moderation.countWarns(w2.guild.id, w2.member.id), 1, 'official warn from prefilter');
  assert.ok(w2.reports.length >= 1, 'staff alerted');
  reset();
});

test('groq-only server (no Gemini key): confident verdict still acts; dashboard can disable groq/instantWarn', async () => {
  reset(); const w = world(); process.env.GROQ_API_KEY = 'gsk-test';
  const calls = stub({ groqVerdict: INSULT, geminiVerdict: INSULT });
  assert.strictEqual(await aimod.onMessage(w.say('fuck you')), 'auto');
  assert.strictEqual(calls.gemini.length, 0);

  reset(); const w2 = world(); process.env.GROQ_API_KEY = 'gsk-test'; process.env.GEMINI_API_KEY = 'k';
  settings.set(w2.guild.id, 'aimod.groq', false);
  settings.set(w2.guild.id, 'aimod.instantWarn', false);
  const calls2 = stub({ groqVerdict: INSULT, geminiVerdict: { violation: true, category: 'insult', severity: 'medium', confidence: 0.7, reason_ar: 'إهانة' } });
  assert.strictEqual(await aimod.onMessage(w2.say('انت حمار')), 'report');
  assert.strictEqual(calls2.groq.length, 0, 'groq disabled in dashboard settings');
  assert.strictEqual(w2.sent.length, 0, 'instant warn disabled in dashboard settings');
  reset();
});

'use strict';
/** Arabic dialect / obfuscation profanity coverage + immediate graduated punishment. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection } = require('discord.js');
const M = require('./_mocks');
const settings = require('../src/db/repositories/settings');
const repos = require('../src/db/repositories');
const prefilter = require('../src/systems/ai/prefilter');
const aimod = require('../src/systems/aimod');

test('prefilter: Sudanese/Egyptian/Levantine/Gulf dialect insults are suspicious', () => {
  for (const s of ['يا عواليق', 'انت ملعون', 'يا كضاب', 'انت بليد', 'يا غشيم', 'انت مجنون', 'يا سكران', 'انت حرامي', 'يا فاشل', 'انت خايب', 'يا معفن', 'انت نجس', 'انت خروف', 'يا طرطور', 'راسك فاضي', 'زول غبي', 'يا ود الحرام', 'امك شرموطة']) {
    assert.ok(prefilter.scan(s).suspicious, 'should be suspicious: ' + s);
  }
});

test('prefilter: English in Arabic script + other languages', () => {
  for (const s of ['فاك يو', 'انت بيتش', 'يا اسهول', 'انت ماذرفاكر', 'fils de pute', 'hijo de puta', 'orospu', 'siktir git', 'va te faire foutre', 'enculé']) {
    assert.ok(prefilter.scan(s).suspicious, 'should be suspicious: ' + s);
  }
});

test('prefilter: obfuscation with digits/symbols/spaces/repeats', () => {
  for (const s of ['ك1س2م3ك', 'ك.س.م.ك', 'ش ر م و ط ة', 'يا كــلــب', 'انت حمااار', 'يابن الكلب', 'كسامك', 'طيز امك', 'زب امك']) {
    assert.ok(prefilter.scan(s).suspicious, 'should be suspicious: ' + s);
  }
  assert.ok(prefilter.scan('طيز امك').unambiguous);
});

test('prefilter: still no false positives on normal talk', () => {
  for (const s of ['قتلته في اللعبة', 'عندي كلب صغير', 'send me a pic', 'classic assassin', 'gg wp ez', 'وش رايك في السكن']) {
    assert.ok(!prefilter.scan(s).suspicious, 'false positive: ' + s);
  }
});

test('prefilter: Arabic compounds with/without ال are unambiguous alone (ابن حرام regression)', () => {
  // 2026-12-28: Mohammed wrote "ابن حرام" in main-chat and nothing happened — the list only had
  // "ابن الحرام"/"ود الحرام", so the scan scored 0 and the AI classifier was never even called.
  for (const s of ['ابن حرام', 'ابن الحرام', 'يا ابن حرام', 'يابن حرام', 'ابنحرام', 'ابن حرااام', 'ابن.حرام', 'ود حرام', 'بنت حرام', 'ولد حرام', 'ابن كلب', 'ابن وسخه', 'ابن زنا']) {
    const r = prefilter.scan(s);
    assert.ok(r.suspicious, 'should be suspicious: ' + s);
    assert.ok(r.unambiguous, 'compound alone must act immediately: ' + s);
  }
  // decide(): auto even with no AI verdict, and even if the AI says "no violation"
  const pre = prefilter.scan('ابن حرام');
  assert.strictEqual(aimod.decide({ verdict: null, pre, cfg: {} }).level, 'auto');
  assert.strictEqual(aimod.decide({ verdict: { violation: false, confidence: 0.9, severity: 'low' }, pre, cfg: {} }).level, 'auto');
});

test('prefilter: compound fix adds no false positives on innocent ابن/بنت/حرام talk', () => {
  for (const s of ['حرام عليك', 'ابن عمي', 'ولد الحلال', 'بنت الحلال', 'الكلب بتاعي', 'ابن اللعبة دي صعبة']) {
    assert.ok(!prefilter.scan(s).suspicious, 'false positive: ' + s);
  }
});

test('member "ابن حرام" with no AI keys: deleted + official warn + timeout + staff report', async () => {
  delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY_2; delete process.env.GROQ_API_KEY;
  aimod._reset();
  const guild = M.makeGuild(); guild.id = 'g' + Math.random().toString(36).slice(2, 8); guild.name = 'UCHIHA CLAN'; guild.ownerId = '1';
  const chat = M.makeChannel(guild, 'main-chat');
  const modlog = M.makeChannel(guild, 'mod-log'); const reports = [];
  modlog.send = async (p) => { const m = M.makeMessage(modlog, ''); m.payload = p; reports.push(m); return m; };
  settings.set(guild.id, 'channels.modLogs', modlog.id);
  const bot = M.makeMember(guild, M.makeUser('900', 'Bot'), 100); guild.members.me = bot;
  const member = M.makeMember(guild, M.makeUser('502', 'Mohammed'), 5);
  member.permissions = { has: () => false, any: () => false };
  member.moderatable = true; member.timeouts = []; member.timeout = async (ms) => { member.timeouts.push(ms); };
  member.user.dms = []; member.user.send = async (p) => { member.user.dms.push(p); };
  const msg = M.makeMessage(chat, 'ابن حرام');
  msg.author = { id: member.id, bot: false, tag: 'x', username: 'Mohammed', send: member.user.send };
  msg.member = member; msg.client = { user: { id: '900' } }; msg.deleted = false; msg.delete = async () => { msg.deleted = true; };
  chat.messages = { fetch: async () => new Collection() };
  assert.strictEqual(await aimod.onMessage(msg), 'auto');
  assert.ok(msg.deleted, 'message deleted');
  assert.strictEqual(repos.moderation.countWarns(guild.id, member.id), 1, 'official warn');
  assert.ok(member.timeouts.length >= 1 && member.timeouts[0] > 0, 'graduated timeout applied');
  assert.strictEqual(reports.length, 1, 'staff alerted');
});

test('AI-first: insult in NO wordlist still reaches Groq and is punished; clean verdict = no case', async () => {
  const realFetch = global.fetch;
  const groq = require('../src/systems/ai/groq');
  let verdict = { violation: true, category: 'insult', severity: 'medium', confidence: 0.95, rule_ref: 'الاحترام', reason_ar: 'إهانة مباشرة' };
  const calls = [];
  global.fetch = async (url, opts) => {
    if (!String(url).includes('api.groq.com')) throw new Error('no net');
    calls.push(JSON.parse(opts.body));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(verdict) } }], usage: { total_tokens: 10 } }) };
  };
  process.env.GROQ_API_KEY = 'gsk-test'; delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY_2;
  aimod._reset(); groq._reset();
  try {
    const guild = M.makeGuild(); guild.id = 'g' + Math.random().toString(36).slice(2, 8); guild.name = 'UCHIHA CLAN'; guild.ownerId = '1';
    const chat = M.makeChannel(guild, 'main-chat');
    const modlog = M.makeChannel(guild, 'mod-log'); const reports = [];
    modlog.send = async (p) => { const m = M.makeMessage(modlog, ''); m.payload = p; reports.push(m); return m; };
    settings.set(guild.id, 'channels.modLogs', modlog.id);
    const bot = M.makeMember(guild, M.makeUser('900', 'Bot'), 100); guild.members.me = bot;
    const member = M.makeMember(guild, M.makeUser('503', 'u503'), 5);
    member.permissions = { has: () => false, any: () => false };
    member.moderatable = true; member.timeouts = []; member.timeout = async (ms) => { member.timeouts.push(ms); };
    member.user.dms = []; member.user.send = async (p) => { member.user.dms.push(p); };
    const say = (content) => {
      const msg = M.makeMessage(chat, content);
      msg.author = { id: member.id, bot: false, tag: 'x', username: 'u503', send: member.user.send };
      msg.member = member; msg.client = { user: { id: '900' } }; msg.deleted = false; msg.delete = async () => { msg.deleted = true; };
      chat.messages = { fetch: async () => new Collection() };
      return msg;
    };
    // a dialect insult the local lists do not contain: prefilter must NOT be the gate
    const unknown = 'اهلك ما عرفوا يربوك يا عديم التربية';
    assert.ok(!prefilter.scan(unknown).suspicious, 'precondition: not in any wordlist');
    const msg = say(unknown);
    assert.strictEqual(await aimod.onMessage(msg), 'auto', 'AI verdict punishes it');
    assert.strictEqual(calls.length, 1, 'Groq was actually asked');
    assert.ok(msg.deleted && repos.moderation.countWarns(guild.id, member.id) === 1 && member.timeouts.length >= 1);
    assert.strictEqual(reports.length, 1);
    // normal talk: AI clears it, nothing stored, nothing deleted
    verdict = { violation: false, category: 'none', severity: 'low', confidence: 0.1, rule_ref: '', reason_ar: '' };
    const ok = say('مين يلعب فورتنايت الليلة يا شباب');
    assert.strictEqual(await aimod.onMessage(ok), 'clean');
    assert.ok(!ok.deleted && reports.length === 1, 'clean AI verdict leaves no case');
    // staff can turn aiScanAll off: back to wordlist-gated behaviour
    settings.set(guild.id, 'aimod.aiScanAll', false);
    const before = calls.length;
    assert.strictEqual(await aimod.onMessage(say('اهلك ما عرفوا يربوك تاني')), 'clean');
    assert.strictEqual(calls.length, before, 'aiScanAll off = no AI call for unlisted text');
  } finally {
    global.fetch = realFetch; delete process.env.GROQ_API_KEY; aimod._reset(); groq._reset();
  }
});

test('member insult with no AI keys: deleted + official warn + timeout + staff report immediately', async () => {
  delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY_2; delete process.env.GROQ_API_KEY;
  aimod._reset();
  const guild = M.makeGuild(); guild.id = 'g' + Math.random().toString(36).slice(2, 8); guild.name = 'UCHIHA CLAN'; guild.ownerId = '1';
  const chat = M.makeChannel(guild, 'general');
  const modlog = M.makeChannel(guild, 'mod-log'); const reports = [];
  modlog.send = async (p) => { const m = M.makeMessage(modlog, ''); m.payload = p; reports.push(m); return m; };
  settings.set(guild.id, 'channels.modLogs', modlog.id);
  const bot = M.makeMember(guild, M.makeUser('900', 'Bot'), 100); guild.members.me = bot;
  const member = M.makeMember(guild, M.makeUser('501', 'u501'), 5);
  member.permissions = { has: () => false, any: () => false };
  member.moderatable = true; member.timeouts = []; member.timeout = async (ms) => { member.timeouts.push(ms); };
  member.user.dms = []; member.user.send = async (p) => { member.user.dms.push(p); };
  const msg = M.makeMessage(chat, 'يا عواليق انت ملعون');
  msg.author = { id: member.id, bot: false, tag: 'x', username: 'u501', send: member.user.send };
  msg.member = member; msg.client = { user: { id: '900' } }; msg.deleted = false; msg.delete = async () => { msg.deleted = true; };
  chat.messages = { fetch: async () => new Collection() };
  assert.strictEqual(await aimod.onMessage(msg), 'auto');
  assert.ok(msg.deleted, 'message deleted');
  assert.strictEqual(repos.moderation.countWarns(guild.id, member.id), 1, 'official warn');
  assert.ok(member.timeouts.length >= 1, 'timeout applied');
  assert.strictEqual(reports.length, 1, 'staff alerted');
});

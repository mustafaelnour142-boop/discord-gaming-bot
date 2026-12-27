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

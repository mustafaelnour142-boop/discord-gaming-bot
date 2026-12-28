'use strict';
/** «مساعد الإدارة» inside tickets: answers first, escalates with a summary only when needed. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
const { Collection } = require('discord.js');
require('../src/db').init(':memory:');
const { loadCommands, loadComponentHandlers } = require('../src/handlers/loader');
const { parseCid } = require('../src/utils/helpers');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const assistant = require('../src/systems/ticketAssistant');
const M = require('./_mocks');

test.afterEach(() => assistant._setAiForTests(null));

const verdict = (over = {}) => JSON.stringify({
  reply: 'أهلًا بيك 👋 جرّب تقفل اللعبة وتفتحها تاني، وقولي إيه اللي بيحصل بالظبط.',
  escalate: false, severity: 'low', summary: 'العضو مش عارف يدخل اللعبة', reason: '', confidence: 0.9, ...over,
});

function setup() {
  const commands = loadCommands();
  const guild = M.makeGuild();
  const client = M.makeClient(commands);
  client.components = loadComponentHandlers(commands);
  guild.client = client;
  guild.channels.fetch = async () => guild.channels.cache;
  const owner = M.makeMember(guild, M.makeUser('1', 'owner'), 50);
  const p2 = M.makeMember(guild, M.makeUser('2', 'p2'), 5);
  p2.permissions = { has: () => false, any: () => false };
  const panelCh = M.makeChannel(guild, 'tickets');
  const adminCh = M.makeChannel(guild, 'مساعد-الإدارة');
  adminCh.sent = [];
  adminCh.send = async (p) => { adminCh.sent.push(p); return M.makeMessage(adminCh, p?.content); };
  const adminRole = M.makeRole(guild, 'Admin');
  settings.set(guild.id, 'roles.admin', [adminRole.id]);
  settings.set(guild.id, 'aiAdmin.tickets.cooldownSeconds', 0);
  const created = [];
  const origCreate = guild.channels.create;
  guild.channels.create = async (opts) => {
    const ch = await origCreate(opts);
    ch.topic = opts.topic;
    ch.sent = [];
    ch.send = async (p) => { ch.sent.push(p); return M.makeMessage(ch, p?.content); };
    created.push(ch);
    return ch;
  };
  const open = async (category, subject) => {
    const parsed = parseCid(`ticket:modal:${category}`);
    const i = M.makeInteraction({ client, guild, member: p2, channel: panelCh, commandName: null, options: M.makeOptions({}) });
    Object.assign(i, { customId: `ticket:modal:${category}`, fields: { getTextInputValue: () => subject }, message: { embeds: [] } });
    await client.components.get(parsed.system).handleComponent(i, parsed, client);
    const ticket = repo.tickets.openByUser(guild.id, '2')[0];
    return { ticket, channel: created.at(-1), interaction: i };
  };
  const say = (channel, member, content) => assistant.onMessage({
    guild, channel, author: member.user, member, content, client, system: false,
    mentions: { users: new Collection() }, attachments: new Collection(),
  });
  return { guild, client, owner, p2, adminCh, adminRole, open, say };
}

const embedText = (payload) => JSON.stringify(payload.embeds?.[0]?.data || {});

test('normal ticket: assistant replies first inside the ticket, no staff ping', async () => {
  const s = setup();
  let aiCalls = 0;
  assistant._setAiForTests(async () => { aiCalls++; return verdict(); });
  const { ticket, channel } = await s.open('support', 'مش عارف أدخل اللعبة');

  assert.strictEqual(aiCalls, 1);
  assert.ok(channel.sent.length >= 2, 'opening embed + assistant reply');
  assert.ok(!String(channel.sent[0].content).includes(`<@&${s.adminRole.id}>`), 'no staff mention inside the ticket');
  assert.ok(channel.sent.at(-1).content.includes('جرّب تقفل اللعبة'), 'assistant helped inside the ticket');
  assert.strictEqual(s.adminCh.sent.length, 1, 'only the PR #44 opening notice');
  assert.ok(!String(s.adminCh.sent[0].content || '').includes(`<@&${s.adminRole.id}>`), 'opening notice is info-only, no ping');
  assert.deepStrictEqual(s.adminCh.sent[0].allowedMentions.roles, []);
  assert.strictEqual(repo.tickets.get(ticket.id).ai_replies, 1);
  assert.strictEqual(repo.tickets.get(ticket.id).ai_escalated_severity, null);
});

test('sensitive ticket: immediate escalation ping with summary, even if the AI would not escalate', async () => {
  const s = setup();
  assistant._setAiForTests(async () => verdict({
    reply: 'أنا آسف إن ده حصل، احكيلي اللي حصل بالتفصيل وأي دليل عندك.',
    summary: 'شكوى ضد مشرف ظلم العضو', confidence: 0.95,
  }));
  const { ticket, channel } = await s.open('report', 'مشرف ظلمني وعايز أشتكي عليه');

  assert.strictEqual(s.adminCh.sent.length, 2, 'opening notice + escalation');
  const esc = s.adminCh.sent[1];
  assert.ok(esc.content.includes(`<@&${s.adminRole.id}>`), 'pings admin role');
  assert.deepStrictEqual(esc.allowedMentions.roles, [s.adminRole.id]);
  const text = embedText(esc);
  assert.ok(text.includes('<@2>'), 'summary names the member');
  assert.ok(text.includes('شكوى'), 'summary names the ticket type');
  assert.ok(text.includes('شكوى ضد مشرف ظلم العضو'), 'summary explains the problem');
  assert.ok(text.includes('احكيلي اللي حصل'), 'summary says what the assistant tried');
  assert.ok(text.includes('قرارها للإدارة'), 'summary says why staff must decide');
  assert.ok(text.includes(`<#${channel.id}>`), 'summary links the ticket');
  assert.ok(channel.sent.at(-1).content.includes('ناديت الإدارة'), 'member is told staff were called');
  assert.strictEqual(repo.tickets.get(ticket.id).ai_escalated_severity, 'high');
});

test('explicit staff request escalates; the same severity never pings twice, a higher one may', async () => {
  const s = setup();
  assistant._setAiForTests(async () => verdict({ reply: 'تمام، فهمتك.' }));
  const { channel } = await s.open('support', 'مشكلة في الروم الصوتي');
  assert.strictEqual(s.adminCh.sent.length, 1, 'no ping yet');

  assert.strictEqual(await s.say(channel, s.p2, 'عايز الإدارة دلوقتي'), 'escalated');
  assert.strictEqual(s.adminCh.sent.length, 2, 'staff-request ping');
  assert.ok(s.adminCh.sent[1].content.includes(`<@&${s.adminRole.id}>`));

  assert.strictEqual(await s.say(channel, s.p2, 'عايز الإدارة تاني بسرعة'), 'escalated-deduped');
  assert.strictEqual(s.adminCh.sent.length, 2, 'no repeated ping for the same severity');

  assert.strictEqual(await s.say(channel, s.p2, 'في واحد بيهددني وبيبتزني بصور خاصة'), 'escalated');
  assert.strictEqual(s.adminCh.sent.length, 3, 'higher severity pings again');
  assert.ok(embedText(s.adminCh.sent[2]).includes('عالية'), 'new ping carries the higher severity');
});

test('once a human staff member joins, the assistant stands down unless mentioned', async () => {
  const s = setup();
  let aiCalls = 0;
  assistant._setAiForTests(async () => { aiCalls++; return verdict(); });
  const { ticket, channel } = await s.open('support', 'مش عارف أدخل اللعبة');
  assert.strictEqual(aiCalls, 1);
  const sentBefore = channel.sent.length;

  assert.strictEqual(await s.say(channel, s.owner, 'أنا معاك، قولي آخر حاجة جربتها'), 'staff-joined');
  assert.strictEqual(repo.tickets.get(ticket.id).ai_staff_joined, 1);
  assert.strictEqual(await s.say(channel, s.p2, 'جربت كل حاجة'), 'stood-down');
  assert.strictEqual(aiCalls, 1, 'assistant did not interrupt the staff conversation');
  assert.strictEqual(channel.sent.length, sentBefore, 'no assistant message after staff joined');

  assert.strictEqual(await s.say(channel, s.p2, '<@0> لخص المشكلة'), 'replied');
  assert.strictEqual(aiCalls, 2, 'explicit mention brings the assistant back');
});

test('AI failure is never silence: member is told staff will follow up and staff are pinged', async () => {
  const s = setup();
  assistant._setAiForTests(async () => { throw new Error('provider down'); });
  const { ticket, channel } = await s.open('support', 'اللعبة بتقفل لوحدها');

  assert.ok(channel.sent.at(-1).content.includes('مش متاح دلوقتي'), 'member gets a clear message inside the ticket');
  assert.ok(channel.sent.at(-1).content.includes('الإدارة'), 'member is told staff will follow up');
  assert.strictEqual(s.adminCh.sent.length, 2, 'opening notice + escalation');
  const esc = s.adminCh.sent[1];
  assert.ok(esc.content.includes(`<@&${s.adminRole.id}>`), 'staff are pinged');
  const text = embedText(esc);
  assert.ok(text.includes('اللعبة بتقفل لوحدها'), 'summary carries the subject');
  assert.ok(text.includes('غير متاح'), 'summary explains the AI failure');
  assert.ok(text.includes(`<#${channel.id}>`), 'summary links the ticket');
  assert.strictEqual(repo.tickets.get(ticket.id).ai_escalated_severity, 'medium');
});

test('unresolved after the reply bound escalates instead of looping forever', async () => {
  const s = setup();
  settings.set(s.guild.id, 'aiAdmin.tickets.maxReplies', 1);
  let aiCalls = 0;
  assistant._setAiForTests(async () => { aiCalls++; return verdict(); });
  const { channel } = await s.open('support', 'مش عارف أدخل اللعبة');
  assert.strictEqual(aiCalls, 1);

  assert.strictEqual(await s.say(channel, s.p2, 'لسه ما اتحلتش'), 'max-replies');
  assert.strictEqual(aiCalls, 1, 'no extra AI call past the bound');
  assert.strictEqual(s.adminCh.sent.length, 2, 'escalated to staff');
  assert.ok(channel.sent.at(-1).content.includes('ناديت الإدارة'), 'member is told');
});

test('assistant switched off: old behaviour, staff pinged at open and no AI call', async () => {
  const s = setup();
  settings.set(s.guild.id, 'aiAdmin.tickets.enabled', false);
  let aiCalls = 0;
  assistant._setAiForTests(async () => { aiCalls++; return verdict(); });
  const { channel } = await s.open('support', 'مش عارف أدخل اللعبة');

  assert.strictEqual(aiCalls, 0);
  assert.ok(channel.sent[0].content.includes(`<@&${s.adminRole.id}>`), 'staff mentioned inside the ticket as before');
  assert.strictEqual(s.adminCh.sent.length, 1);
  assert.ok(s.adminCh.sent[0].content.includes(`<@&${s.adminRole.id}>`), 'opening notice pings as in PR #44');
});

test('local classifier covers the sensitive list and leaves normal tickets alone', () => {
  const cases = [
    ['شكوى ضد مشرف', 'staffComplaint'],
    ['واحد بيتحرش بيا في الخاص', 'harassment'],
    ['نشر رقم هاتفي في الشات', 'personalData'],
    ['حسابي اتسرق', 'accountTheft'],
    ['عايز فك البان', 'banAppeal'],
    ['دفعت والشحن ما وصل', 'payment'],
    ['كلم الإدارة لو سمحت', 'staffRequested'],
    ['I want to talk to an admin', 'staffRequested'],
  ];
  for (const [text, key] of cases) assert.strictEqual(assistant.classifyLocal(text)?.reasonKey, key, text);
  assert.strictEqual(assistant.classifyLocal('مش عارف أدخل اللعبة'), null);
  assert.strictEqual(assistant.classifyLocal('عايز رتبة فورتنايت'), null);
  assert.ok(assistant.looksUnresolved('لسه نفس المشكلة'));
});

test('dashboard settings exist, validate, and keep the systems (39 with Anpassen)', () => {
  const defaults = require('../src/config/defaults');
  assert.deepStrictEqual(defaults.aiAdmin.tickets, { enabled: true, maxReplies: 8, cooldownSeconds: 10 });
  const { buildSchema, validateValue } = require('../src/dashboard/schema');
  const schema = buildSchema([]);
  for (const p of ['aiAdmin.tickets.enabled', 'aiAdmin.tickets.maxReplies', 'aiAdmin.tickets.cooldownSeconds']) {
    assert.ok(schema[p], `schema has ${p}`);
  }
  const ctx = { channels: [], roles: [], commandNames: [] };
  assert.strictEqual(validateValue('aiAdmin.tickets.enabled', schema['aiAdmin.tickets.enabled'], false, ctx), false);
  assert.strictEqual(validateValue('aiAdmin.tickets.maxReplies', schema['aiAdmin.tickets.maxReplies'], 5, ctx), 5);
  assert.throws(() => validateValue('aiAdmin.tickets.maxReplies', schema['aiAdmin.tickets.maxReplies'], 99, ctx));
  assert.strictEqual(require('../src/config/modules').modules.length, 43, '39 + directory/battles/reputation/tags');
});

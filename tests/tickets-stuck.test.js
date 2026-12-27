'use strict';
/** Stuck/ghost tickets: open rows whose channel is gone must self-heal. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { loadCommands, loadComponentHandlers } = require('../src/handlers/loader');
const { parseCid } = require('../src/utils/helpers');
const repo = require('../src/db/repositories');
const ticketSys = require('../src/systems/tickets');
const settings = require('../src/db/repositories/settings');
const channelDelete = require('../src/events/channelDelete');
const M = require('./_mocks');

function setup() {
  const commands = loadCommands();
  const guild = M.makeGuild();
  const client = M.makeClient(commands);
  client.components = loadComponentHandlers(commands);
  guild.client = client;
  guild.channels.fetch = async () => guild.channels.cache; // real discord.js behaviour
  const owner = M.makeMember(guild, M.makeUser('1', 'owner'), 50);
  const p2 = M.makeMember(guild, M.makeUser('2', 'p2'), 5);
  const ch = M.makeChannel(guild, 'tickets');
  const click = async (customId, member, extra = {}) => {
    const parsed = parseCid(customId);
    const i = M.makeInteraction({ client, guild, member, channel: ch, commandName: null, options: M.makeOptions({}) });
    Object.assign(i, { customId, values: extra.values, fields: extra.fields, message: { embeds: [] } });
    await client.components.get(parsed.system).handleComponent(i, parsed, client);
    return i;
  };
  const run = async (sub, member, values = {}) => {
    const i = M.makeInteraction({ client, guild, member, channel: ch, commandName: 'ticket', options: M.makeOptions({ sub, values }) });
    await commands.get('ticket').execute(i, client);
    return i;
  };
  return { commands, guild, client, owner, p2, ch, click, run };
}

const backdate = (id, ms) => require('../src/db').get()
  .prepare('UPDATE tickets SET created_at = ? WHERE id = ?').run(Date.now() - ms, id);

test('reconcile closes ghost rows (no channel / deleted channel), keeps real and fresh ones', async () => {
  const s = setup();
  const ghostNull = repo.tickets.create(s.guild.id, null, '2', 'support', 'عالقة');
  backdate(ghostNull, 10 * 60 * 1000);
  const ghostDeleted = repo.tickets.create(s.guild.id, '424242', '2', 'support', 'قناة محذوفة');
  const realCh = M.makeChannel(s.guild, 'ticket-real');
  const real = repo.tickets.create(s.guild.id, realCh.id, '2', 'support', 'حقيقية');
  const fresh = repo.tickets.create(s.guild.id, null, '3', 'support', 'قيد الإنشاء');
  assert.strictEqual(repo.tickets.stats(s.guild.id).open, 4);

  const { closed, stillOpen } = await ticketSys.reconcileOpenTickets(s.guild);
  assert.deepStrictEqual(closed.sort(), [ghostNull, ghostDeleted].sort());
  assert.deepStrictEqual(stillOpen.map((r) => r.id).sort(), [real, fresh].sort());
  assert.strictEqual(repo.tickets.stats(s.guild.id).open, 2);
});

test('member with only ghost tickets can open a new ticket again', async () => {
  const s = setup();
  const ghost = repo.tickets.create(s.guild.id, null, '2', 'support', 'عالقة');
  backdate(ghost, 10 * 60 * 1000);
  await s.click('ticket:modal:support', s.p2, { fields: { getTextInputValue: () => 'محاولة جديدة' } });
  const open = repo.tickets.openByUser(s.guild.id, '2');
  assert.strictEqual(open.length, 1);
  assert.ok(open[0].channel_id, 'new ticket has a real channel');
  assert.strictEqual(repo.tickets.get(ghost).status, 'closed');
});

test('limit reply carries a clear close-my-ticket button that works', async () => {
  const s = setup();
  const realCh = M.makeChannel(s.guild, 'ticket-real');
  const real = repo.tickets.create(s.guild.id, realCh.id, '2', 'support', 'حقيقية');
  const i = await s.click('ticket:modal:support', s.p2, { fields: { getTextInputValue: () => 'ثانية' } });
  const btnIds = (i.replies[0].components || []).flatMap((r) => r.components.map((c) => c.data.custom_id));
  assert.ok(btnIds.includes('ticket:forceclose'), `expected forceclose button, got ${btnIds}`);
  await s.click('ticket:forceclose', s.p2);
  assert.strictEqual(repo.tickets.get(real).status, 'closed');
  assert.strictEqual(repo.tickets.openByUser(s.guild.id, '2').length, 0);
});

test('failed channel creation rolls the row back instead of leaving a ghost', async () => {
  const s = setup();
  s.guild.channels.create = async () => { throw new Error('Missing Permissions'); };
  const before = repo.tickets.stats(s.guild.id).total || 0;
  const i = await s.click('ticket:modal:support', s.p2, { fields: { getTextInputValue: () => 'ستفشل' } });
  assert.strictEqual(repo.tickets.openByUser(s.guild.id, '2').length, 0);
  assert.strictEqual(repo.tickets.stats(s.guild.id).total || 0, before);
  assert.ok(JSON.stringify(i.replies).includes('صلاحيات'), 'member is told why, not left in silence');
});

test('deleting a ticket channel closes its record automatically', async () => {
  const s = setup();
  const realCh = M.makeChannel(s.guild, 'ticket-real');
  const real = repo.tickets.create(s.guild.id, realCh.id, '2', 'support', 'حقيقية');
  await channelDelete.execute(s.client, realCh);
  assert.strictEqual(repo.tickets.get(real).status, 'closed');
});

test('/ticket stats reconciles ghosts and /ticket close resets a member', async () => {
  const s = setup();
  const ghost = repo.tickets.create(s.guild.id, '999999', '2', 'support', 'عالقة');
  await s.run('stats', s.owner);
  assert.strictEqual(repo.tickets.get(ghost).status, 'closed');
  assert.strictEqual(repo.tickets.stats(s.guild.id).open, 0);

  const realCh = M.makeChannel(s.guild, 'ticket-real');
  const real = repo.tickets.create(s.guild.id, realCh.id, '2', 'support', 'حقيقية');
  await s.run('close', s.owner, { user: s.p2.user });
  assert.strictEqual(repo.tickets.get(real).status, 'closed');
});

test('opening a ticket notifies staff in «مساعد-الإدارة» with role mention, type, member, subject, link (assistant off = PR #44 behaviour)', async () => {
  const s = setup();
  settings.set(s.guild.id, 'aiAdmin.tickets.enabled', false); // assistant on = info-only notice, ping only on escalation (ticket-assistant.test.js)
  const adminCh = M.makeChannel(s.guild, 'مساعد-الإدارة');
  const sent = [];
  adminCh.send = async (p) => { sent.push(p); return M.makeMessage(adminCh); };
  const adminRole = M.makeRole(s.guild, 'Admin');
  settings.set(s.guild.id, 'roles.admin', [adminRole.id]);

  await s.click('ticket:modal:report', s.p2, { fields: { getTextInputValue: () => 'شكوى من عضو يسبّ' } });
  const ticket = repo.tickets.openByUser(s.guild.id, '2')[0];
  assert.ok(ticket?.channel_id);
  assert.strictEqual(sent.length, 1, 'exactly one staff notification');
  const payload = sent[0];
  assert.ok(payload.content.includes(`<@&${adminRole.id}>`), 'mentions admin role');
  assert.deepStrictEqual(payload.allowedMentions.roles, [adminRole.id]);
  const text = JSON.stringify(payload.embeds[0].data);
  assert.ok(text.includes('شكوى'), 'includes ticket type');
  assert.ok(text.includes('<@2>'), 'includes member');
  assert.ok(text.includes('شكوى من عضو يسبّ'), 'includes subject');
  assert.ok(text.includes(`<#${ticket.channel_id}>`), 'links the ticket channel');
});

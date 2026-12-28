'use strict';
/** 2026-12-28: every feature added today has a dashboard setting that is enforced. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const defaults = require('../src/config/defaults');
const { buildSchema, validatePatch } = require('../src/dashboard/schema');
const { settings } = require('../src/db/repositories');
const welcome = require('../src/systems/welcome');
const voiceAi = require('../src/systems/voiceAi');
const ticketAssistant = require('../src/systems/ticketAssistant');
const tickets = require('../src/systems/tickets');

const NEW = ['welcome.showInviter', 'leave.destination', 'tickets.notifyStaff', 'tickets.staffChannelId',
  'voiceAi.smartInterruption', 'voiceAi.adminCommands'];
const appJs = fs.readFileSync(path.join(__dirname, '..', 'src/dashboard/public/app.js'), 'utf8');

test('new settings exist in defaults, schema (validated) and dashboard UI', () => {
  assert.equal(defaults.welcome.showInviter, true);
  assert.equal(defaults.leave.destination, 'news');
  assert.equal(defaults.tickets.notifyStaff, true);
  assert.equal(defaults.tickets.staffChannelId, null);
  assert.equal(defaults.voiceAi.smartInterruption, true);
  assert.equal(defaults.voiceAi.adminCommands, true);
  const schema = buildSchema([]);
  const ctx = { channels: [{ id: '111111111111111111', type: 0 }], roles: [], commandNames: [], guildId: '999999999999999999' };
  const out = validatePatch({ 'welcome.showInviter': false, 'leave.destination': 'leave', 'tickets.notifyStaff': false,
    'tickets.staffChannelId': '111111111111111111', 'voiceAi.smartInterruption': false, 'voiceAi.adminCommands': false }, schema, ctx);
  assert.equal(out.length, 6);
  assert.throws(() => validatePatch({ 'leave.destination': 'dm' }, schema, ctx));
  for (const p of NEW) assert.ok(appJs.includes(`'${p}'`), `UI missing ${p}`);
});

test('welcome.showInviter off hides the inviter line', () => {
  settings.set('g-inv', 'welcome.showInviter', true); // reset persisted state
  const member = { guild: { id: 'g-inv' }, id: 'u1' };
  const invite = { tracked: true, inviterId: '222222222222222222', inviterBot: false };
  assert.ok(welcome.inviteLine(member, invite).includes('222222222222222222'));
  settings.set('g-inv', 'welcome.showInviter', false);
  assert.equal(welcome.inviteLine(member, invite), '');
});

function fakeGuild(channels) {
  return { id: 'g-leave', channels: { cache: new Map(channels.map((c) => [c.id, c])), fetch: async () => {} },
    members: { me: { id: 'bot1' }, fetchMe: async () => {} } };
}
const chan = (id, name) => ({ id, name, type: 0, isTextBased: () => true,
  permissionsFor: () => ({ has: () => true }), permissionOverwrites: { edit: async () => {} } });

test('leave.destination chooses news (default) or leave channel first', async () => {
  const news = chan('111111111111111111', '📰・news');
  const leave = chan('222222222222222222', '👋・goodbye');
  const guild = fakeGuild([news, leave]);
  const member = { guild, id: 'u1' };
  const base = { channels: { news: news.id, leave: leave.id }, leave: { enabled: true, destination: 'news' } };
  assert.equal((await welcome.resolveLeaveChannel(member, base)).channel.id, news.id);
  const flipped = { channels: { news: news.id, leave: leave.id }, leave: { enabled: true, destination: 'leave' } };
  assert.equal((await welcome.resolveLeaveChannel(member, flipped)).channel.id, leave.id);
  // chosen place missing -> falls back to the other, never silent
  const onlyLeave = fakeGuild([leave]);
  const s2 = { channels: { news: null, leave: leave.id }, leave: { enabled: true, destination: 'news' } };
  assert.equal((await welcome.resolveLeaveChannel({ guild: onlyLeave, id: 'u1' }, s2)).channel.id, leave.id);
});

test('tickets.staffChannelId wins; notifyStaff off sends nothing', async () => {
  const chosen = { ...chan('333333333333333333', 'ticket-alerts'), send: async () => { throw new Error('must not send'); } };
  const guild = fakeGuild([chosen]);
  const s = { tickets: { staffChannelId: chosen.id }, channels: {} };
  assert.equal(ticketAssistant.findStaffChannel(guild, s).id, chosen.id);
  settings.set('g-tix', 'tickets.notifyStaff', false);
  const g2 = { ...fakeGuild([chosen]), id: 'g-tix' };
  assert.equal(await tickets.notifyStaff(g2, { id: 1 }, chosen, { id: 'u1' }, 'support', 'x'), null);
});

test('voiceAi.adminCommands off removes voice order tools; smartInterruption gates noise', () => {
  const on = voiceAi.buildSetup({ model: 'm', adminCommands: true });
  const namesOn = on.setup.tools[0].functionDeclarations.map((f) => f.name);
  assert.ok(namesOn.includes('execute_admin_command'));
  const off = voiceAi.buildSetup({ model: 'm', adminCommands: false });
  const namesOff = off.setup.tools[0].functionDeclarations.map((f) => f.name);
  assert.ok(!namesOff.includes('execute_admin_command') && !namesOff.includes('confirm_admin_command'));
  assert.ok(namesOff.includes('get_server_info'));
  assert.equal(voiceAi.shouldInterrupt({ modelSpeaking: true, sustainedMs: 100, rms: 500, smart: true }), false);
  assert.equal(voiceAi.shouldInterrupt({ modelSpeaking: true, sustainedMs: 100, rms: 500, smart: false }), true);
  assert.equal(voiceAi.shouldInterrupt({ modelSpeaking: true, sustainedMs: 600, rms: 500, smart: true }), true);
});

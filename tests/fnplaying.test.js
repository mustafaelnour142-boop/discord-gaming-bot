'use strict';
/** "Who is playing Fortnite now" panel: presence + manual detection, edit-only-on-change, buttons + cooldowns, setup command, intent resolution. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection, IntentsBitField, GatewayIntentBits, ActivityType } = require('discord.js');
const M = require('./_mocks');
const settings = require('../src/db/repositories/settings');
const sys = require('../src/systems/fnplaying');
const cmd = require('../src/commands/gaming/playing');
const { loadCommands, loadComponentHandlers } = require('../src/handlers/loader');

const noPerms = { has: () => false, any: () => false };
const fortnite = (since) => ({ activities: [{ type: ActivityType.Playing, name: 'Fortnite', timestamps: { start: new Date(since) }, createdTimestamp: since }] });

function world({ presence = false } = {}) {
  sys._reset();
  const guild = M.makeGuild(); guild.ownerId = '1';
  const board = M.makeChannel(guild, 'fortnite'); board.permissionsFor = () => ({ has: () => true });
  guild.members.me = { id: '0', permissions: { has: () => true }, roles: { highest: { position: 50 } } };
  const msgs = new Map(); const log = { posted: [], edits: [], pins: 0, deleted: [] };
  board.send = async (p) => { const m = M.makeMessage(board); m.payload = p; msgs.set(m.id, m); log.posted.push(p); m.pin = async () => { log.pins++; }; return m; };
  board.messages = {
    fetch: async (id) => msgs.get(id) || null,
    edit: async (id, p) => { if (!msgs.has(id)) { const e = new Error('Unknown Message'); e.code = 10008; throw e; } log.edits.push(p); msgs.get(id).payload = p; },
    delete: async (id) => { log.deleted.push(id); msgs.delete(id); },
  };
  const client = M.makeClient(new Collection(loadCommands()));
  client.options = { intents: new IntentsBitField(presence ? [GatewayIntentBits.Guilds, GatewayIntentBits.GuildPresences] : [GatewayIntentBits.Guilds]) };
  client.guilds.cache.set(guild.id, guild);
  const member = (id, flags = false) => { const m = M.makeMember(guild, M.makeUser(id, 'p' + id)); m.permissions = { has: () => flags, any: () => flags }; return m; };
  const click = (action, who) => {
    const i = M.makeInteraction({ client, guild, member: who, channel: board, commandName: 'x', options: M.makeOptions({}) });
    i.isChatInputCommand = () => false; i.isButton = () => true; i.customId = 'fnp:' + action;
    return i;
  };
  const press = async (action, who) => { const i = click(action, who); await sys.handleComponent(i, { action, args: [] }, client); return i; };
  return { guild, board, client, member, msgs, log, click, press, settings: () => settings.get(guild.id).playing };
}
const desc = (w) => w.log.posted.at(-1).embeds[0].data.description;

test('button handlers are registered under the fnp prefix; commands load', () => {
  const cmds = loadCommands(); assert.ok(cmds.has('playing')); assert.ok(cmds.has('fnai'));
  assert.ok(loadComponentHandlers(cmds).has('fnp'));
});

test('presence ON: members whose activity is Fortnite are listed with their start time; others and bots are not', () => {
  const w = world({ presence: true }); const t0 = Date.now() - 25 * 60_000;
  const a = w.member('10'); a.presence = fortnite(t0);
  const b = w.member('11'); b.presence = { activities: [{ type: ActivityType.Playing, name: 'Minecraft' }] };
  const c = w.member('12'); c.presence = fortnite(t0); c.user.bot = true;
  w.member('13');
  const list = sys.playersOf(w.guild, w.client);
  assert.deepStrictEqual(list.map((p) => [p.id, p.source, p.since]), [['10', 'auto', t0]]);
});

test('presence OFF: presence data is ignored, only manual entries count', () => {
  const w = world({ presence: false });
  const a = w.member('10'); a.presence = fortnite(Date.now());
  assert.strictEqual(sys.playersOf(w.guild, w.client).length, 0);
  settings.set(w.guild.id, 'playing.manual', { 10: Date.now() - 1000, 999: Date.now() });
  assert.deepStrictEqual(sys.playersOf(w.guild, w.client).map((p) => [p.id, p.source]), [['10', 'manual']], 'non-members dropped');
});

test('manual entries expire after 4 hours', () => {
  const w = world(); w.member('10');
  settings.set(w.guild.id, 'playing.manual', { 10: Date.now() - 5 * 3600_000 });
  assert.strictEqual(sys.playersOf(w.guild, w.client).length, 0);
});

test('setup posts + pins the panel with both buttons; embed explains the mode', async () => {
  const w = world({ presence: false });
  const r = await sys.setup(w.guild, w.board, w.client);
  assert.strictEqual(r.result, 'posted'); assert.strictEqual(w.log.posted.length, 1); assert.strictEqual(w.log.pins, 1);
  const row = w.log.posted[0].components[0].toJSON().components;
  assert.deepStrictEqual(row.map((b) => b.custom_id), ['fnp:ask', 'fnp:toggle']);
  assert.ok(row[0].label.includes('أبغى ألعب')); assert.ok(row[1].label.includes('أنا ألعب الحين'));
  assert.match(w.log.posted[0].embeds[0].toJSON().footer.text, /الكشف التلقائي مطفي/);
  assert.strictEqual(w.settings().channelId, w.board.id);
});

test('panel edits ONLY when something changed; rapid changes are rate limited; deleted panel is re-posted', async () => {
  const w = world(); const u = w.member('10');
  await sys.setup(w.guild, w.board, w.client);
  assert.strictEqual(await sys.refresh(w.guild, w.client), 'same'); assert.strictEqual(w.log.edits.length, 0);
  await w.press('toggle', u);
  assert.strictEqual(await sys.refresh(w.guild, w.client), 'later', 'min gap between edits'); assert.strictEqual(w.log.edits.length, 0);
  assert.strictEqual(await sys.refresh(w.guild, w.client, { force: true }), 'edited'); assert.strictEqual(w.log.edits.length, 1);
  assert.match(w.log.edits[0].embeds[0].data.description, /<@10>/);
  assert.strictEqual(await sys.refresh(w.guild, w.client, { force: true }), 'edited');
  w.msgs.clear();
  assert.strictEqual(await sys.refresh(w.guild, w.client, { force: true }), 'posted'); assert.strictEqual(w.log.posted.length, 2);
  assert.ok(w.settings().messageId);
});

test('presence mode change or start-time change counts as a change (signature)', () => {
  const p = [{ id: '1', since: 120_000, source: 'auto' }];
  assert.notStrictEqual(sys.signature(p, true), sys.signature(p, false));
  assert.notStrictEqual(sys.signature(p, true), sys.signature([{ ...p[0], since: 300_000 }], true));
  assert.strictEqual(sys.signature(p, true), sys.signature([{ ...p[0], since: 120_500 }], true), 'sub-minute jitter ignored');
});

test('toggle button: on, off, auto-detected members are told they need not press', async () => {
  const w = world({ presence: true }); const u = w.member('10');
  let i = await w.press('toggle', u);
  assert.match(i.replies[0].content, /سجلتك/); assert.ok(settings.get(w.guild.id).playing.manual['10']);
  i = await w.press('toggle', u); assert.match(i.replies[0].content, /خلصت/); assert.strictEqual(settings.get(w.guild.id).playing.manual['10'], undefined);
  const a = w.member('11'); a.presence = fortnite(Date.now() - 60_000);
  i = await w.press('toggle', a); assert.match(i.replies[0].content, /تلقائيًا/);
  sys._reset();
});

test('"🎮 أبغى ألعب": nobody else playing -> private hint; otherwise pings the players publicly; cooldowns stop spam', async () => {
  const w = world(); const asker = w.member('10'); const p1 = w.member('11'); const p2 = w.member('12'); const other = w.member('13');
  let i = await w.press('ask', asker);
  assert.match(i.replies[0].content, /ما فيه أحد/); assert.ok(i.replies[0].flags, 'ephemeral');
  settings.set(w.guild.id, 'playing.manual', { 10: Date.now(), 11: Date.now() - 600_000, 12: Date.now() - 300_000 });
  i = await w.press('ask', asker);
  assert.match(i.replies[0].content, /<@10> يبغى يلعب/); assert.match(i.replies[0].content, /<@11> <@12>/); assert.ok(!i.replies[0].content.includes('<@10> <@'), 'asker not pinged as a player');
  assert.deepStrictEqual(i.replies[0].allowedMentions, { users: ['10', '11', '12'], parse: [] });
  assert.ok(!i.replies[0].flags, 'public');
  i = await w.press('ask', asker); assert.match(i.replies[0].content, /انتظر/); assert.ok(i.replies[0].flags);
  i = await w.press('ask', other); assert.match(i.replies[0].content, /فيه نداء قبل شوي/);
});

test('panel lists at most 20 players and shows the overflow', () => {
  const players = Array.from({ length: 25 }, (_, n) => ({ id: String(100 + n), since: Date.now(), source: 'auto' }));
  const d = sys.panelEmbed('g', players, true).toJSON().description;
  assert.strictEqual(d.split('\n').length, 21); assert.match(d, /5\*\* غيرهم/);
  assert.match(d, /<t:\d+:R>/, 'relative timestamps keep durations fresh without edits');
});

test('/playing: staff only; setup defaults to the saved Fortnite channel; status reports detection mode; remove deletes the panel', async () => {
  const w = world({ presence: false });
  settings.set(w.guild.id, 'fnpack.channelId', w.board.id);
  const run = async (sub, values, staff = true) => {
    const mem = w.member(staff ? '77' : '78', staff);
    const i = M.makeInteraction({ client: w.client, guild: w.guild, member: mem, channel: w.board, commandName: 'playing', options: M.makeOptions({ sub, values }) });
    await cmd.execute(i, w.client); return i;
  };
  await assert.rejects(() => run('setup', {}, false), (e) => e.isUserError);
  const s = await run('setup', {});
  assert.strictEqual(w.log.posted.length, 1); assert.match(JSON.stringify(s.replies), /الكشف التلقائي مطفي/);
  assert.match(JSON.stringify((await run('status', {})).replies), /مطفي — الأزرار اليدوية/);
  await run('remove', {}); assert.strictEqual(w.log.deleted.length, 1); assert.strictEqual(w.settings().enabled, false); assert.strictEqual(w.settings().channelId, null);
});

test('tick: first run posts the panel in the saved Fortnite channel exactly once, later ticks only edit on change; /playing remove stops it', async () => {
  const w = world(); settings.set(w.guild.id, 'fnpack.channelId', w.board.id);
  await sys.tick(w.client); assert.strictEqual(w.log.posted.length, 1);
  await sys.tick(w.client); assert.strictEqual(w.log.posted.length, 1); assert.strictEqual(w.log.edits.length, 0);
  await sys.remove(w.guild); await sys.tick(w.client); assert.strictEqual(w.log.posted.length, 1, 'stays removed');
});

test('presence update: only Fortnite start/stop schedules a refresh', () => {
  const w = world({ presence: true }); settings.set(w.guild.id, 'playing.channelId', w.board.id);
  const mk = (act) => ({ guild: w.guild, user: { bot: false }, activities: act ? [{ type: ActivityType.Playing, name: act }] : [] });
  const before = Date.now();
  sys.onPresenceUpdate(w.client, mk('Spotify'), mk('Minecraft'));
  sys.onPresenceUpdate(w.client, mk(null), mk('Fortnite'));
  sys.onPresenceUpdate(w.client, mk('Fortnite'), mk(null));
  sys._reset(); assert.ok(Date.now() - before < 1000);
});

test('resolveIntents: Presence requested only when the application flags confirm it (or ENABLE_PRESENCE=true when flags are unreadable)', async () => {
  const idx = require('../src/index.js'); const realFetch = global.fetch;
  const withFlags = async (flags, env) => {
    if (env === undefined) delete process.env.ENABLE_PRESENCE; else process.env.ENABLE_PRESENCE = env;
    global.fetch = async () => (flags === null ? { ok: false, status: 500, headers: { get: () => null } } : { ok: true, status: 200, json: async () => ({ flags }) });
    return (await idx.resolveIntents()).includes(GatewayIntentBits.GuildPresences);
  };
  const PRES = 1 << 12; const MEMBERS = 1 << 14; const CONTENT = 1 << 18;
  try {
    assert.strictEqual(await withFlags(MEMBERS, undefined), false, 'toggle off in the portal -> never requested');
    assert.strictEqual(await withFlags(MEMBERS | PRES, undefined), true, 'toggle on -> requested without any env var');
    assert.strictEqual(await withFlags(MEMBERS | PRES | CONTENT, 'false'), false, 'ENABLE_PRESENCE=false wins');
    assert.strictEqual(await withFlags(MEMBERS, 'true'), false, 'env true cannot override a disabled portal toggle');
    assert.strictEqual(await withFlags(null, undefined), false, 'flags unreadable + no env -> not guessed');
    assert.strictEqual(await withFlags(null, 'true'), true);
    const ints = async (flags) => { global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ flags }) }); return idx.resolveIntents(); };
    assert.ok(!(await ints(MEMBERS)).includes(GatewayIntentBits.MessageContent), 'MessageContent never requested when disabled');
  } finally { global.fetch = realFetch; delete process.env.ENABLE_PRESENCE; }
});

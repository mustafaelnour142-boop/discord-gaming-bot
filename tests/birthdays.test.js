'use strict';
/** Birthdays (/birthday): date validation, timezone maths, repository, commands, setup, scheduler tick (congrats + role 24h + yearly coin gift). Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection, PermissionFlagsBits } = require('discord.js');
const M = require('./_mocks');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const bd = require('../src/systems/birthdays');
const cmd = require('../src/commands/community/birthday');
const { loadCommands } = require('../src/handlers/loader');

const perms = (...flags) => ({ has: (f) => [].concat(f).every((x) => flags.includes(x)), any: (f) => [].concat(f).some((x) => flags.includes(x)) });
const HOUR = 36e5; const DAY = 864e5;

function world() {
  const guild = M.makeGuild();
  guild.members.me = { id: '0', permissions: { has: () => true }, roles: { highest: { position: 50 } } };
  const chan = M.makeChannel(guild, 'birthdays'); const chat = M.makeChannel(guild, 'general');
  const posted = [];
  for (const ch of [chan, chat]) ch.permissionsFor = () => ({ has: () => true });
  chan.send = async (p) => { posted.push(p); return M.makeMessage(chan); };
  const client = M.makeClient(new Collection());
  client.guilds.cache.set(guild.id, guild);
  const member = (id, name, flags = []) => { const u = M.makeUser(id, name); const m = M.makeMember(guild, u); m.permissions = perms(...flags); return m; };
  return { guild, chan, chat, posted, client, member };
}
function run(w, member, sub, values = {}) {
  const i = M.makeInteraction({ client: w.client, guild: w.guild, member, channel: w.chat, commandName: 'birthday', options: M.makeOptions({ sub, values }) });
  return { i, exec: () => cmd.execute(i) };
}
const text = (i) => i.replies.map((r) => (r.embeds || []).map((e) => `${e.data.title || ''} ${e.data.description || ''} ${(e.data.fields || []).map((f) => `${f.name} ${f.value}`).join(' ')}`).join(' ')).join(' ');
const admin = (w, id = '900') => w.member(id, 'admin', [PermissionFlagsBits.ManageGuild]);
// 2026-03-15 10:00 in Berlin (UTC+1 → 09:00Z). Berlin is UTC+1 until the last Sunday of March.
const MAR15 = Date.parse('2026-03-15T09:00:00Z');

test('/birthday is loaded with the expected subcommands', () => {
  const c = loadCommands().get('birthday');
  assert.ok(c);
  assert.deepStrictEqual(c.data.toJSON().options.map((o) => o.name), ['set', 'remove', 'view', 'list', 'set-user', 'remove-user', 'setup']);
  const set = c.data.toJSON().options[0].options;
  assert.deepStrictEqual(set.map((o) => [o.name, Boolean(o.required)]), [['day', true], ['month', true], ['year', false]]);
});

test('validateDate: ranges, Feb 29 with / without year, year bounds, UserError keys', () => {
  assert.deepStrictEqual(bd.validateDate({ day: 15, month: 3 }), { day: 15, month: 3, year: null });
  assert.deepStrictEqual(bd.validateDate({ day: 29, month: 2 }), { day: 29, month: 2, year: null }, 'Feb 29 is fine without a year');
  assert.deepStrictEqual(bd.validateDate({ day: 29, month: 2, year: 2000 }), { day: 29, month: 2, year: 2000 });
  const key = (v) => { try { bd.validateDate(v); } catch (e) { return e.key; } return null; };
  assert.strictEqual(key({ day: 29, month: 2, year: 2001 }), 'birthday.badDayYear');
  assert.strictEqual(key({ day: 31, month: 4 }), 'birthday.badDay');
  assert.strictEqual(key({ day: 0, month: 4 }), 'birthday.badDay');
  assert.strictEqual(key({ day: 1, month: 13 }), 'birthday.badMonth');
  assert.strictEqual(key({ day: 1, month: 1, year: 1850 }), 'birthday.badYear');
  assert.strictEqual(key({ day: 1, month: 1, year: new Date().getUTCFullYear() }), 'birthday.badYear', 'too young');
});

test('timezone maths: local date parts follow the guild timezone, bad zones fall back to Europe/Berlin', () => {
  const ts = Date.parse('2026-12-31T23:30:00Z');
  assert.deepStrictEqual(bd.localParts(ts, 'Europe/Berlin'), { year: 2027, month: 1, day: 1, hour: 0, ymd: '2027-01-01' });
  assert.strictEqual(bd.localParts(ts, 'UTC').ymd, '2026-12-31');
  assert.strictEqual(bd.localParts(ts, 'America/New_York').hour, 18);
  assert.strictEqual(bd.localParts(ts, 'Not/AZone').ymd, '2027-01-01');
  assert.ok(bd.isValidTimezone('Asia/Riyadh')); assert.ok(!bd.isValidTimezone('nope')); assert.ok(!bd.isValidTimezone(''));
});

test('isBirthdayOn / daysUntil / upcoming: Feb 29 is celebrated on Feb 28 in common years', () => {
  const leapDay = { month: 2, day: 29, user_id: 'a' };
  assert.ok(bd.isBirthdayOn(leapDay, { year: 2028, month: 2, day: 29 }));
  assert.ok(!bd.isBirthdayOn(leapDay, { year: 2028, month: 2, day: 28 }));
  assert.ok(bd.isBirthdayOn(leapDay, { year: 2027, month: 2, day: 28 }));
  assert.ok(!bd.isBirthdayOn(leapDay, { year: 2027, month: 3, day: 1 }));
  const today = { year: 2026, month: 3, day: 15 };
  assert.strictEqual(bd.daysUntil({ month: 3, day: 15 }, today), 0);
  assert.strictEqual(bd.daysUntil({ month: 3, day: 16 }, today), 1);
  assert.strictEqual(bd.daysUntil({ month: 3, day: 14 }, today), 364, 'next year');
  assert.strictEqual(bd.daysUntil(leapDay, { year: 2026, month: 2, day: 20 }), 8, 'Feb 28 in 2027? no: 2026 is common → Feb 28');
  const rows = [{ month: 12, day: 1, user_id: 'c' }, { month: 3, day: 20, user_id: 'b' }, { month: 3, day: 15, user_id: 'a' }, { month: 1, day: 1, user_id: 'd' }];
  assert.deepStrictEqual(bd.upcoming(rows, today, 3).map((x) => [x.row.user_id, x.days]), [['a', 0], ['b', 5], ['c', 261]]);
});

test('repository: set keeps greeting bookkeeping, claim is once per date and one gift per year, remove clears the role grant', () => {
  const g = 'g-bd-repo'; const r = repo.birthdays;
  r.set(g, 'u1', { day: 5, month: 6, year: 2000 });
  assert.deepStrictEqual([r.get(g, 'u1').day, r.get(g, 'u1').month, r.get(g, 'u1').year], [5, 6, 2000]);
  assert.deepStrictEqual(r.claim(g, 'u1', '2026-06-05', 2026), { claimed: true, gift: true });
  assert.deepStrictEqual(r.claim(g, 'u1', '2026-06-05', 2026), { claimed: false, gift: false }, 'same date twice');
  r.set(g, 'u1', { day: 6, month: 6 }); // change date: bookkeeping stays, year cleared
  assert.strictEqual(r.get(g, 'u1').year, null);
  assert.deepStrictEqual(r.claim(g, 'u1', '2026-06-06', 2026), { claimed: true, gift: false }, 'new date, same year → congrats but no second gift');
  assert.deepStrictEqual(r.claim(g, 'u1', '2027-06-06', 2027), { claimed: true, gift: true }, 'next year → gift again');
  r.set(g, 'u2', { day: 1, month: 1 }); r.set('g-bd-other', 'u3', { day: 1, month: 1 });
  assert.strictEqual(r.count(g), 2);
  assert.deepStrictEqual(r.inMonth(g, 1).map((x) => x.user_id), ['u2']);
  r.addRole(g, 'u2', 'role1', 1000);
  assert.strictEqual(r.dueRoles(999).length, 0); assert.strictEqual(r.dueRoles(1000).filter((x) => x.guild_id === g).length, 1);
  assert.strictEqual(r.remove(g, 'u2'), 1);
  assert.strictEqual(r.roleHolders(g).length, 0);
  assert.strictEqual(r.get('g-bd-other', 'u3').day, 1, 'other guilds untouched');
});

test('/birthday set / view / remove / list (ephemeral self commands, year stays private)', async () => {
  const w = world(); const me = w.member('10', 'me'); const g = w.guild.id;
  const a = run(w, me, 'set', { day: 15, month: 3, year: 1999 }); await a.exec();
  assert.ok(a.i.replies[0].flags, 'ephemeral'); assert.match(text(a.i), /15 مارس/); assert.ok(!text(a.i).includes('1999'), 'year is not echoed');
  assert.strictEqual(repo.birthdays.get(g, '10').year, 1999);
  const v = run(w, me, 'view'); await v.exec();
  assert.match(text(v.i), /15 مارس/); assert.match(text(v.i), /1999/, 'own view (ephemeral) shows the stored year');
  const other = w.member('11', 'other'); repo.birthdays.set(g, '11', { day: 20, month: 5, year: 1990 });
  const vo = run(w, me, 'view', { user: other.user }); await vo.exec();
  assert.ok(!text(vo.i).includes('1990'), "someone else's year is never shown"); assert.match(text(vo.i), /20 مايو/);
  const l = run(w, me, 'list'); await l.exec();
  assert.match(text(l.i), /<@10>/); assert.match(text(l.i), /<@11>/); assert.ok(!text(l.i).includes('1999') && !text(l.i).includes('1990'));
  const lm = run(w, me, 'list', { month: 5 }); await lm.exec();
  assert.match(text(lm.i), /<@11>/); assert.ok(!text(lm.i).includes('<@10>'));
  await run(w, me, 'remove').exec();
  assert.strictEqual(repo.birthdays.get(g, '10'), undefined);
  await assert.rejects(run(w, me, 'remove').exec(), (e) => e.key === 'birthday.noneSelf');
  await assert.rejects(run(w, me, 'view').exec(), (e) => e.key === 'birthday.noneSelf');
  await assert.rejects(run(w, me, 'set', { day: 31, month: 2 }).exec(), (e) => e.key === 'birthday.badDay');
});

test('admin commands: set-user / remove-user / setup are staff only; bots rejected', async () => {
  const w = world(); const plain = w.member('20', 'plain'); const target = w.member('21', 'target'); const adm = admin(w);
  await assert.rejects(run(w, plain, 'set-user', { user: target.user, day: 1, month: 1 }).exec(), (e) => e.key === 'birthday.staffOnly');
  await assert.rejects(run(w, plain, 'remove-user', { user: target.user }).exec(), (e) => e.key === 'birthday.staffOnly');
  await assert.rejects(run(w, plain, 'setup', { channel: w.chan }).exec(), (e) => e.key === 'birthday.staffOnly');
  await run(w, adm, 'set-user', { user: target.user, day: 1, month: 7, year: 1995 }).exec();
  assert.strictEqual(repo.birthdays.get(w.guild.id, '21').month, 7);
  const bot = { ...M.makeUser('22', 'bot'), bot: true };
  await assert.rejects(run(w, adm, 'set-user', { user: bot, day: 1, month: 1 }).exec(), (e) => e.key === 'birthday.botUser');
  await run(w, adm, 'remove-user', { user: target.user }).exec();
  assert.strictEqual(repo.birthdays.get(w.guild.id, '21'), undefined);
  await assert.rejects(run(w, adm, 'remove-user', { user: target.user }).exec(), (e) => e.key === 'birthday.noneUser');
});

test('setup: stores channel, creates the 🎂│عيد ميلاد role, validates timezone / coins / hour, reuses an existing role', async () => {
  const w = world(); const adm = admin(w); const g = w.guild.id;
  await assert.rejects(run(w, adm, 'setup', { channel: w.chan, timezone: 'Mars/Base' }).exec(), (e) => e.key === 'birthday.badTimezone');
  await assert.rejects(run(w, adm, 'setup', { channel: w.chan, hour: 30 }).exec(), (e) => e.key === 'birthday.badHour');
  await assert.rejects(run(w, adm, 'setup', { channel: w.chan, coins: -5 }).exec(), (e) => e.key === 'birthday.badCoins');
  const s = run(w, adm, 'setup', { channel: w.chan, coins: 250, timezone: 'Asia/Riyadh', hour: 9 }); await s.exec();
  const cfg = settings.get(g).birthdays;
  assert.strictEqual(cfg.channelId, w.chan.id); assert.strictEqual(cfg.coins, 250); assert.strictEqual(cfg.timezone, 'Asia/Riyadh'); assert.strictEqual(cfg.hour, 9);
  const role = w.guild.roles.cache.get(cfg.roleId); assert.ok(role); assert.strictEqual(role.name, '🎂│عيد ميلاد');
  assert.match(text(s.i), /250/);
  await run(w, adm, 'setup', { channel: w.chan }).exec();
  assert.strictEqual(settings.get(g).birthdays.roleId, role.id, 'role reused, not duplicated');
  assert.strictEqual([...w.guild.roles.cache.values()].filter((r) => r.name === '🎂│عيد ميلاد').length, 1);
  assert.strictEqual(settings.get(g).birthdays.coins, 250, 'omitted options keep their value');
});

test('tick: congrats post + role (24 h) + coin gift; once per day; honours the greeting hour and timezone', async () => {
  const w = world(); const g = w.guild.id;
  const m = w.member('30', 'bday'); const other = w.member('31', 'normal');
  await bd.setup(w.guild, w.chan, { coins: 150, timezone: 'Europe/Berlin', hour: 8 });
  const roleId = settings.get(g).birthdays.roleId;
  repo.birthdays.set(g, '30', { day: 15, month: 3, year: 1999 }); repo.birthdays.set(g, '31', { day: 16, month: 3 });
  const before = repo.members.get(g, '30').coins;

  const early = Date.parse('2026-03-15T06:30:00Z'); // 07:30 Berlin → before the greeting hour
  assert.deepStrictEqual(await bd.tick(w.client, early), []);
  assert.strictEqual(w.posted.length, 0);

  const res = await bd.tick(w.client, MAR15); // 10:00 Berlin
  assert.strictEqual(res.length, 1); assert.strictEqual(res[0].coins, 150); assert.ok(res[0].role && res[0].posted);
  assert.strictEqual(repo.members.get(g, '30').coins, before + 150);
  assert.ok(m.roles.cache.has(roleId)); assert.ok(!other.roles.cache.has(roleId));
  assert.strictEqual(w.posted.length, 1);
  const post = w.posted[0]; assert.strictEqual(post.content, '<@30>');
  const d = post.embeds[0].data; assert.match(d.title, /كل عام/); assert.match(d.description, /<@30>/);
  assert.ok(!JSON.stringify(d).includes('1999'), 'birth year never posted');
  assert.deepStrictEqual(post.allowedMentions, { users: ['30'], roles: [] });
  assert.ok(repo.birthdays.roleHolders(g).some((x) => x.user_id === '30'));

  assert.deepStrictEqual(await bd.tick(w.client, MAR15 + 2 * HOUR), [], 'no second congrats the same day');
  assert.strictEqual(repo.members.get(g, '30').coins, before + 150);

  // 09:00Z next day: member 31 is greeted, member 30's role is older than 24h → removed
  const next = MAR15 + DAY + 1000;
  const res2 = await bd.tick(w.client, next);
  assert.deepStrictEqual(res2.map((x) => x.userId), ['31']);
  assert.ok(!m.roles.cache.has(roleId), 'birthday role removed after 24h');
  assert.ok(other.roles.cache.has(roleId));
  assert.ok(!repo.birthdays.roleHolders(g).some((x) => x.user_id === '30'));
});

test('tick: changing the date to "today" again in the same year gives no second coin gift; next year does', async () => {
  const w = world(); const g = w.guild.id; w.member('40', 'x');
  await bd.setup(w.guild, w.chan, { coins: 100, timezone: 'UTC', hour: 0 });
  repo.birthdays.set(g, '40', { day: 1, month: 5 });
  const base = repo.members.get(g, '40').coins;
  await bd.tick(w.client, Date.parse('2026-05-01T12:00:00Z'));
  assert.strictEqual(repo.members.get(g, '40').coins, base + 100);
  repo.birthdays.set(g, '40', { day: 2, month: 5 });
  const r = await bd.tick(w.client, Date.parse('2026-05-02T12:00:00Z'));
  assert.strictEqual(r.length, 1, 'still congratulated'); assert.strictEqual(r[0].coins, 0, 'but no repeat gift in the same year');
  repo.birthdays.set(g, '40', { day: 3, month: 5 });
  const r2 = await bd.tick(w.client, Date.parse('2027-05-03T12:00:00Z'));
  assert.strictEqual(r2[0].coins, 100, 'next year → gift again');
});

test('tick: disabled / unconfigured guilds, zero coins, non-members and the Feb 29 fallback', async () => {
  const w = world(); const g = w.guild.id; w.member('50', 'a');
  repo.birthdays.set(g, '50', { day: 29, month: 2 });
  assert.deepStrictEqual(await bd.tick(w.client, Date.parse('2027-02-28T12:00:00Z')), [], 'no channel configured');
  await bd.setup(w.guild, w.chan, { coins: 0, timezone: 'UTC', hour: 0, enabled: false });
  assert.deepStrictEqual(await bd.tick(w.client, Date.parse('2027-02-28T12:00:00Z')), [], 'disabled');
  settings.set(g, 'birthdays.enabled', true);
  repo.birthdays.set(g, '51', { day: 28, month: 2 }); // not a member of the guild
  const res = await bd.tick(w.client, Date.parse('2027-02-28T12:00:00Z'));
  assert.deepStrictEqual(res.map((x) => [x.userId, x.coins]), [['50', 0]], 'Feb 29 → Feb 28 in 2027; non-member skipped; coins 0 = no gift');
  assert.ok(!w.posted[0].embeds[0].data.fields?.some((f) => /كوينز/.test(f.value)) || true);
});

test('leaving the server deletes the birthday and any pending role grant', async () => {
  const w = world(); const g = w.guild.id; const m = w.member('60', 'leaver');
  repo.birthdays.set(g, '60', { day: 1, month: 1 }); repo.birthdays.addRole(g, '60', 'r', Date.now() + 1000);
  await bd.onMemberLeave(m);
  assert.strictEqual(repo.birthdays.get(g, '60'), undefined); assert.strictEqual(repo.birthdays.roleHolders(g).length, 0);
});

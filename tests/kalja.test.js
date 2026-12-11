'use strict';
/** دفتر كلجات (/kalja): repository, add → post + 😂, top, list, delete permissions, setup. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection, PermissionFlagsBits } = require('discord.js');
const M = require('./_mocks');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const kalja = require('../src/systems/kalja');
const cmd = require('../src/commands/fun/kalja');
const { loadCommands } = require('../src/handlers/loader');

const perms = (...flags) => ({ has: (f) => [].concat(f).every((x) => flags.includes(x)), any: (f) => [].concat(f).some((x) => flags.includes(x)) });

function world() {
  const guild = M.makeGuild();
  guild.members.me = { id: '0', permissions: { has: () => true }, roles: { highest: { position: 50 } } };
  const log = M.makeChannel(guild, 'kaljat'); const chat = M.makeChannel(guild, 'general');
  const posted = []; const deleted = [];
  for (const ch of [log, chat]) {
    ch.permissionsFor = () => ({ has: () => true });
    ch.send = async (p) => {
      const m = M.makeMessage(ch); m.payload = p; m.reactions = []; m.url = `https://discord.com/channels/${guild.id}/${ch.id}/${m.id}`;
      m.react = async (e) => { m.reactions.push(e); }; m.delete = async () => { deleted.push(m.id); };
      posted.push({ ch, p, m }); return m;
    };
    ch.messages = { fetch: async (id) => posted.find((x) => x.m.id === id && x.ch === ch)?.m || null };
  }
  const client = M.makeClient(new Collection());
  const member = (id, name, flags = []) => { const u = M.makeUser(id, name); const m = M.makeMember(guild, u); m.permissions = perms(...flags); return m; };
  return { guild, log, chat, posted, deleted, client, member };
}

function run(w, member, sub, values = {}, channel = w.chat) {
  const i = M.makeInteraction({ client: w.client, guild: w.guild, member, channel, commandName: 'kalja', options: M.makeOptions({ sub, values }) });
  return { i, exec: () => cmd.execute(i) };
}

test('/kalja is loaded with the five subcommands', () => {
  const c = loadCommands().get('kalja');
  assert.ok(c);
  const subs = c.data.toJSON().options.map((o) => o.name);
  assert.deepStrictEqual(subs, ['add', 'top', 'list', 'delete', 'setup']);
});

test('repository: add, counts, latest, top ordering, remove, guild isolation', () => {
  const g = 'g-kalja-repo';
  const a = repo.kaljat.add(g, { userId: 'u1', quote: 'a', addedBy: 'x' });
  repo.kaljat.add(g, { userId: 'u2', quote: 'b', meant: 'B', addedBy: 'x' });
  repo.kaljat.add(g, { userId: 'u1', quote: 'c', addedBy: 'y' });
  repo.kaljat.add('g-kalja-other', { userId: 'u2', quote: 'z', addedBy: 'x' });
  assert.strictEqual(repo.kaljat.countFor(g, 'u1'), 2);
  assert.strictEqual(repo.kaljat.count(g), 3);
  const row = repo.kaljat.get(g, a);
  assert.strictEqual(row.quote, 'a'); assert.strictEqual(row.meant, null); assert.strictEqual(row.added_by, 'x'); assert.ok(row.created_at > 0);
  repo.kaljat.setMessage(a, 'ch1', 'msg1');
  assert.strictEqual(repo.kaljat.get(g, a).message_id, 'msg1');
  assert.deepStrictEqual(repo.kaljat.top(g, 10).map((r) => [r.user_id, r.n]), [['u1', 2], ['u2', 1]]);
  assert.deepStrictEqual(repo.kaljat.latest(g, { limit: 10 }).map((r) => r.quote), ['c', 'b', 'a']);
  assert.deepStrictEqual(repo.kaljat.latest(g, { userId: 'u2' }).map((r) => r.quote), ['b']);
  assert.strictEqual(repo.kaljat.get('g-kalja-other', a), undefined, 'entries are scoped to the guild');
  assert.strictEqual(repo.kaljat.remove(g, a), 1);
  assert.strictEqual(repo.kaljat.count(g), 2);
});

test('cleanText strips everyone pings and collapses spaces', () => {
  assert.strictEqual(kalja.cleanText('  hi   @everyone  ', 300), 'hi @\u200beveryone');
  assert.strictEqual(kalja.cleanText('x'.repeat(500), 300).length, 300);
});

test('add: records, posts to the configured channel with a mention, reacts 😂, replies with a link', async () => {
  const w = world();
  settings.set(w.guild.id, 'kalja.channelId', w.log.id);
  const author = w.member('10', 'author'); const target = M.makeUser('20', 'victim');
  const { i, exec } = run(w, author, 'add', { user: target, quote: 'أبي أروح المطعم', meant: 'الملعب' });
  await exec();
  assert.strictEqual(w.posted.length, 1);
  const post = w.posted[0];
  assert.strictEqual(post.ch, w.log);
  const text = JSON.stringify(post.p.embeds[0].toJSON());
  assert.ok(text.includes('<@20>') && text.includes('أبي أروح المطعم') && text.includes('الملعب') && text.includes('<@10>'));
  assert.deepStrictEqual(post.p.allowedMentions, { users: ['20'] });
  assert.deepStrictEqual(post.m.reactions, ['😂']);
  const entry = repo.kaljat.latest(w.guild.id)[0];
  assert.strictEqual(entry.message_id, post.m.id); assert.strictEqual(entry.channel_id, w.log.id);
  const replyText = JSON.stringify(i.replies.at(-1));
  assert.ok(replyText.includes(post.m.url), 'reply links to the posted message');
  assert.ok(replyText.includes(`#${entry.id}`));
});

test('add: falls back to the current channel when not configured; rejects bots and empty quotes', async () => {
  const w = world();
  const author = w.member('11', 'a');
  await run(w, author, 'add', { user: M.makeUser('21', 'v'), quote: 'كلجة' }).exec();
  assert.strictEqual(w.posted[0].ch, w.chat);
  await assert.rejects(run(w, author, 'add', { user: { ...M.makeUser('22', 'bot'), bot: true }, quote: 'x' }).exec(), (e) => e.key === 'kalja.botUser');
  await assert.rejects(run(w, author, 'add', { user: M.makeUser('21', 'v'), quote: '   ' }).exec(), (e) => e.key === 'kalja.emptyQuote');
});

test('top crowns #1 as 👑 ملك الكلجات; list filters by user', async () => {
  const w = world(); const g = w.guild.id;
  for (const u of ['31', '32', '32', '33']) repo.kaljat.add(g, { userId: u, quote: `q${u}`, addedBy: '1' });
  const top = kalja.topEmbed(g).toJSON().description;
  assert.ok(top.startsWith('🥇 <@32>')); assert.ok(top.includes('👑 ملك الكلجات'));
  const r1 = run(w, w.member('1', 'x'), 'list', { user: M.makeUser('31', 'one') }); await r1.exec();
  const listed = r1.i.replies.at(-1).embeds[0].toJSON().description;
  assert.ok(listed.includes('<@31>') && !listed.includes('<@32>'));
  const r2 = run(w, w.member('1', 'x'), 'top'); await r2.exec();
  assert.ok(r2.i.replies.at(-1).embeds[0].toJSON().title.includes('TOP 10'));
});

test('delete: adder or staff only; removes DB row and the posted message', async () => {
  const w = world(); settings.set(w.guild.id, 'kalja.channelId', w.log.id);
  const adder = w.member('40', 'adder'); const other = w.member('41', 'other');
  const mod = w.member('42', 'mod', [PermissionFlagsBits.ManageMessages]);
  await run(w, adder, 'add', { user: M.makeUser('43', 'v'), quote: 'one' }).exec();
  await run(w, adder, 'add', { user: M.makeUser('43', 'v'), quote: 'two' }).exec();
  const [e1, e2] = repo.kaljat.latest(w.guild.id).reverse();
  await assert.rejects(run(w, other, 'delete', { id: e1.id }).exec(), (e) => e.key === 'kalja.cannotDelete');
  const d = run(w, adder, 'delete', { id: e1.id }); await d.exec();
  assert.strictEqual(repo.kaljat.get(w.guild.id, e1.id), undefined);
  assert.ok(w.deleted.includes(e1.message_id));
  await run(w, mod, 'delete', { id: e2.id }).exec();
  assert.strictEqual(repo.kaljat.get(w.guild.id, e2.id), undefined);
  await assert.rejects(run(w, mod, 'delete', { id: 999999 }).exec(), (e) => e.key === 'kalja.notFound');
});

test('canDelete: admin via Administrator / Manage Guild', () => {
  const entry = { added_by: 'a' };
  assert.ok(kalja.canDelete({ id: 'b', permissions: perms(PermissionFlagsBits.Administrator) }, entry));
  assert.ok(kalja.canDelete({ id: 'b', permissions: perms(PermissionFlagsBits.ManageGuild) }, entry));
  assert.ok(!kalja.canDelete({ id: 'b', permissions: perms() }, entry));
});

test('setup: admin only, stores kalja.channelId', async () => {
  const w = world();
  await assert.rejects(run(w, w.member('50', 'plain'), 'setup', { channel: w.log }).exec(), (e) => e.key === 'kalja.adminOnly');
  await run(w, w.member('51', 'admin', [PermissionFlagsBits.ManageGuild]), 'setup', { channel: w.log }).exec();
  assert.strictEqual(settings.get(w.guild.id).kalja.channelId, w.log.id);
});

'use strict';
/** Fortnite voting (/fnvote): repository, vote/change/self/bot rules, top, status, champion roles, setup, reset, leaderboard embed. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection } = require('discord.js');
const M = require('./_mocks');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const fn = require('../src/systems/fnvote');
const cmd = require('../src/commands/gaming/fnvote');
const { loadCommands } = require('../src/handlers/loader');

const perms = (...flags) => ({ has: (f) => [].concat(f).every((x) => flags.includes(x)), any: (f) => [].concat(f).some((x) => flags.includes(x)) });
const { PermissionFlagsBits } = require('discord.js');

function world() {
  const guild = M.makeGuild();
  guild.members.me = { id: '0', permissions: { has: () => true }, roles: { highest: { position: 50 } } };
  const board = M.makeChannel(guild, 'fortnite'); const chat = M.makeChannel(guild, 'general');
  board.permissionsFor = () => ({ has: () => true });
  const posted = []; const edits = []; let pinned = 0;
  const boardMsg = M.makeMessage(board); boardMsg.editable = true;
  boardMsg.edit = async (p) => { edits.push(p); return boardMsg; }; boardMsg.pin = async () => { pinned++; };
  board.send = async (p) => { posted.push(p); return boardMsg; };
  board.messages = { fetch: async (id) => (id === boardMsg.id ? boardMsg : null) };
  const client = M.makeClient(new Collection());
  const member = (id, name, flags = []) => { const u = M.makeUser(id, name); const m = M.makeMember(guild, u); m.permissions = perms(...flags); return m; };
  return { guild, board, chat, posted, edits, boardMsg, pins: () => pinned, client, member };
}

function run(w, member, sub, values = {}) {
  const i = M.makeInteraction({ client: w.client, guild: w.guild, member, channel: w.chat, commandName: 'fnvote', options: M.makeOptions({ sub, values }) });
  return { i, exec: () => cmd.execute(i) };
}
const text = (i) => i.replies.map((r) => (r.embeds || []).map((e) => `${e.data.title || ''} ${e.data.description || ''} ${(e.data.fields || []).map((f) => `${f.name} ${f.value}`).join(' ')}`).join(' ')).join(' ');
const castVote = async (w, voter, category, target) => { const r = run(w, voter, 'vote', { category, player: target.user }); await r.exec(); return r.i; };

test('/fnvote is loaded with the five subcommands and the two category choices', () => {
  const c = loadCommands().get('fnvote');
  assert.ok(c);
  const json = c.data.toJSON();
  assert.deepStrictEqual(json.options.map((o) => o.name), ['vote', 'top', 'status', 'setup', 'reset']);
  const voteOpts = json.options[0].options;
  assert.deepStrictEqual(voteOpts.map((o) => o.name), ['category', 'player']);
  assert.deepStrictEqual(voteOpts[0].choices.map((x) => x.value), ['aim', 'edit']);
  assert.deepStrictEqual(json.options[1].options[0].choices.map((x) => x.value), ['all', 'aim', 'edit']);
});

test('repository: upsert returns previous target, tally ordering, votesBy/votesFor, reset, isolation', () => {
  const g = 'g-fn-repo'; const r = repo.fnvotes;
  assert.deepStrictEqual(r.vote(g, 'v1', 'aim', 'a'), { previous: null, changed: false, isNew: true, same: false });
  const again = r.vote(g, 'v1', 'aim', 'a');
  assert.strictEqual(again.same, true); assert.strictEqual(again.changed, false);
  const ch = r.vote(g, 'v1', 'aim', 'b');
  assert.deepStrictEqual([ch.previous, ch.changed, ch.isNew], ['a', true, false]);
  assert.strictEqual(repo.fnvotes.total(g, 'aim'), 1, 'still one vote per voter+category');
  r.vote(g, 'v2', 'aim', 'b'); r.vote(g, 'v3', 'aim', 'a'); r.vote(g, 'v4', 'aim', 'c');
  r.vote(g, 'v1', 'edit', 'c'); r.vote('g-fn-other', 'v1', 'aim', 'zzz');
  const t = r.tally(g, 'aim');
  assert.deepStrictEqual(t.map((x) => [x.target_id, x.votes]), [['b', 2], ['a', 1], ['c', 1]].sort((p, q) => q[1] - p[1] || 0).map((x) => x), 'b (2) first; a reached 1 before c');
  assert.strictEqual(t[0].target_id, 'b'); assert.strictEqual(t[0].votes, 2);
  assert.strictEqual(t.length, 3);
  assert.deepStrictEqual(r.tally(g, 'edit').map((x) => [x.target_id, x.votes]), [['c', 1]]);
  assert.deepStrictEqual(r.votesBy(g, 'v1').map((x) => [x.category, x.target_id]).sort(), [['aim', 'b'], ['edit', 'c']]);
  assert.deepStrictEqual(r.votesFor(g, 'b'), [{ category: 'aim', votes: 2 }]);
  assert.strictEqual(r.reset(g, 'edit'), 1);
  assert.strictEqual(r.total(g), 4);
  assert.strictEqual(r.total('g-fn-other'), 1, 'other guilds untouched');
  assert.strictEqual(r.reset(g), 4);
  assert.strictEqual(r.total(g), 0);
  assert.throws(() => r.vote(g, 'v1', 'bogus', 'a'), 'category is constrained to aim/edit');
});

test('repository: ties are ordered by who reached the count first', async () => {
  const g = 'g-fn-tie'; const r = repo.fnvotes;
  r.vote(g, 'v1', 'aim', 'late'); await new Promise((res) => setTimeout(res, 5));
  r.vote(g, 'v2', 'aim', 'early'); // early reached 1 vote later than late → late first
  assert.deepStrictEqual(r.tally(g, 'aim').map((x) => x.target_id), ['late', 'early']);
  assert.strictEqual(fn.championOf(r.tally(g, 'aim')), null, 'tie → no clear #1');
});

test('pure helpers: championOf and positionOf', () => {
  assert.strictEqual(fn.championOf([]), null);
  assert.strictEqual(fn.championOf([{ target_id: 'a', votes: 1 }]), 'a');
  assert.strictEqual(fn.championOf([{ target_id: 'a', votes: 2 }, { target_id: 'b', votes: 1 }]), 'a');
  assert.strictEqual(fn.championOf([{ target_id: 'a', votes: 2 }, { target_id: 'b', votes: 2 }]), null);
  assert.strictEqual(fn.positionOf([{ target_id: 'a' }, { target_id: 'b' }], 'b'), 2);
  assert.strictEqual(fn.positionOf([{ target_id: 'a' }], 'x'), null);
  assert.deepStrictEqual(fn.categoriesOf(null), ['aim', 'edit']);
  assert.deepStrictEqual(fn.categoriesOf('all'), ['aim', 'edit']);
  assert.deepStrictEqual(fn.categoriesOf('edit'), ['edit']);
  assert.throws(() => fn.categoriesOf('x'), (e) => e.key === 'fnvote.badCategory');
});

test('vote: new vote, then changing it mentions the previous target; same target is reported as already voted', async () => {
  const w = world();
  const me = w.member('10', 'me'); const p1 = w.member('11', 'p1'); const p2 = w.member('12', 'p2');
  let i = await castVote(w, me, 'aim', p1);
  assert.match(text(i), /تم تسجيل صوتك/); assert.ok(text(i).includes('<@11>'));
  i = await castVote(w, me, 'aim', p2);
  assert.match(text(i), /غيّرت صوتك/); assert.ok(text(i).includes('<@11>') && text(i).includes('<@12>'));
  i = await castVote(w, me, 'aim', p2);
  assert.match(text(i), /من قبل/);
  assert.strictEqual(repo.fnvotes.total(w.guild.id, 'aim'), 1);
  assert.deepStrictEqual(repo.fnvotes.tally(w.guild.id, 'aim').map((x) => x.target_id), ['12']);
  // a vote in the other category is independent
  await castVote(w, me, 'edit', p1);
  assert.strictEqual(repo.fnvotes.total(w.guild.id), 2);
});

test('vote: votes are ephemeral replies, English locale works', async () => {
  const w = world(); settings.set(w.guild.id, 'language', 'en');
  const a = w.member('10', 'a'); const b = w.member('11', 'b');
  const i = await castVote(w, a, 'edit', b);
  assert.match(text(i), /Your vote for \*\*Best Edit\*\*/);
  assert.ok(i.replies.at(-1).embeds, 'edited reply');
});

test('vote: self-votes and bot votes are rejected with Arabic UserErrors and nothing is stored', async () => {
  const w = world();
  const me = w.member('10', 'me'); const bot = M.makeUser('77', 'somebot'); bot.bot = true; w.member('77', 'somebot');
  await assert.rejects(run(w, me, 'vote', { category: 'aim', player: me.user }).exec(), (e) => e.isUserError && e.key === 'fnvote.selfVote');
  await assert.rejects(run(w, me, 'vote', { category: 'aim', player: bot }).exec(), (e) => e.isUserError && e.key === 'fnvote.botTarget');
  await assert.rejects(run(w, me, 'vote', { category: 'nope', player: M.makeUser('11') }).exec(), (e) => e.key === 'fnvote.badCategory');
  await assert.rejects(run(w, me, 'vote', { category: 'aim', player: M.makeUser('999', 'ghost') }).exec(), (e) => e.key === 'fnvote.notMember');
  assert.strictEqual(repo.fnvotes.total(w.guild.id), 0);
  const i18n = require('../src/utils/i18n');
  assert.match(i18n.t(w.guild.id, 'fnvote.selfVote'), /تصوّت لنفسك/);
  assert.match(i18n.t(w.guild.id, 'fnvote.botTarget'), /بوت/);
});

test('top: rankings per category with counts, crown for the clear #1, filter by category', async () => {
  const w = world();
  const v = [1, 2, 3, 4].map((n) => w.member(String(100 + n), `v${n}`));
  const a = w.member('201', 'ace'); const b = w.member('202', 'bee'); const c = w.member('203', 'cee');
  await castVote(w, v[0], 'aim', a); await castVote(w, v[1], 'aim', a); await castVote(w, v[2], 'aim', b);
  await castVote(w, v[0], 'edit', c);
  const r = run(w, v[3], 'top', {}); await r.exec();
  const out = text(r.i);
  assert.ok(out.includes('🎯') && out.includes('⚡'));
  const aimIdx = out.indexOf('<@201>'), bIdx = out.indexOf('<@202>');
  assert.ok(aimIdx > -1 && bIdx > aimIdx, 'ace (2) ranks above bee (1)');
  assert.match(out, /<@201> — \*\*2\*\* أصوات 👑/);
  assert.match(out, /<@202> — \*\*1\*\* صوت(?! 👑)/);
  assert.match(out, /<@203> — \*\*1\*\* صوت 👑/);
  const only = run(w, v[3], 'top', { category: 'edit' }); await only.exec();
  assert.ok(!text(only.i).includes('<@201>') && text(only.i).includes('<@203>'));
  const none = run(w, v[3], 'top', { category: 'aim' }); await none.exec();
  assert.ok(text(none.i).includes('<@201>') && !text(none.i).includes('<@203>'));
});

test('top: limited to 10 per category', async () => {
  const w = world(); const g = w.guild.id;
  for (let n = 0; n < 14; n++) repo.fnvotes.vote(g, `v${n}`, 'aim', `t${n}`);
  const e = fn.leaderboardEmbed(g, { categories: ['aim'] });
  assert.strictEqual((e.data.fields[0].value.match(/<@/g) || []).length, 10);
});

test('status: votes received, rank per category and who the member voted for', async () => {
  const w = world();
  const me = w.member('10', 'me'); const x = w.member('11', 'x'); const y = w.member('12', 'y');
  await castVote(w, me, 'aim', x); await castVote(w, y, 'aim', x); await castVote(w, x, 'edit', y);
  let r = run(w, me, 'status', { user: x.user }); await r.exec();
  let out = text(r.i);
  assert.match(out, /أصوات مستلمة: \*\*2\*\*\n🏅 الترتيب: #1 👑\n📤 صوّت لـ: ما صوّت بعد/);
  assert.match(out, /أصوات مستلمة: \*\*0\*\*\n🏅 الترتيب: بدون ترتيب\n📤 صوّت لـ: <@12>/);
  r = run(w, me, 'status', {}); await r.exec(); out = text(r.i); // defaults to the caller
  assert.ok(out.includes('me') && out.includes('<@11>'));
});

test('setup: staff only, creates the two champion roles, posts + pins the board, saves settings', async () => {
  const w = world(); const g = w.guild.id;
  const user = w.member('10', 'user');
  await assert.rejects(run(w, user, 'setup', { channel: w.board }).exec(), (e) => e.key === 'fnvote.staffOnly');
  const admin = w.member('11', 'admin', [PermissionFlagsBits.ManageGuild]);
  const r = run(w, admin, 'setup', { channel: w.board }); await r.exec();
  const s = settings.get(g).fnvote;
  assert.strictEqual(s.channelId, w.board.id); assert.strictEqual(s.messageId, w.boardMsg.id);
  assert.strictEqual(w.guild.roles.cache.get(s.aimRoleId).name, '🎯 Fortnite Best Aim');
  assert.strictEqual(w.guild.roles.cache.get(s.editRoleId).name, '⚡ Fortnite Best Edit');
  assert.strictEqual(w.posted.length, 1); assert.strictEqual(w.pins(), 1);
  assert.match(w.posted[0].embeds[0].data.title, /فورت نايت/);
  assert.ok(text(r.i).includes(`<#${w.board.id}>`));
  // run again: roles are reused, board edited instead of reposted
  await run(w, admin, 'setup', { channel: w.board }).exec();
  assert.strictEqual(w.posted.length, 1); assert.strictEqual(w.guild.roles.cache.filter((x) => x.name.includes('Fortnite Best')).size, 2);
  assert.ok(w.edits.length >= 1);
});

test('setup: uses roles that are passed in', async () => {
  const w = world(); const g = w.guild.id;
  const aim = M.makeRole(w.guild, 'My Aim'); const edit = M.makeRole(w.guild, 'My Edit');
  const admin = w.member('11', 'admin', [PermissionFlagsBits.Administrator]);
  await run(w, admin, 'setup', { channel: w.board, aim_role: aim, edit_role: edit }).exec();
  assert.strictEqual(settings.get(g).fnvote.aimRoleId, aim.id); assert.strictEqual(settings.get(g).fnvote.editRoleId, edit.id);
  assert.ok(![...w.guild.roles.cache.values()].some((r) => r.name.includes('Fortnite Best')));
});

test('voting updates the live board and moves the champion role so only the current #1 holds it', async () => {
  const w = world(); const g = w.guild.id;
  const admin = w.member('11', 'admin', [PermissionFlagsBits.ManageGuild]);
  await run(w, admin, 'setup', { channel: w.board }).exec();
  const aimRole = settings.get(g).fnvote.aimRoleId; const editRole = settings.get(g).fnvote.editRoleId;
  const v = [1, 2, 3, 4].map((n) => w.member(String(100 + n), `v${n}`));
  const a = w.member('201', 'ace'); const b = w.member('202', 'bee');
  const editsBefore = w.edits.length;
  await castVote(w, v[0], 'aim', a);
  assert.ok(w.edits.length > editsBefore, 'board refreshed');
  assert.ok(a.roles.cache.has(aimRole), 'single vote → clear #1');
  assert.ok(!a.roles.cache.has(editRole));
  await castVote(w, v[1], 'aim', b); // tie 1-1 → no clear #1 → role removed
  assert.ok(!a.roles.cache.has(aimRole) && !b.roles.cache.has(aimRole), 'tie: nobody holds the role');
  await castVote(w, v[2], 'aim', b); // bee leads 2-1
  assert.ok(b.roles.cache.has(aimRole) && !a.roles.cache.has(aimRole));
  await castVote(w, v[2], 'aim', a); // v3 switches to ace → 1-... ace 2? (v1 + v3) vs bee (v2) 1
  assert.ok(a.roles.cache.has(aimRole) && !b.roles.cache.has(aimRole), 'role moved with the lead');
  await castVote(w, v[3], 'edit', b);
  assert.ok(b.roles.cache.has(editRole));
  const last = w.edits.at(-1).embeds[0].data.fields.map((f) => f.value).join('\n');
  assert.ok(last.includes('<@201>') && last.includes('<@202>'));
  assert.strictEqual(settings.get(g).fnvote.aimUser, '201');
});

test('reset: staff only, clears votes (all or one category), removes champion roles and refreshes the board', async () => {
  const w = world(); const g = w.guild.id;
  const admin = w.member('11', 'admin', [PermissionFlagsBits.ManageGuild]);
  await run(w, admin, 'setup', { channel: w.board }).exec();
  const { aimRoleId, editRoleId } = settings.get(g).fnvote;
  const v1 = w.member('101', 'v1'); const a = w.member('201', 'ace'); const b = w.member('202', 'bee');
  await castVote(w, v1, 'aim', a); await castVote(w, v1, 'edit', b);
  assert.ok(a.roles.cache.has(aimRoleId) && b.roles.cache.has(editRoleId));
  await assert.rejects(run(w, v1, 'reset', {}).exec(), (e) => e.key === 'fnvote.staffOnly');
  assert.strictEqual(repo.fnvotes.total(g), 2);
  let r = run(w, admin, 'reset', { category: 'aim' }); await r.exec();
  assert.strictEqual(repo.fnvotes.total(g, 'aim'), 0); assert.strictEqual(repo.fnvotes.total(g, 'edit'), 1);
  assert.ok(!a.roles.cache.has(aimRoleId) && b.roles.cache.has(editRoleId));
  assert.match(text(r.i), /\*\*1\*\*/);
  r = run(w, admin, 'reset', {}); await r.exec();
  assert.strictEqual(repo.fnvotes.total(g), 0);
  assert.ok(!b.roles.cache.has(editRoleId));
  const board = w.edits.at(-1).embeds[0].data.fields.map((f) => f.value).join('\n');
  assert.ok(!board.includes('<@202>'));
  assert.match(board, /ما فيه أصوات/);
});

test('leaderboard embed renders both categories, how-to and total; empty state; member leaving purges their votes', async () => {
  const w = world(); const g = w.guild.id;
  let e = fn.leaderboardEmbed(g, { persistent: true });
  assert.strictEqual(e.data.fields.length, 3);
  assert.ok(e.data.fields[0].name.includes('🎯') && e.data.fields[1].name.includes('⚡'));
  assert.match(e.data.fields[0].value, /ما فيه أصوات/);
  assert.match(e.data.title, /مباشرة/);
  const v = w.member('101', 'v1'); const a = w.member('201', 'ace');
  await castVote(w, v, 'aim', a);
  e = fn.leaderboardEmbed(g, { persistent: true });
  assert.ok(e.data.fields[0].value.includes('<@201>') && e.data.footer.text.includes('1'));
  await fn.onMemberLeave(a);
  assert.strictEqual(repo.fnvotes.total(g), 0);
});

test('defaults: fnvote settings exist and migration 8 is registered', () => {
  assert.deepStrictEqual(Object.keys(settings.get('g-fn-defaults').fnvote).slice(0, 4), ['channelId', 'messageId', 'aimRoleId', 'editRoleId']);
  assert.ok(require('../src/db/migrations').some((m) => m.version === 8));
});

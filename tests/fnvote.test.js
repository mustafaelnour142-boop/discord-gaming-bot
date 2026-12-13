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
  const posted = []; const edits = []; const msgs = new Map(); let pinned = 0;
  board.send = async (p) => {
    const m = M.makeMessage(board); m.editable = true; m.payload = p; msgs.set(m.id, m); posted.push(p);
    m.edit = async (np) => { edits.push(np); m.payload = np; return m; }; m.pin = async () => { pinned++; };
    return m;
  };
  board.messages = { fetch: async (id) => msgs.get(id) || null };
  const client = M.makeClient(new Collection());
  const member = (id, name, flags = []) => { const u = M.makeUser(id, name); const m = M.makeMember(guild, u); m.permissions = perms(...flags); return m; };
  const fortniteRole = M.makeRole(guild, '🎮│Fortnite');
  settings.set(guild.id, 'gameRoles.fortnite', fortniteRole.id);
  /** A member that is a panel candidate through the Fortnite game role. */
  const player = (id, name) => { const m = member(id, name); m.roles.cache.set(fortniteRole.id, fortniteRole); fortniteRole.members.set(id, m); return m; };
  const panel = (key = 'messageId') => msgs.get(settings.get(guild.id).fnvote[key]);
  return { guild, board, chat, posted, edits, msgs, pins: () => pinned, client, member, player, fortniteRole, panel };
}

const fieldsText = (m) => m.payload.embeds[0].data.fields.map((f) => f.value).join('\n');
function run(w, member, sub, values = {}, group = null) {
  const i = M.makeInteraction({ client: w.client, guild: w.guild, member, channel: w.chat, commandName: 'fnvote', options: M.makeOptions({ sub, group, values }) });
  return { i, exec: () => cmd.execute(i) };
}
const text = (i) => i.replies.map((r) => (r.embeds || []).map((e) => `${e.data.title || ''} ${e.data.description || ''} ${(e.data.fields || []).map((f) => `${f.name} ${f.value}`).join(' ')}`).join(' ')).join(' ');
const castVote = async (w, voter, category, target) => { const r = run(w, voter, 'vote', { category, player: target.user }); await r.exec(); return r.i; };

test('/fnvote is loaded with the five subcommands and the two category choices', () => {
  const c = loadCommands().get('fnvote');
  assert.ok(c);
  const json = c.data.toJSON();
  assert.deepStrictEqual(json.options.map((o) => o.name), ['vote', 'top', 'status', 'setup', 'player', 'reset']);
  assert.deepStrictEqual(json.options.find((o) => o.name === 'player').options.map((o) => o.name), ['add', 'remove', 'list']);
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
  assert.strictEqual(s.channelId, w.board.id); assert.ok(s.messageId && s.editMessageId && s.messageId !== s.editMessageId);
  assert.strictEqual(w.guild.roles.cache.get(s.aimRoleId).name, '🎯 Fortnite Best Aim');
  assert.strictEqual(w.guild.roles.cache.get(s.editRoleId).name, '⚡ Fortnite Best Edit');
  assert.strictEqual(w.posted.length, 2, 'one panel message per category'); assert.strictEqual(w.pins(), 2);
  assert.match(w.posted[0].embeds[0].data.title, /أفضل أيم/); assert.match(w.posted[1].embeds[0].data.title, /أفضل إيديت/);
  assert.ok(text(r.i).includes(`<#${w.board.id}>`));
  // run again: roles are reused, board edited instead of reposted
  await run(w, admin, 'setup', { channel: w.board }).exec();
  assert.strictEqual(w.posted.length, 2); assert.strictEqual(w.guild.roles.cache.filter((x) => x.name.includes('Fortnite Best')).size, 2);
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
  assert.ok(fieldsText(w.panel()).includes('<@201>') && fieldsText(w.panel('editMessageId')).includes('<@202>'));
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
  const board = fieldsText(w.panel()) + fieldsText(w.panel('editMessageId'));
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
  assert.ok(require('../src/db/migrations').some((m) => m.version === 10));
  const d = settings.get('g-fn-defaults').fnvote; assert.strictEqual(d.editMessageId, null); assert.strictEqual(d.useGameRole, true);
});

// ---------- Voting panel (buttons / select menus) ----------
const { parseCid } = require('../src/utils/helpers');
const click = async (w, voter, customId, values = null) => {
  const i = M.makeInteraction({ client: w.client, guild: w.guild, member: voter, channel: w.board, commandName: undefined, options: M.makeOptions({}) });
  i.customId = customId; i.values = values; i.isButton = () => !values; i.isAnySelectMenu = () => Boolean(values);
  await fn.handleComponent(i, parseCid(customId));
  return i;
};
const buttons = (msg) => msg.payload.components.flatMap((r) => r.toJSON().components);
const setupPanel = async (w) => { const admin = w.member('11', 'admin', [PermissionFlagsBits.ManageGuild]); await run(w, admin, 'setup', { channel: w.board }).exec(); return admin; };

test('panel: the fnv component prefix is registered (persistent ids survive restarts)', () => {
  const comps = require('../src/handlers/loader').loadComponentHandlers(loadCommands());
  assert.ok(comps.has('fnv')); assert.strictEqual(comps.get('fnv').handleComponent, fn.handleComponent);
});

test('candidates: Fortnite-role holders + staff "include" list − "exclude" list; bots never; sorted by name', async () => {
  const w = world(); const g = w.guild.id;
  w.player('301', 'Zed'); w.player('302', 'amr'); const bot = w.player('303', 'RoleBot'); bot.user.bot = true;
  w.member('304', 'Manual');
  repo.fnvotes.setPlayer(g, '304', 'include', 'x');
  w.player('305', 'Excluded'); repo.fnvotes.setPlayer(g, '305', 'exclude', 'x');
  assert.deepStrictEqual(fn.candidates(w.guild).map((p) => p.name), ['amr', 'Manual', 'Zed']);
  settings.set(g, 'fnvote.useGameRole', false);
  assert.deepStrictEqual(fn.candidates(w.guild).map((p) => p.name), ['Manual'], 'game role ignored when useGameRole is off');
});

test('panel: setup posts one pinned message per category with a button per player (5 per row), live counts and the champion highlighted', async () => {
  const w = world(); const g = w.guild.id;
  const ps = [['301', 'Alpha'], ['302', 'Bravo'], ['303', 'Charlie'], ['304', 'Delta'], ['305', 'Echo'], ['306', 'Foxtrot']].map(([id, n]) => w.player(id, n));
  await setupPanel(w);
  const aim = w.panel(); const edit = w.panel('editMessageId');
  assert.strictEqual(w.pins(), 2);
  let b = buttons(aim);
  assert.deepStrictEqual(b.map((x) => x.custom_id), ps.map((p) => `fnv:v:aim:${p.id}`));
  assert.deepStrictEqual(aim.payload.components.map((r) => r.toJSON().components.length), [5, 1]);
  assert.ok(buttons(edit).every((x) => x.custom_id.startsWith('fnv:v:edit:')));
  assert.ok(b.every((x) => x.style === 2 && x.emoji.name === '🎯'));
  assert.match(aim.payload.embeds[0].data.title, /🎯/); assert.match(edit.payload.embeds[0].data.title, /⚡/);
  const voter = w.member('900', 'voter');
  await click(w, voter, 'fnv:v:aim:301');
  b = buttons(w.panel());
  assert.strictEqual(b[0].label, 'Alpha • 1'); assert.strictEqual(b[0].style, 3, 'clear #1 is green'); assert.strictEqual(b[1].label, 'Bravo');
  assert.ok(fieldsText(w.panel()).includes('<@301>'));
  assert.strictEqual(buttons(w.panel('editMessageId'))[0].label, 'Alpha', 'other category untouched');
  assert.strictEqual(w.posted.length, 2, 'edited, not re-posted');
});

test('panel: clicking casts / changes the vote with an ephemeral confirmation; self-vote and stale buttons are rejected', async () => {
  const w = world(); const g = w.guild.id;
  const a = w.player('301', 'Alpha'); const b = w.player('302', 'Bravo');
  await setupPanel(w);
  const voter = w.member('900', 'voter');
  let i = await click(w, voter, 'fnv:v:aim:301');
  assert.match(text(i), /تم تسجيل صوتك/); assert.ok(i.deferred);
  i = await click(w, voter, 'fnv:v:aim:302');
  assert.match(text(i), /غيّرت صوتك/);
  i = await click(w, voter, 'fnv:v:aim:302');
  assert.match(text(i), /من قبل/);
  assert.strictEqual(repo.fnvotes.total(g, 'aim'), 1, 'one vote per member per category');
  await click(w, voter, 'fnv:v:edit:301');
  assert.strictEqual(repo.fnvotes.total(g), 2, 'categories are independent');
  await assert.rejects(click(w, a, 'fnv:v:aim:301'), (e) => e.key === 'fnvote.selfVote');
  await assert.rejects(click(w, voter, 'fnv:v:aim:999'), (e) => e.key === 'fnvote.notCandidate', 'not on the panel (stale button)');
  await assert.rejects(click(w, voter, 'fnv:v:nope:301'), (e) => e.key === 'fnvote.badCategory');
  assert.strictEqual(repo.fnvotes.total(g), 2);
  assert.ok(b.roles.cache.has(settings.get(g).fnvote.aimRoleId), 'champion role follows the panel votes');
});

test('panel: more than 25 players → select menus of 25 (max 125, with a note when truncated); selecting votes', async () => {
  const w = world(); const g = w.guild.id;
  for (let n = 0; n < 60; n++) w.player(String(1000 + n), `P${String(n).padStart(2, '0')}`);
  await setupPanel(w);
  const rows = w.panel().payload.components.map((r) => r.toJSON().components[0]);
  assert.strictEqual(rows.length, 3); assert.ok(rows.every((c) => c.type === 3));
  assert.deepStrictEqual(rows.map((c) => c.options.length), [25, 25, 10]);
  assert.deepStrictEqual(rows.map((c) => c.custom_id), ['fnv:sel:aim:0', 'fnv:sel:aim:1', 'fnv:sel:aim:2']);
  assert.strictEqual(rows[1].options[0].value, '1025');
  const voter = w.member('900', 'voter');
  const i = await click(w, voter, 'fnv:sel:aim:1', ['1030']);
  assert.match(text(i), /<@1030>/);
  assert.strictEqual(repo.fnvotes.tally(g, 'aim')[0].target_id, '1030');
  assert.strictEqual(w.panel().payload.components[1].toJSON().components[0].options[5].description, '1');
  for (let n = 60; n < 140; n++) w.player(String(1000 + n), `P${n}`);
  await fn.refreshPanel(w.guild);
  assert.strictEqual(w.panel().payload.components.length, 5);
  assert.match(JSON.stringify(w.panel().payload.embeds[0].data.fields), /125/);
});

test('player add / remove / list: staff only, panel refreshes, role holders are excluded instead of deleted, votes of removed players go', async () => {
  const w = world(); const g = w.guild.id;
  const admin = await setupPanel(w);
  const holder = w.player('301', 'Holder'); const guest = w.member('302', 'Guest'); const plain = w.member('50', 'plain');
  await fn.refreshPanel(w.guild);
  assert.deepStrictEqual(buttons(w.panel()).map((x) => x.label), ['Holder']);
  await assert.rejects(run(w, plain, 'add', { user: guest.user }, 'player').exec(), (e) => e.key === 'fnvote.staffOnly');
  await run(w, admin, 'add', { user: guest.user }, 'player').exec();
  assert.deepStrictEqual(buttons(w.panel()).map((x) => x.label), ['Guest', 'Holder']);
  await assert.rejects(run(w, admin, 'add', { user: guest.user }, 'player').exec(), (e) => e.key === 'fnvote.alreadyPlayer');
  await assert.rejects(run(w, admin, 'add', { user: { ...M.makeUser('77'), bot: true } }, 'player').exec(), (e) => e.key === 'fnvote.botTarget');
  await assert.rejects(run(w, admin, 'add', { user: M.makeUser('888', 'ghost') }, 'player').exec(), (e) => e.key === 'fnvote.notMember');
  const voter = w.member('900', 'voter');
  await click(w, voter, 'fnv:v:aim:302'); await click(w, voter, 'fnv:v:edit:301');
  const l = run(w, plain, 'list', {}, 'player'); await l.exec();
  assert.ok(text(l.i).includes('<@302>') && text(l.i).includes('<@301>'));
  let r = run(w, admin, 'remove', { user: guest.user }, 'player'); await r.exec();
  assert.deepStrictEqual(buttons(w.panel()).map((x) => x.label), ['Holder'], 'guest gone');
  assert.strictEqual(repo.fnvotes.total(g, 'aim'), 0, "removed player's votes deleted");
  assert.strictEqual(repo.fnvotes.player(g, '302'), undefined);
  await assert.rejects(run(w, admin, 'remove', { user: guest.user }, 'player').exec(), (e) => e.key === 'fnvote.notPlayer');
  r = run(w, admin, 'remove', { user: holder.user }, 'player'); await r.exec();
  assert.strictEqual(repo.fnvotes.player(g, '301').mode, 'exclude'); assert.match(text(r.i), /استبعاد/);
  assert.deepStrictEqual(fn.candidates(w.guild), []);
  assert.match(w.panel().payload.embeds[0].data.description, /ما فيه لاعبين/); assert.strictEqual(w.panel().payload.components.length, 0);
  await run(w, admin, 'add', { user: holder.user }, 'player').exec();
  assert.strictEqual(repo.fnvotes.player(g, '301').mode, 'include'); assert.deepStrictEqual(fn.candidates(w.guild).map((p) => p.id), ['301']);
});

test('panel auto-refreshes when a member gains/loses the Fortnite role or changes nickname; unrelated updates do nothing', async () => {
  const w = world(); const g = w.guild.id;
  await setupPanel(w);
  const m = w.member('401', 'Newbie');
  const before = w.edits.length;
  const oldM = { roles: { cache: new Map() }, nickname: null, user: m.user };
  m.roles.cache.set(w.fortniteRole.id, w.fortniteRole); w.fortniteRole.members.set('401', m);
  assert.strictEqual(await fn.onMemberUpdate(oldM, m), true);
  assert.ok(w.edits.length > before); assert.deepStrictEqual(buttons(w.panel()).map((x) => x.label), ['Newbie']);
  const n2 = w.edits.length;
  assert.strictEqual(await fn.onMemberUpdate({ roles: { cache: m.roles.cache }, nickname: null, user: m.user }, m), false, 'nothing relevant changed');
  m.displayName = 'Renamed';
  assert.strictEqual(await fn.onMemberUpdate({ roles: { cache: m.roles.cache }, nickname: 'old', user: m.user }, Object.assign(m, { nickname: 'Renamed' })), true);
  assert.deepStrictEqual(buttons(w.panel()).map((x) => x.label), ['Renamed']);
  m.roles.cache.delete(w.fortniteRole.id); w.fortniteRole.members.delete('401');
  assert.strictEqual(await fn.onMemberUpdate({ roles: { cache: new Map([[w.fortniteRole.id, 1]]) }, nickname: 'Renamed', user: m.user }, m), true);
  assert.strictEqual(w.panel().payload.components.length, 0);
  assert.ok(w.edits.length > n2);
});

test('setup edits an existing pinned message into the panel (old leaderboard) and re-posts only the missing one; overlapping refreshes are coalesced', async () => {
  const w = world(); const g = w.guild.id; w.player('301', 'Alpha');
  const old = await w.board.send({ embeds: [{ title: 'old leaderboard' }] }); w.posted.length = 0;
  settings.set(g, 'fnvote.channelId', w.board.id); settings.set(g, 'fnvote.messageId', old.id);
  const admin = w.member('11', 'admin', [PermissionFlagsBits.ManageGuild]);
  await run(w, admin, 'setup', { channel: w.board }).exec();
  assert.strictEqual(settings.get(g).fnvote.messageId, old.id, 'old message kept as the Aim panel');
  assert.strictEqual(w.posted.length, 1, 'only the Edit panel is new');
  assert.match(old.payload.embeds[0].data.title, /أفضل أيم/); assert.strictEqual(old.payload.components.length, 1);
  const edits = w.edits.length;
  await Promise.all([1, 2, 3, 4, 5, 6].map(() => fn.refreshPanel(w.guild)));
  assert.ok(w.edits.length - edits <= 4, 'six overlapping refreshes → at most one extra render (2 messages each)');
  // deleted panel message → re-posted
  w.msgs.delete(old.id);
  await fn.refreshPanel(w.guild);
  assert.notStrictEqual(settings.get(g).fnvote.messageId, old.id);
});

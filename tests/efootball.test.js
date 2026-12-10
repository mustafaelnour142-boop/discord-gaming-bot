'use strict';
/** eFootball ranking: link anti-cheat, submit → review → approve/reject/proof, ranking order, King role, leaderboard. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { Collection } = require('discord.js');
const M = require('./_mocks');
const repo = require('../src/db/repositories');
const settings = require('../src/db/repositories/settings');
const ef = require('../src/systems/efootball');

const noPerms = { has: () => false, any: () => false };
const img = { url: 'http://127.0.0.1:1/x.png', contentType: 'image/png', size: 1000 }; // download fails offline → falls back to URL

/** Build a guild with channels, a bot member (high role), the module settings and spies. */
function world() {
  const guild = M.makeGuild();
  guild.members.me = { id: '0', permissions: { has: () => true }, roles: { highest: { position: 50 } } };
  const board = M.makeChannel(guild, 'efootball-leaderboard'); const review = M.makeChannel(guild, 'efootball-review');
  const posted = []; const edits = [];
  for (const ch of [board, review]) ch.permissionsFor = () => ({ has: () => true });
  review.send = async (p) => { const m = M.makeMessage(review); m.payload = p; posted.push({ ch: 'review', p, m }); return m; };
  const boardMsg = M.makeMessage(board); boardMsg.editable = true; boardMsg.edit = async (p) => { edits.push(p); return boardMsg; };
  board.send = async (p) => { posted.push({ ch: 'board', p }); return boardMsg; };
  board.messages = { fetch: async (id) => (id === boardMsg.id ? boardMsg : null) };
  const dms = []; const client = M.makeClient(new Collection());
  client.users.fetch = async (id) => ({ id, username: `u${id}`, send: async (p) => { dms.push({ id, p }); }, displayAvatarURL: () => 'x' });
  const staff = M.makeMember(guild, M.makeUser('900', 'staff'));
  const player = (id, name) => { const u = M.makeUser(id, name); const m = M.makeMember(guild, u); m.permissions = noPerms; return m; };
  return { guild, board, review, posted, edits, boardMsg, dms, client, staff, player };
}

function interaction(w, member, extra = {}) {
  const i = M.makeInteraction({ client: w.client, guild: w.guild, member, channel: w.review, commandName: 'efootball', options: M.makeOptions({}) });
  return Object.assign(i, extra);
}

async function ready(w) {
  const res = await ef.setup(w.guild, { leaderboardChannel: w.board, reviewChannel: w.review });
  return res;
}

test('sortRanks: division asc, points desc, earliest approval first', () => {
  const rows = [
    { user_id: 'a', division: 3, points: 500, approved_at: 1 }, { user_id: 'b', division: 1, points: 10, approved_at: 5 },
    { user_id: 'c', division: 1, points: 900, approved_at: 9 }, { user_id: 'd', division: 1, points: 900, approved_at: 2 }, { user_id: 'e', division: 10, points: 99999, approved_at: 0 },
  ];
  assert.deepStrictEqual(ef.sortRanks(rows).map((r) => r.user_id), ['d', 'c', 'b', 'a', 'e']);
  assert.strictEqual(ef.positionOf(rows, 'a'), 4); assert.strictEqual(ef.positionOf(rows, 'zzz'), null);
});

test('normalizeGameId', () => {
  assert.strictEqual(ef.normalizeGameId(' 8a4-bc 9d2 '), '8A4BC9D2');
  assert.strictEqual(ef.normalizeGameId('12'), null); assert.strictEqual(ef.normalizeGameId('bad id!'), null);
});

test('link: one eFootball ID per Discord account, staff can unlink/relink', () => {
  const g = 'g-link';
  assert.deepStrictEqual(ef.linkAccount(g, 'u1', 'Falcon', '123-456-789'), { name: 'Falcon', id: '123456789' });
  assert.throws(() => ef.linkAccount(g, 'u2', 'Thief', '123456789'), (e) => e.key === 'efootball.idTaken');
  assert.throws(() => ef.linkAccount(g, 'u2', 'Thief', '123 456 789'), (e) => e.key === 'efootball.idTaken', 'spacing tricks do not bypass uniqueness');
  assert.throws(() => ef.linkAccount(g, 'u1', 'Other', 'ZZZ999888'), (e) => e.key === 'efootball.alreadyLinked', 'players cannot change their own link');
  assert.throws(() => ef.linkAccount(g, 'u3', 'X', '1'), (e) => e.key === 'efootball.badId');
  assert.throws(() => ef.linkAccount(g, 'u3', ' ', 'ABC123456'), (e) => e.key === 'efootball.badName');
  // staff relink moves u1 to a new ID, freeing the old one
  ef.linkAccount(g, 'u1', 'Falcon2', 'NEWID12345', { force: true, by: 'staff' });
  assert.strictEqual(repo.efootball.getLink(g, 'u1').ingame_id, 'NEWID12345');
  assert.strictEqual(ef.linkAccount(g, 'u2', 'Now Mine', '123456789').id, '123456789');
  // unlink frees the ID
  repo.efootball.removeLink(g, 'u2');
  assert.ok(ef.linkAccount(g, 'u4', 'Four', '123456789'));
  // same IDs in a different guild are independent
  assert.ok(ef.linkAccount('g-other', 'u9', 'Nine', '123456789'));
});

test('submit: needs setup, link, image, and only one pending per user', async () => {
  const w = world(); const p = w.player('1', 'ali');
  const att = (extra) => ({ ...img, ...extra });
  await assert.rejects(ef.submit(interaction(w, p), { division: 2, points: 100, attachment: att() }), (e) => e.key === 'efootball.notSetup');
  await ready(w);
  await assert.rejects(ef.submit(interaction(w, p), { division: 2, points: 100, attachment: att() }), (e) => e.key === 'efootball.linkFirst');
  ef.linkAccount(w.guild.id, p.id, 'AliPro', 'ALI123456');
  await assert.rejects(ef.submit(interaction(w, p), { division: 2, points: 100, attachment: att({ contentType: 'video/mp4' }) }), (e) => e.key === 'efootball.notImage');
  await assert.rejects(ef.submit(interaction(w, p), { division: 2, points: 100, attachment: att({ size: 9e6 }) }), (e) => e.key === 'efootball.imageTooBig');
  const id = await ef.submit(interaction(w, p), { division: 2, points: 1200, attachment: att() });
  await assert.rejects(ef.submit(interaction(w, p), { division: 1, points: 5, attachment: att() }), (e) => e.key === 'efootball.alreadyPending');
  const post = w.posted.find((x) => x.ch === 'review');
  const emb = post.p.embeds[0].toJSON();
  const text = JSON.stringify(emb);
  assert.ok(text.includes('AliPro') && text.includes('ALI123456'), 'review shows linked name + ID');
  assert.ok(text.includes('Approve **only** if the name/ID') && text.includes('اقبل **فقط**'), 'bilingual instruction');
  const labels = post.p.components[0].toJSON().components.map((c) => c.custom_id);
  assert.deepStrictEqual(labels, [`efb:approve:${id}`, `efb:proof:${id}`, `efb:reject:${id}`]);
});

function buttons(w, member, action, id) {
  const msg = M.makeMessage(w.review); msg.embeds = [w.posted.filter((x) => x.ch === 'review').at(-1).p.embeds[0]];
  const i = interaction(w, member, { isButton: () => true, isFromMessage: () => true, message: msg });
  i.deferUpdate = async () => { i.deferred = true; };
  return { i, run: () => ef.handleComponent(i, { action, args: [String(id)] }) };
}

test('approve replaces previous rank, DMs the player, edits leaderboard, King moves', async () => {
  const w = world(); const { role } = await ready(w);
  assert.strictEqual(role.name, '👑 eFootball King');
  const a = w.player('11', 'ann'); const b = w.player('12', 'bob');
  for (const [m, id] of [[a, 'ANN000111'], [b, 'BOB000222']]) ef.linkAccount(w.guild.id, m.id, m.user.username, id);
  const approve = async (m, division, points) => {
    const id = await ef.submit(interaction(w, m), { division, points, attachment: { ...img } });
    const bt = buttons(w, w.staff, 'approve', id); await bt.run(); return { id, bt };
  };
  await approve(a, 5, 300);
  assert.ok(a.roles.cache.has(role.id), 'first approved player is King');
  assert.ok(w.edits.length >= 1 || w.posted.some((x) => x.ch === 'board'), 'leaderboard posted/edited');
  const before = w.edits.length;
  const { bt } = await approve(b, 2, 100);
  assert.ok(b.roles.cache.has(role.id) && !a.roles.cache.has(role.id), 'King role moved to the new #1');
  assert.ok(w.edits.length > before, 'persistent leaderboard message edited');
  const lastEdit = JSON.stringify(w.edits.at(-1).embeds[0].toJSON());
  assert.ok(lastEdit.indexOf(`<@${b.id}>`) >= 0 && lastEdit.indexOf(`<@${b.id}>`) < lastEdit.indexOf(`<@${a.id}>`), 'Bob listed above Ann');
  assert.ok(w.dms.some((d) => d.id === b.id && JSON.stringify(d.p.embeds[0].toJSON()).includes('#1')), 'player notified of approval');
  assert.ok(bt.i.replies.at(-1).components[0].toJSON().components.every((c) => c.disabled), 'buttons disabled after decision');
  // re-submission replaces Ann's earlier rank (not added twice)
  await approve(a, 1, 50);
  assert.strictEqual(repo.efootball.ranks(w.guild.id).filter((r) => r.user_id === a.id).length, 1);
  assert.strictEqual(repo.efootball.getRank(w.guild.id, a.id).division, 1);
  assert.ok(a.roles.cache.has(role.id) && !b.roles.cache.has(role.id));
  // a second click on an old, already handled submission is rejected
  const again = buttons(w, w.staff, 'approve', 1); await again.run();
  assert.ok(again.i.replies.at(-1).embeds[0].toJSON().description.includes('معالجة') || again.i.replies.at(-1).embeds[0].toJSON().description.length > 0);
  assert.strictEqual(repo.efootball.getRank(w.guild.id, a.id).division, 1);
});

test('reject (with and without reason) and request proof keep rules', async () => {
  const w = world(); await ready(w);
  const p = w.player('21', 'cat'); ef.linkAccount(w.guild.id, p.id, 'Cat', 'CAT000333');
  const id = await ef.submit(interaction(w, p), { division: 4, points: 10, attachment: { ...img } });
  // proof request: stays pending, DM sent, buttons remain enabled
  const pr = buttons(w, w.staff, 'proof', id); await pr.run();
  assert.strictEqual(repo.efootball.submission(id).status, 'pending');
  assert.ok(repo.efootball.submission(id).proof_requested_at);
  assert.ok(w.dms.some((d) => d.id === p.id && JSON.stringify(d.p.embeds[0].toJSON()).includes('فيديو')));
  assert.ok(pr.i.replies.at(-1).components[0].toJSON().components.every((c) => !c.disabled));
  assert.ok(JSON.stringify(pr.i.replies.at(-1).embeds[0].toJSON()).includes('🎥'), 'review embed notes the proof request');
  // reject button opens a modal and does not decide yet
  const rb = buttons(w, w.staff, 'reject', id); await rb.run();
  assert.ok(rb.i.replies.at(-1).modal); assert.strictEqual(repo.efootball.submission(id).status, 'pending');
  // modal submit rejects with reason
  const msg = M.makeMessage(w.review); msg.embeds = [w.posted.at(-1).p.embeds[0]];
  const mi = interaction(w, w.staff, { isModalSubmit: () => true, isFromMessage: () => true, message: msg, fields: { getTextInputValue: () => 'blurry' }, deferUpdate: async () => {} });
  await ef.handleComponent(mi, { action: 'rejectmodal', args: [String(id)] });
  assert.strictEqual(repo.efootball.submission(id).status, 'rejected'); assert.strictEqual(repo.efootball.submission(id).reason, 'blurry');
  assert.ok(w.dms.some((d) => d.id === p.id && JSON.stringify(d.p.embeds[0].toJSON()).includes('blurry')));
  assert.strictEqual(repo.efootball.getRank(w.guild.id, p.id), undefined, 'rejected submissions never create a rank');
  // after a decision the user can submit again
  assert.ok(await ef.submit(interaction(w, p), { division: 3, points: 20, attachment: { ...img } }));
});

test('only staff can use the review buttons', async () => {
  const w = world(); await ready(w);
  const p = w.player('31', 'dan'); ef.linkAccount(w.guild.id, p.id, 'Dan', 'DAN000444');
  const id = await ef.submit(interaction(w, p), { division: 6, points: 1, attachment: { ...img } });
  for (const action of ['approve', 'reject', 'proof']) {
    const bt = buttons(w, p, action, id); await bt.run();
    assert.ok(bt.i.replies.at(-1).flags, `ephemeral denial for ${action}`);
  }
  assert.strictEqual(repo.efootball.submission(id).status, 'pending');
  // configured staff role works without Manage Server
  const helper = w.player('32', 'helper'); const staffRole = M.makeRole(w.guild, 'Rank Staff', 5);
  assert.strictEqual(ef.isStaff(helper), false);
  settings.set(w.guild.id, 'efootball.staffRole', staffRole.id); helper.roles.cache.set(staffRole.id, staffRole);
  assert.strictEqual(ef.isStaff(helper), true);
});

test('remove / leave drop the rank, refresh the board and clear the King', async () => {
  const w = world(); const { role } = await ready(w);
  const p = w.player('41', 'eve'); ef.linkAccount(w.guild.id, p.id, 'Eve', 'EVE000555');
  const id = await ef.submit(interaction(w, p), { division: 1, points: 1, attachment: { ...img } });
  await buttons(w, w.staff, 'approve', id).run();
  assert.ok(p.roles.cache.has(role.id));
  const n = w.edits.length;
  repo.efootball.removeRank(w.guild.id, p.id); await ef.afterChange(w.guild);
  assert.ok(!p.roles.cache.has(role.id), 'King removed when nobody is ranked');
  assert.ok(w.edits.length > n);
  assert.ok(JSON.stringify(w.edits.at(-1).embeds[0].toJSON()).includes('/efootball link'), 'empty board explains how to join');
  // member leaving removes the rank
  repo.efootball.setRank(w.guild.id, { userId: p.id, division: 2, points: 5 });
  await ef.onMemberLeave({ id: p.id, guild: w.guild });
  assert.strictEqual(repo.efootball.getRank(w.guild.id, p.id), undefined);
});

test('King role respects hierarchy (no crash) and top embed lists max 10', async () => {
  const w = world(); const { role } = await ready(w);
  role.position = 99; // above the bot
  const res = await ef.syncKing(w.guild);
  assert.strictEqual(res.problem, 'hierarchy');
  const rows = Array.from({ length: 15 }, (_, i) => ({ user_id: `p${i}`, division: 1 + (i % 10), points: i, approved_at: i }));
  const e = ef.leaderboardEmbed(w.guild.id, rows, { limit: 10 }).toJSON();
  assert.strictEqual(e.description.split('\n').length, 10);
  assert.ok(e.description.startsWith('🥇'));
});

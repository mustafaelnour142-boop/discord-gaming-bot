'use strict';
/** LEVEL UP card: rendering, channel discovery by name, destination settings, visible fallbacks. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const settings = require('../src/db/repositories/settings');
const leveling = require('../src/systems/leveling');
const cards = require('../src/systems/cards');
const { members } = require('../src/db/repositories');
const levelsCmd = require('../src/commands/admin/levels');
const { buildSchema, validateValue } = require('../src/dashboard/schema');
const M = require('./_mocks');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function setup() {
  const guild = M.makeGuild();
  const member = M.makeMember(guild, M.makeUser('42', 'hero'));
  member.displayColor = 0x7c4dff;
  const sent = [];
  member.send = async (p) => { sent.push({ dm: true, payload: p }); };
  const mk = (name) => {
    const ch = M.makeChannel(guild, name);
    ch.sent = [];
    ch.send = async (p) => { ch.sent.push(p); sent.push({ channel: ch, payload: p }); };
    return ch;
  };
  return { guild, member, sent, mk };
}

test('levelUpCard renders a PNG with old→new level data', async () => {
  const png = await cards.levelUpCard({
    displayName: 'Hero', username: 'hero', serverName: 'UCHIHA CLAN',
    oldLevel: 4, newLevel: 5, xpCurrent: 30, xpNeeded: 300, totalXp: 530, coins: 250,
  });
  assert.ok(Buffer.isBuffer(png) && png.subarray(0, 4).equals(PNG));
});

test('findLevelUpChannel discovers decorated LEVEL UP names, ignores others', () => {
  const { guild, mk } = setup();
  mk('main-chat');
  const target = mk('⭐・level-up');
  assert.strictEqual(leveling.findLevelUpChannel(guild).id, target.id);
  const g2 = M.makeGuild();
  M.makeChannel(g2, 'general');
  assert.strictEqual(leveling.findLevelUpChannel(g2), null);
  assert.strictEqual(leveling.normalizeChannelName('〔📌〕LEVEL_UP'), 'levelup');
});

test('auto destination: card goes to discovered LEVEL UP channel', async () => {
  const { guild, member, mk } = setup();
  const main = mk('main-chat');
  const lvl = mk('level-up');
  const orig = cards.levelUpCard;
  let cardArgs = null;
  cards.levelUpCard = async (o) => { cardArgs = o; return PNG; };
  try {
    const res = await leveling.announceLevelUp(member, { oldLevel: 1, level: 2, channel: main, rewards: { added: [] } });
    assert.deepStrictEqual(res, { delivered: 'channel', channelId: lvl.id });
  } finally { cards.levelUpCard = orig; }
  assert.strictEqual(main.sent.length, 0);
  assert.strictEqual(lvl.sent.length, 1);
  assert.strictEqual(lvl.sent[0].files.length, 1);
  assert.match(lvl.sent[0].content, /<@42>/);
  assert.strictEqual(cardArgs.oldLevel, 1);
  assert.strictEqual(cardArgs.newLevel, 2);
  assert.match(cardArgs.avatarURL, /cdn\.discordapp\.com/);
  assert.strictEqual(settings.get(guild.id).leveling.card, true);
});

test('configured channel wins; missing channel falls back to same channel, then DM', async () => {
  const { guild, member, mk, sent } = setup();
  const main = mk('main-chat');
  const configured = mk('announcements');
  settings.set(guild.id, 'channels.levelUp', configured.id);
  settings.set(guild.id, 'leveling.card', false); // embed path
  let res = await leveling.announceLevelUp(member, { oldLevel: 2, level: 3, channel: main, rewards: { added: [] } });
  assert.strictEqual(res.channelId, configured.id);
  assert.ok(configured.sent[0].embeds.length === 1 && !configured.sent[0].files);

  // Configured channel deleted + no LEVEL UP channel → same channel (never silent).
  guild.channels.cache.delete(configured.id);
  settings.set(guild.id, 'channels.levelUp', '999999999999999999');
  res = await leveling.announceLevelUp(member, { oldLevel: 3, level: 4, channel: main, rewards: { added: [] } });
  assert.strictEqual(res.channelId, main.id);

  // No channel at all (voice XP) → DM.
  res = await leveling.announceLevelUp(member, { oldLevel: 4, level: 5, channel: null, rewards: { added: [] } });
  assert.deepStrictEqual(res, { delivered: 'dm' });
  assert.ok(sent.some((x) => x.dm));
});

test('destination same/dm settings and send-failure fallback chain', async () => {
  const { guild, member, mk } = setup();
  const main = mk('main-chat');
  const lvl = mk('level-up');
  settings.set(guild.id, 'leveling.card', false);
  settings.set(guild.id, 'leveling.destination', 'same');
  let res = await leveling.announceLevelUp(member, { oldLevel: 1, level: 2, channel: main, rewards: { added: [] } });
  assert.strictEqual(res.channelId, main.id);
  assert.strictEqual(lvl.sent.length, 0);

  settings.set(guild.id, 'leveling.destination', 'dm');
  res = await leveling.announceLevelUp(member, { oldLevel: 2, level: 3, channel: main, rewards: { added: [] } });
  assert.deepStrictEqual(res, { delivered: 'dm' });

  // DM closed → falls back to the current channel instead of silence.
  member.send = async () => { throw new Error('Cannot send messages to this user'); };
  res = await leveling.announceLevelUp(member, { oldLevel: 3, level: 4, channel: main, rewards: { added: [] } });
  assert.strictEqual(res.channelId, main.id);
});

test('dashboard schema accepts leveling.card and leveling.destination only with valid values', () => {
  const schema = buildSchema([]);
  assert.strictEqual(validateValue('leveling.card', schema['leveling.card'], false, {}), false);
  assert.strictEqual(validateValue('leveling.destination', schema['leveling.destination'], 'dm', {}), 'dm');
  assert.throws(() => validateValue('leveling.destination', schema['leveling.destination'], 'everywhere', {}));
});

// ---- /levels give-xp: an admin-granted level-up must run the same path as natural XP ----
// Level 1 starts at 100 XP (xpForNext(0)); level coins are level * 50.

function giveXp(guild, member, channel, amount, user = member.user) {
  const admin = M.makeMember(guild, M.makeUser('1', 'admin'));
  const interaction = M.makeInteraction({
    client: M.makeClient(new Map()), guild, member: admin, channel, commandName: 'levels',
    options: M.makeOptions({ sub: 'give-xp', values: { user, amount } }),
  });
  return levelsCmd.execute(interaction).then(() => interaction);
}

test('give-xp crossing a level sends the card to the LEVEL UP channel and grants level coins', async () => {
  const { guild, member, mk } = setup();
  const main = mk('main-chat');
  const lvl = mk('⭐・level-up');
  members.update(guild.id, member.id, { xp: 90, level: 0, coins: 0 });
  const orig = cards.levelUpCard;
  let cardArgs = null;
  cards.levelUpCard = async (o) => { cardArgs = o; return PNG; };
  let interaction;
  try {
    interaction = await giveXp(guild, member, main, 20); // 90 + 20 = 110 XP → level 1
  } finally { cards.levelUpCard = orig; }
  assert.strictEqual(main.sent.length, 0);
  assert.strictEqual(lvl.sent.length, 1);
  assert.strictEqual(lvl.sent[0].files.length, 1);
  assert.match(lvl.sent[0].content, /<@42>/);
  assert.strictEqual(cardArgs.oldLevel, 0);
  assert.strictEqual(cardArgs.newLevel, 1);
  const row = members.get(guild.id, member.id);
  assert.strictEqual(row.xp, 110);
  assert.strictEqual(row.level, 1);
  assert.strictEqual(row.coins, 50); // level 1 * 50, same as natural XP
  assert.strictEqual(interaction.replies.length, 1);
});

test('give-xp not crossing a level sends nothing and grants no coins', async () => {
  const { guild, member, mk, sent } = setup();
  const main = mk('main-chat');
  const lvl = mk('level-up');
  members.update(guild.id, member.id, { xp: 10, level: 0, coins: 7 });
  const interaction = await giveXp(guild, member, main, 20); // 30 XP, still level 0
  assert.strictEqual(lvl.sent.length, 0);
  assert.strictEqual(main.sent.length, 0);
  assert.strictEqual(sent.length, 0);
  const row = members.get(guild.id, member.id);
  assert.strictEqual(row.xp, 30);
  assert.strictEqual(row.level, 0);
  assert.strictEqual(row.coins, 7);
  assert.strictEqual(interaction.replies.length, 1);
});

test('give-xp with a negative amount (level drop) sends nothing', async () => {
  const { guild, member, mk, sent } = setup();
  const main = mk('main-chat');
  const lvl = mk('level-up');
  members.update(guild.id, member.id, { xp: 110, level: 1, coins: 50 });
  const interaction = await giveXp(guild, member, main, -50); // 60 XP → back to level 0
  assert.strictEqual(lvl.sent.length, 0);
  assert.strictEqual(main.sent.length, 0);
  assert.strictEqual(sent.length, 0);
  const row = members.get(guild.id, member.id);
  assert.strictEqual(row.xp, 60);
  assert.strictEqual(row.level, 0);
  assert.strictEqual(row.coins, 50);
  assert.strictEqual(interaction.replies.length, 1);
});

test('give-xp still updates the DB when the member cannot be fetched', async () => {
  const { guild, member, mk } = setup();
  const main = mk('main-chat');
  const lvl = mk('level-up');
  const ghost = M.makeUser('43', 'ghost'); // no guild member → fetch returns null
  members.update(guild.id, ghost.id, { xp: 90, level: 0, coins: 0 });
  const interaction = await giveXp(guild, member, main, 20, ghost);
  assert.strictEqual(lvl.sent.length, 0);
  const row = members.get(guild.id, ghost.id);
  assert.strictEqual(row.xp, 110);
  assert.strictEqual(row.level, 1);
  assert.strictEqual(interaction.replies.length, 1);
});

test('give-xp reply still succeeds when the level-up announcement path throws', async () => {
  const { guild, member, mk } = setup();
  const main = mk('main-chat');
  mk('level-up');
  members.update(guild.id, member.id, { xp: 90, level: 0, coins: 0 });
  const orig = leveling.onLevelUp;
  leveling.onLevelUp = async () => { throw new Error('boom'); };
  let interaction;
  try {
    interaction = await giveXp(guild, member, main, 20);
  } finally { leveling.onLevelUp = orig; }
  assert.strictEqual(members.get(guild.id, member.id).level, 1);
  assert.strictEqual(interaction.replies.length, 1);
});

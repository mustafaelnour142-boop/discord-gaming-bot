'use strict';
/** ProBot-inspired features: directory/bump/vote, battles+pass, rep, backgrounds/gifts/codes, tags, monthly. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const probot = require('../src/systems/probot');
const economy = require('../src/systems/economy');
const repo = require('../src/db/repositories/probot');
const { members } = require('../src/db/repositories');
const { buildSchema } = require('../src/dashboard/schema');

const G = '900000000000000001';
const guild = { id: G, name: 'UCHIHA CLAN', memberCount: 17, iconURL: () => null };

test('directory: list, bump cooldown, vote reward + cooldown', () => {
  probot.listServer(guild, { description: 'سيرفر ألعاب', category: 'gaming', language: 'ar', invite: 'https://discord.gg/x' });
  assert.strictEqual(repo.listings()[0].guild_id, G);
  const t0 = Date.now();
  assert.strictEqual(probot.bump(G, t0).bumps, 1);
  assert.throws(() => probot.bump(G, t0 + 1000), /bumpCooldown/);
  const v = probot.vote(G, 'u1', t0);
  assert.strictEqual(v.reward, 100);
  assert.strictEqual(v.votes, 1);
  assert.throws(() => probot.vote(G, 'u1', t0 + 1000), /voteCooldown/);
  assert.strictEqual(probot.vote(G, 'u1', t0 + 13 * 3600e3).votes, 2, 'vote again after 12h');
});

test('reputation: daily limit, no self, no repeat same day', () => {
  assert.strictEqual(probot.giveRep(G, 'a', 'b').rep, 1);
  assert.throws(() => probot.giveRep(G, 'a', 'b'), /repAlready/);
  assert.throws(() => probot.giveRep(G, 'a', 'a'), /repSelf/);
  probot.giveRep(G, 'a', 'c'); probot.giveRep(G, 'a', 'd');
  assert.throws(() => probot.giveRep(G, 'a', 'e'), /repLimit/);
  assert.strictEqual(repo.repTop(G)[0].rep, 1);
});

test('battles: pack, deck, fight, seasonal pass claim', () => {
  members.addCoins(G, 'p1', 5000); members.addCoins(G, 'p2', 5000);
  const pack = probot.buyPack(G, 'p1', () => 0.99);
  assert.ok(pack.card.power > 0);
  probot.buyPack(G, 'p2', () => 0.01);
  assert.ok(probot.deckPower(G, 'p1').count >= 1);
  const r = probot.fight(G, 'p1', 'p2', () => 0.5);
  assert.ok(['p1', 'p2'].includes(r.winner));
  assert.strictEqual(probot.profile(G, r.winner).wins, 1);
  // pass: force XP then claim tiers
  repo.battleUpdate(G, 'p1', { pass_xp: 600, pass_claimed: 0, season: probot.seasonOf() });
  const claim = probot.claimPass(G, 'p1');
  assert.strictEqual(claim.tier, 3);
  assert.strictEqual(claim.coins, 200 + 400 + 700);
  assert.throws(() => probot.claimPass(G, 'p1'), /passNothing/);
});

test('backgrounds, gifts, redeem codes', () => {
  members.addCoins(G, 'buyer', 10000);
  const bg = probot.buyBackground(G, 'buyer', 'nebula');
  assert.strictEqual(bg.id, 'nebula');
  assert.strictEqual(members.get(G, 'buyer').background, 'nebula');
  assert.throws(() => probot.buyBackground(G, 'buyer', 'nebula'), /alreadyOwned/);
  assert.throws(() => probot.equipBackground(G, 'buyer', 'gold'), /bgNotOwned/);
  probot.giftCoins(G, 'buyer', 'friend', 250);
  assert.strictEqual(members.get(G, 'friend').coins, 250);
  const code = probot.createCode(G, 'admin', 500, 1);
  assert.strictEqual(probot.redeemCode(G, 'friend', code).coins, 500);
  assert.throws(() => probot.redeemCode(G, 'other', code), /codeInvalid/);
});

test('tags: add, get, search, remove', () => {
  probot.addTag(G, 'admin', 'قوانين', 'ممنوع السب', 'عام');
  assert.strictEqual(repo.tag(G, 'قوانين').content, 'ممنوع السب');
  assert.strictEqual(repo.tags(G, 'عام').length, 1);
  assert.strictEqual(repo.removeTag(G, 'قوانين'), 1);
});

test('monthly reward + dashboard settings exist', () => {
  const r = economy.claimMonthly(G, 'monthly-user');
  assert.strictEqual(r.amount, 3000);
  assert.throws(() => economy.claimMonthly(G, 'monthly-user'), /monthlyCooldown/);
  const schema = buildSchema([]);
  for (const k of ['probot.voteReward', 'probot.bumpCooldownHours', 'probot.packPrice', 'probot.battlePrize', 'probot.passEnabled', 'probot.repDailyLimit', 'probot.tagsMax', 'rates.monthly', 'probot.directoryEnabled', 'probot.battlesEnabled', 'probot.repEnabled', 'probot.tagsEnabled']) {
    assert.ok(schema[k], `missing dashboard setting ${k}`);
  }
});

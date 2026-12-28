'use strict';
/**
 * ProBot-inspired layer, built on NEXORA's existing economy/shop/leveling:
 * server directory + bump/vote rewards, Battles cards + seasonal pass,
 * reputation, profile backgrounds + gifts/redeem codes, and a tags library.
 */
const crypto = require('crypto');
const { members } = require('../db/repositories');
const repo = require('../db/repositories/probot');
const settings = require('../db/repositories/settings');
const { UserError } = require('../utils/errors');

const DAY = 864e5;
const cfg = (g) => settings.get(g).probot || {};

// ---- directory / bump / vote ----
function listServer(guild, { description, category, language, invite }) {
  repo.upsertListing(guild.id, {
    name: guild.name, description, category, language, invite,
    icon: guild.iconURL?.() || null, members: guild.memberCount || 0,
  });
  return repo.listing(guild.id);
}
function bump(guildId, nowTs = Date.now()) {
  const row = repo.listing(guildId);
  if (!row || !row.listed) throw new UserError('probot.notListed');
  const cooldownH = cfg(guildId).bumpCooldownHours ?? 2;
  if (row.bump_last && nowTs - row.bump_last < cooldownH * 3600e3) {
    throw new UserError('probot.bumpCooldown', { time: `<t:${Math.floor((row.bump_last + cooldownH * 3600e3) / 1000)}:R>` });
  }
  repo.bump(guildId, nowTs);
  return repo.listing(guildId);
}
function vote(guildId, userId, nowTs = Date.now()) {
  const row = repo.listing(guildId);
  if (!row || !row.listed) throw new UserError('probot.notListed');
  const last = repo.lastVote(guildId, userId);
  if (last && nowTs - last < 12 * 3600e3) throw new UserError('probot.voteCooldown', { time: `<t:${Math.floor((last + 12 * 3600e3) / 1000)}:R>` });
  if (!last) repo.vote(guildId, userId, nowTs);
  else { repo.setVoteTime(guildId, userId, nowTs); const { run } = require('../db/repositories/_base'); run('UPDATE server_directory SET votes=votes+1 WHERE guild_id=?', guildId); }
  const reward = cfg(guildId).voteReward ?? 100;
  const balance = reward ? members.addCoins(guildId, userId, reward) : members.get(guildId, userId).coins;
  return { reward, balance, votes: repo.listing(guildId).votes };
}

// ---- reputation ----
function giveRep(guildId, from, to, nowTs = Date.now()) {
  if (from === to) throw new UserError('probot.repSelf');
  const day = new Date(nowTs).toISOString().slice(0, 10);
  const limit = cfg(guildId).repDailyLimit ?? 3;
  if (repo.repGivenToday(guildId, from, day) >= limit) throw new UserError('probot.repLimit');
  if (!repo.giveRep(guildId, from, to, day)) throw new UserError('probot.repAlready');
  return { rep: repo.repOf(guildId, to) };
}

// ---- Battles ----
const CARDS = [
  { id: 'ninja', name: '🥷 نينجا الظل', power: 42, rarity: 'common' },
  { id: 'sniper', name: '🎯 القنّاص', power: 48, rarity: 'common' },
  { id: 'tank', name: '🛡️ الدبابة', power: 55, rarity: 'rare' },
  { id: 'mage', name: '🧙 ساحر النار', power: 62, rarity: 'rare' },
  { id: 'dragon', name: '🐉 التنين', power: 78, rarity: 'epic' },
  { id: 'phoenix', name: '🔥 العنقاء', power: 88, rarity: 'epic' },
  { id: 'uchiha', name: '👁️ الأوتشيها', power: 100, rarity: 'legendary' },
  { id: 'king', name: '👑 ملك الساحة', power: 115, rarity: 'legendary' },
];
const RARITY_W = { common: 55, rare: 28, epic: 12, legendary: 5 };
function rollCard(rng = Math.random) {
  let roll = rng() * 100;
  for (const [rarity, w] of Object.entries(RARITY_W)) {
    if ((roll -= w) < 0) { const pool = CARDS.filter((c) => c.rarity === rarity); return pool[Math.floor(rng() * pool.length)]; }
  }
  return CARDS[0];
}
const seasonOf = (ts = Date.now()) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
function profile(guildId, userId) {
  const p = repo.battleProfile(guildId, userId);
  if (p.season !== seasonOf()) { repo.battleUpdate(guildId, userId, { season: seasonOf(), pass_xp: 0, pass_claimed: 0 }); return repo.battleProfile(guildId, userId); }
  return p;
}
function deckPower(guildId, userId) {
  const owned = repo.cards(guildId, userId);
  const top = owned.map((o) => CARDS.find((c) => c.id === o.card_id)).filter(Boolean).sort((a, b) => b.power - a.power).slice(0, 3);
  return { power: top.reduce((s, c) => s + c.power, 0), top, count: owned.reduce((s, o) => s + o.copies, 0) };
}
function buyPack(guildId, userId, rng = Math.random) {
  const price = cfg(guildId).packPrice ?? 300;
  if (!members.spendCoins(guildId, userId, price)) throw new UserError('economy.notEnough');
  const card = rollCard(rng);
  repo.addCard(guildId, userId, card.id);
  return { card, price, balance: members.get(guildId, userId).coins };
}
const PASS_TIERS = [100, 250, 500, 900, 1500]; // pass XP needed per tier
const PASS_REWARDS = [200, 400, 700, 1200, 2500]; // coins per tier
function fight(guildId, a, b, rng = Math.random) {
  if (a === b) throw new UserError('probot.battleSelf');
  const da = deckPower(guildId, a); const db = deckPower(guildId, b);
  if (!da.count || !db.count) throw new UserError('probot.battleNoCards');
  const scoreA = da.power * (0.85 + rng() * 0.3);
  const scoreB = db.power * (0.85 + rng() * 0.3);
  const winner = scoreA >= scoreB ? a : b; const loser = winner === a ? b : a;
  const pw = profile(guildId, winner); const pl = profile(guildId, loser);
  const passOn = cfg(guildId).passEnabled !== false;
  repo.battleUpdate(guildId, winner, { wins: pw.wins + 1, pass_xp: pw.pass_xp + (passOn ? 30 : 0) });
  repo.battleUpdate(guildId, loser, { losses: pl.losses + 1, pass_xp: pl.pass_xp + (passOn ? 10 : 0) });
  const prize = cfg(guildId).battlePrize ?? 50;
  if (prize) members.addCoins(guildId, winner, prize);
  return { winner, loser, da, db, prize };
}
function claimPass(guildId, userId) {
  const p = profile(guildId, userId);
  let claimed = p.pass_claimed; let coins = 0;
  while (claimed < PASS_TIERS.length && p.pass_xp >= PASS_TIERS[claimed]) { coins += PASS_REWARDS[claimed]; claimed += 1; }
  if (!coins) throw new UserError('probot.passNothing');
  repo.battleUpdate(guildId, userId, { pass_claimed: claimed });
  return { coins, tier: claimed, balance: members.addCoins(guildId, userId, coins) };
}

// ---- backgrounds / gifts / codes ----
const BACKGROUNDS = [
  { id: 'nebula', name: '🌌 السديم البنفسجي', price: 500 },
  { id: 'sunset', name: '🌇 غروب المدينة', price: 800 },
  { id: 'sakura', name: '🌸 الساكورا', price: 1000 },
  { id: 'gold', name: '👑 الذهبي الملكي', price: 2500 },
  { id: 'uchiha', name: '👁️ عين الأوتشيها', price: 4000 },
];
function buyBackground(guildId, userId, bgId) {
  const bg = BACKGROUNDS.find((b) => b.id === bgId);
  if (!bg) throw new UserError('probot.bgNotFound');
  if (repo.backgrounds(guildId, userId).includes(bgId)) throw new UserError('shop.alreadyOwned');
  if (!members.spendCoins(guildId, userId, bg.price)) throw new UserError('economy.notEnough');
  repo.ownBackground(guildId, userId, bgId);
  members.update(guildId, userId, { background: bgId });
  return bg;
}
function equipBackground(guildId, userId, bgId) {
  if (!repo.backgrounds(guildId, userId).includes(bgId)) throw new UserError('probot.bgNotOwned');
  members.update(guildId, userId, { background: bgId });
  return BACKGROUNDS.find((b) => b.id === bgId);
}
function giftCoins(guildId, from, to, amount) {
  if (from === to) throw new UserError('economy.selfPay');
  if (!Number.isInteger(amount) || amount <= 0) throw new UserError('economy.invalidAmount');
  if (!members.spendCoins(guildId, from, amount)) throw new UserError('economy.notEnough');
  return { balance: members.addCoins(guildId, to, amount) };
}
function createCode(guildId, by, coins, uses) {
  const code = `NEX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  repo.createCode(guildId, code, coins, uses, by);
  return code;
}
function redeemCode(guildId, userId, code) {
  const row = repo.code(guildId, String(code).trim().toUpperCase());
  if (!row || row.uses_left <= 0) throw new UserError('probot.codeInvalid');
  if (!repo.redeem(guildId, row.code, userId)) throw new UserError('probot.codeUsed');
  return { coins: row.coins, balance: members.addCoins(guildId, userId, row.coins) };
}

// ---- tags ----
function addTag(guildId, by, name, content, category) {
  const max = cfg(guildId).tagsMax ?? 200;
  const key = String(name).trim().toLowerCase();
  if (!repo.tag(guildId, key) && repo.tagCount(guildId) >= max) throw new UserError('probot.tagsFull');
  repo.addTag(guildId, key, content, category, by);
  return key;
}

module.exports = {
  listServer, bump, vote, giveRep, CARDS, rollCard, deckPower, buyPack, fight,
  claimPass, profile, PASS_TIERS, PASS_REWARDS, BACKGROUNDS, buyBackground,
  equipBackground, giftCoins, createCode, redeemCode, addTag, seasonOf, DAY,
};

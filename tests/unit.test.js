'use strict';
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const time = require('../src/utils/time');
const leveling = require('../src/systems/leveling');
const automod = require('../src/systems/automod');
const tournaments = require('../src/systems/tournaments');
const clans = require('../src/systems/clans');
const challenges = require('../src/systems/challenges');
const economy = require('../src/systems/economy');
const settings = require('../src/db/repositories/settings');
const repo = require('../src/db/repositories');
const i18n = require('../src/utils/i18n');
const games = require('../src/config/games');

test('parseDuration', () => {
  assert.strictEqual(time.parseDuration('10m'), 600000);
  assert.strictEqual(time.parseDuration('1h30m'), 5400000);
  assert.strictEqual(time.parseDuration('2d'), 172800000);
  assert.strictEqual(time.parseDuration('15'), 900000);
  assert.strictEqual(time.parseDuration('abc'), null);
  assert.strictEqual(time.parseDuration('10x'), null);
  assert.strictEqual(time.parseDuration('5د'), 300000); // Arabic unit
});

test('parseDateTime', () => {
  const now = new Date(2026, 10, 22, 20, 0).getTime();
  assert.strictEqual(time.parseDateTime('2026-12-01 20:30'), new Date(2026, 11, 1, 20, 30).getTime());
  assert.strictEqual(time.parseDateTime('21:00', now), new Date(2026, 10, 22, 21, 0).getTime());
  assert.strictEqual(time.parseDateTime('19:00', now), new Date(2026, 10, 23, 19, 0).getTime()); // tomorrow
  assert.strictEqual(time.parseDateTime('2h', now), now + 7200000);
  assert.strictEqual(time.parseDateTime('nope', now), null);
});

test('weekKey is ISO week', () => {
  assert.strictEqual(time.weekKey(new Date(2026, 10, 22)), '2026-W47');
  assert.strictEqual(time.weekKey(new Date(2021, 0, 3)), '2020-W53');
});

test('level math is consistent', () => {
  assert.strictEqual(leveling.xpForNext(0), 100);
  assert.strictEqual(leveling.levelFromXp(0).level, 0);
  assert.strictEqual(leveling.levelFromXp(100).level, 1);
  assert.strictEqual(leveling.levelFromXp(leveling.totalXpFor(10)).level, 10);
  assert.strictEqual(leveling.levelFromXp(leveling.totalXpFor(10) - 1).level, 9);
});

test('automod detects links, invites, banned words (Arabic normalisation), spam', () => {
  const s = settings.deepMerge(require('../src/config/defaults'), { automod: { bannedWords: ['كلمة سيئة'] } });
  assert.strictEqual(automod.detect('join discord.gg/abc', s), 'automod.reasons.invite');
  assert.strictEqual(automod.detect('see https://evil.com/x', s), 'automod.reasons.link');
  assert.strictEqual(automod.detect('see https://www.youtube.com/watch?v=1', s), null);
  assert.strictEqual(automod.detect('see https://m.youtube.com/watch?v=1', s), null);
  assert.strictEqual(automod.detect('هذه كلمـة سيئة', s), 'automod.reasons.badword'); // tatweel removed
  assert.strictEqual(automod.detect('hi', s, { timestamps: [1, 2, 3, 4, 5, 6] }), 'automod.reasons.spam');
  assert.strictEqual(automod.detect('hi', s, { mentionCount: 10 }), 'automod.reasons.mentions');
  assert.strictEqual(automod.detect('normal message', s), null);
});

test('single-elimination bracket with byes', () => {
  const { rounds, matches } = tournaments.generateBracket(['a', 'b', 'c', 'd', 'e']);
  assert.strictEqual(rounds, 3);
  assert.strictEqual(matches.filter((m) => m.round === 1).length, 4);
  assert.strictEqual(matches.filter((m) => m.round === 1 && m.status === 'bye').length, 3);
  const r2 = matches.filter((m) => m.round === 2);
  assert.strictEqual(r2.length, 2);
  assert.ok(r2.every((m) => m.p1 || m.p2), 'byes propagated');
  assert.throws(() => tournaments.generateBracket(['solo']));
  const two = tournaments.generateBracket(['x', 'y']);
  assert.strictEqual(two.rounds, 1); assert.strictEqual(two.matches.length, 1);
});

test('tournament full flow crowns a champion', () => {
  const g = 'g-tour';
  const id = repo.tournaments.create(g, { name: 'Cup', game: 'efootball', maxPlayers: 8, channelId: 'c', createdBy: 'u' });
  for (const u of ['p1', 'p2', 'p3', 'p4']) repo.tournaments.join(id, u);
  tournaments.start(repo.tournaments.get(id));
  let champion = null; let guard = 0;
  while (!champion && guard++ < 10) {
    const pending = repo.tournaments.matches(id).find((m) => m.status === 'pending' && m.p1 && m.p2);
    const r = tournaments.reportResult(g, repo.tournaments.get(id), pending.id, 2, 1);
    champion = r.champion;
  }
  assert.ok(champion);
  assert.strictEqual(repo.tournaments.get(id).status, 'finished');
  assert.strictEqual(repo.matches.history(g, champion).length, 2);
});

test('clan war elo is zero-sum', () => {
  const d = clans.warPoints(1000, 1200, true);
  assert.strictEqual(d.a, -d.b); assert.ok(d.a > 16);
});

test('daily reward streak and cooldown', () => {
  const g = 'g-eco'; const u = 'u1'; const t0 = Date.now();
  const r1 = economy.claimDaily(g, u, t0);
  assert.strictEqual(r1.streak, 1);
  assert.throws(() => economy.claimDaily(g, u, t0 + 3600_000), (e) => e.key === 'economy.dailyCooldown');
  const r2 = economy.claimDaily(g, u, t0 + 25 * 3600_000);
  assert.strictEqual(r2.streak, 2); assert.ok(r2.amount > r1.amount);
  assert.throws(() => economy.transfer(g, u, 'u2', 10_000_000), (e) => e.key === 'economy.notEnough');
  economy.transfer(g, u, 'u2', 10);
  assert.strictEqual(repo.members.get(g, 'u2').coins, 10);
});

test('challenges rotate deterministically and track progress', () => {
  const g = 'g-ch';
  const a = challenges.active(g, 'daily'); const b = challenges.active(g, 'daily');
  assert.deepStrictEqual(a.list.map((c) => c.key), b.list.map((c) => c.key));
  repo.challenges.addCustom(g, { game: null, period: 'daily', title: 'Send 2 messages', kind: 'messages', target: 2, reward: 10 });
  challenges.track(g, 'u', 'messages', 2);
  const st = challenges.status(g, 'u', 'daily').find((c) => c.title === 'Send 2 messages');
  assert.ok(st.done);
  const { coins } = challenges.claimAll(g, 'u');
  assert.ok(coins >= 10);
});

test('i18n: guild overrides (feature 44) and fallback', () => {
  const g = 'g-i18n';
  assert.match(i18n.t(g, 'welcome.title', { server: 'X' }), /X/);
  settings.setMessage(g, 'welcome.title', 'Hi {server}!');
  assert.strictEqual(i18n.t(g, 'welcome.title', { server: 'X' }), 'Hi X!');
  settings.resetMessage(g, 'welcome.title');
  settings.set(g, 'language', 'en');
  assert.strictEqual(i18n.t(g, 'common.cancel'), 'Cancel');
  assert.ok(i18n.t(g, 'shop.title').includes('متجر'), 'falls back to Arabic');
  assert.strictEqual(i18n.t(g, 'no.such.key'), 'no.such.key');
});

test('settings deep-merge and dotted set', () => {
  const g = 'g-set';
  settings.set(g, 'channels.logs', '123');
  assert.strictEqual(settings.get(g).channels.logs, '123');
  assert.strictEqual(settings.get(g).channels.welcome, null);
  assert.strictEqual(settings.get(g).automod.spamMessages, 6);
});

test('backup export/import round-trip is guild-scoped', () => {
  const g = 'g-bak';
  settings.set(g, 'theme', 'light');
  repo.members.addCoins(g, 'u', 500);
  repo.members.addCoins('other-guild', 'u', 7);
  const pid = repo.polls.create({ guildId: g, channelId: 'c', question: 'q', options: ['a', 'b'], authorId: 'u' });
  repo.polls.vote(pid, 'u', 1);
  const data = repo.backup.exportGuild(g);
  assert.ok(repo.backup.validate(data));
  repo.members.addCoins(g, 'u', 1000);
  settings.set(g, 'theme', 'dark');
  repo.backup.importGuild(g, data);
  assert.strictEqual(repo.members.get(g, 'u').coins, 500);
  assert.strictEqual(settings.get(g).theme, 'light');
  assert.strictEqual(repo.polls.tally(pid)[0].c, 1);
  assert.strictEqual(repo.members.get('other-guild', 'u').coins, 7);
  assert.throws(() => repo.backup.importGuild('another', data), /GUILD_MISMATCH/);
});

test('game registry exposes all games and choices', () => {
  assert.deepStrictEqual(games.list().map((g) => g.id), ['fortnite', 'efootball', 'fc', 'gta', 'skate', 'freefire']);
  assert.strictEqual(games.choices().length, 6);
  assert.ok(games.choices().length <= 25);
  for (const g of games.list()) {
    assert.ok(g.modes.length && g.ranks.length <= 25 && g.ranks.length && g.news && g.info?.about?.ar && g.accountLabel.ar, g.id);
    assert.ok(g.news.type === 'fortnite-api' || /^https:\/\//.test(g.news.rss), `${g.id} news source`);
  }
  assert.deepStrictEqual(games.choicesWith('pois').map((c) => c.value), ['fortnite', 'freefire']);
  assert.deepStrictEqual(games.choicesWith('formations').map((c) => c.value), ['efootball', 'fc']);
});

test('every game has fun content and default news toggle', () => {
  const fun = require('../src/data/fun');
  const defaults = require('../src/config/defaults');
  for (const g of games.list()) {
    assert.ok(fun.jokes[g.id]?.length >= 3, `jokes ${g.id}`);
    assert.ok(fun.challenges[g.id]?.length >= 3, `challenges ${g.id}`);
    assert.strictEqual(defaults.news.games[g.id], true);
  }
});

test('game roles panel fits Discord component limits', () => {
  const panel = require('../src/systems/gameRoles').panel(null);
  assert.ok(panel.components.length <= 5);
  const ids = panel.components.slice(1).flatMap((r) => r.toJSON().components.map((c) => c.custom_id));
  for (const g of games.list()) assert.ok(ids.includes(`groles:rank:${g.id}`), `rank button ${g.id}`);
  for (const r of panel.components) assert.ok(r.toJSON().components.length <= 5);
});

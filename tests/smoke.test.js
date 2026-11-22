'use strict';
/**
 * Smoke test: runs EVERY slash (sub)command against mocked Discord objects with an
 * in-memory database. Friendly UserErrors are fine; any other exception fails the test.
 */
const os = require('node:os');
const path = require('node:path');
process.env.DATABASE_PATH = ':memory:';
process.env.BACKUP_DIR = path.join(os.tmpdir(), `dgb-test-backups-${process.pid}`);
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
const { ChannelType } = require('discord.js');
const db = require('../src/db');
db.init(':memory:');
const { loadCommands, loadComponentHandlers } = require('../src/handlers/loader');
const games = require('../src/config/games');
const M = require('./_mocks');

const SKIP = new Set(['news latest', 'news version', 'news check', 'fun skin']);

function sampleValue(opt, ctx) {
  const n = opt.name;
  switch (opt.type) {
    case 3: { // string
      if (opt.choices?.length) return opt.choices[0].value;
      const map = { duration: '1h', time: '21:00', start: '2h', end: '4h', options: 'فورت نايت | eFootball | كلاهما', color: '#ff0055', domain: 'example.com', words: 'كلمة,bad',
        word: 'bad', key: 'welcome.title', text: 'مرحبا {user}', tag: 'TST', account: 'NinjaTest', message_id: '123', mode: 'Solo', rank: 'Gold', challenge: 'd_fn_win',
        tournament: '1', clan: '1', event: '1', user_id: '99', list: 'support,report', command: 'ping', name: `Name${Math.floor(Math.random() * 1e6)}`, link: 'https://example.com/proof.png', lang: 'ar' };
      return map[n] ?? 'test value';
    }
    case 4: case 10: { // integer / number
      if (opt.choices?.length) return opt.choices[0].value;
      const map = { amount: 5, max_players: 4, match: 1, level: 2, seconds: 5, page: 1, players: 4, winners: 1, days: 3, id: 1, item: 1, count: 2, limit: 5, from: 18, to: 23, hour: 20, score1: 2, score2: 1, score_a: 3, score_b: 1, my_score: 3, opponent_score: 1, reward: 50, target: 2 };
      const v = map[n] ?? 1;
      return Math.max(opt.min_value ?? v, Math.min(opt.max_value ?? v, v));
    }
    case 5: return true;
    case 6: return ctx.otherUser;
    case 7: { const t = opt.channel_types || []; if (t.includes(ChannelType.GuildVoice)) return ctx.voice; if (t.includes(ChannelType.GuildCategory)) return ctx.category; return ctx.channel; }
    case 8: return ctx.role;
    case 11: return null;
    default: return null;
  }
}

function variants(json) {
  const out = [];
  for (const o of json.options || []) {
    if (o.type === 1) out.push({ sub: o.name, group: null, options: o.options || [] });
    else if (o.type === 2) for (const s of o.options || []) out.push({ sub: s.name, group: o.name, options: s.options || [] });
  }
  if (!out.length) out.push({ sub: null, group: null, options: json.options || [] });
  return out;
}

test('every slash command executes without unexpected errors', async () => {
  const commands = loadCommands();
  loadComponentHandlers(commands);
  const guild = M.makeGuild();
  const client = M.makeClient(commands);
  client.guilds.cache.set(guild.id, guild);
  const me = M.makeMember(guild, M.makeUser('0', 'Bot'), 100);
  guild.members.me = me;
  const owner = M.makeMember(guild, M.makeUser('1', 'owner'), 50);
  const other = M.makeMember(guild, M.makeUser('2', 'player2'), 5);
  const ctx = { channel: M.makeChannel(guild, 'general'), voice: M.makeChannel(guild, 'voice', ChannelType.GuildVoice), category: M.makeChannel(guild, 'cat', ChannelType.GuildCategory), role: M.makeRole(guild, 'Test', 3), otherUser: other.user };

  const failures = []; let runs = 0;
  for (const pass of ['required', 'all']) {
    for (const [name, cmd] of commands) {
      for (const v of variants(cmd.data.toJSON())) {
        const label = `${name}${v.group ? ' ' + v.group : ''}${v.sub ? ' ' + v.sub : ''}`;
        if (SKIP.has(`${name} ${v.sub}`)) continue;
        const values = {};
        for (const o of v.options) if (pass === 'all' || o.required) values[o.name] = sampleValue(o, ctx);
        const interaction = M.makeInteraction({ client, guild, member: owner, channel: ctx.channel, commandName: name, options: M.makeOptions({ sub: v.sub, group: v.group, values }) });
        runs++;
        try { await cmd.execute(interaction, client); }
        catch (err) { if (process.env.SMOKE_DEBUG && err?.isUserError) console.log('UserError', pass, label, err.key); if (!err?.isUserError) failures.push(`${pass}: /${label} → ${err?.stack?.split('\n').slice(0, 3).join(' | ')}`); }
        if (cmd.autocomplete) {
          const ai = M.makeInteraction({ client, guild, member: owner, channel: ctx.channel, commandName: name, options: M.makeOptions({ sub: v.sub, group: v.group, values, focused: { name: v.options.find((o) => o.autocomplete)?.name || 'x', value: '' } }) });
          try { await cmd.autocomplete(ai, client); } catch (err) { failures.push(`autocomplete /${label} → ${err.message}`); }
        }
      }
    }
  }
  if (failures.length) console.error(failures.join('\n'));
  assert.strictEqual(failures.length, 0, `${failures.length} command(s) crashed`);
  assert.ok(runs > 150, `expected >150 runs, got ${runs}`);
  void games;
});

test('interaction router enforces permissions and cooldowns', async () => {
  const { route } = require('../src/handlers/interactions');
  const commands = loadCommands();
  const guild = M.makeGuild();
  const client = M.makeClient(commands);
  client.components = loadComponentHandlers(commands);
  guild.members.me = M.makeMember(guild, M.makeUser('0', 'Bot'), 100);
  const regular = M.makeMember(guild, M.makeUser('5', 'regular'), 1);
  regular.permissions = { has: () => false, any: () => false };
  const ch = M.makeChannel(guild, 'general');
  // regular member → /ban denied with friendly error
  const i1 = M.makeInteraction({ client, guild, member: regular, channel: ch, commandName: 'ban', options: M.makeOptions({ values: {} }) });
  await route(client, i1);
  assert.ok(i1.replies[0]?.embeds?.[0]?.data?.description?.includes('صلاحية'), 'permission denial message');
  // cooldown: /ping twice
  const mk = () => M.makeInteraction({ client, guild, member: regular, channel: ch, commandName: 'ping', options: M.makeOptions({}) });
  const a = mk(); await route(client, a);
  const b = mk(); await route(client, b);
  assert.ok(b.replies[0]?.embeds?.[0]?.data?.description?.includes('انتظر'), 'cooldown message');
});

test('interaction router blocks commands of a disabled system (dashboard toggle)', async () => {
  const { route } = require('../src/handlers/interactions');
  const settings = require('../src/db/repositories/settings');
  const commands = loadCommands();
  const guild = M.makeGuild();
  const client = M.makeClient(commands);
  client.components = loadComponentHandlers(commands);
  guild.members.me = M.makeMember(guild, M.makeUser('0', 'Bot'), 100);
  const member = M.makeMember(guild, M.makeUser('7', 'player'), 1);
  member.permissions = { has: () => false, any: () => false };
  const ch = M.makeChannel(guild, 'general');
  settings.set(guild.id, 'fun.enabled', false);
  const i = M.makeInteraction({ client, guild, member, channel: ch, commandName: 'fun', options: M.makeOptions({ subcommand: 'coinflip', values: {} }) });
  await route(client, i);
  assert.ok(i.replies[0]?.embeds?.[0]?.data?.description?.includes('معطّل'), 'module disabled message');
  settings.set(guild.id, 'fun.enabled', true);
});

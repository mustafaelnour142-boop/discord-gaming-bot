'use strict';
/** Social links: helper (normalize / buttons), welcome DM buttons, DM auto-reply + cooldown. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { ButtonStyle } = require('discord.js');
const settings = require('../src/db/repositories/settings');
const socials = require('../src/systems/socials');
const welcome = require('../src/systems/welcome');
const messageCreate = require('../src/events/messageCreate');
const M = require('./_mocks');

const TIKTOK = 'https://www.tiktok.com/@eln0ur_1';
const INSTAGRAM = 'https://www.instagram.com/m_9_sta4a/';

test('helper: defaults give TikTok + Instagram link buttons', () => {
  const list = socials.forGuild('111');
  assert.deepStrictEqual(list.map((s) => s.url), [TIKTOK, INSTAGRAM]);
  const row = socials.buttons(list).toJSON();
  assert.strictEqual(row.components.length, 2);
  for (const b of row.components) { assert.strictEqual(b.style, ButtonStyle.Link); assert.ok(b.url.startsWith('https://')); }
  assert.deepStrictEqual(row.components.map((b) => b.label), ['TikTok', 'Instagram']);
});

test('helper: cleans tracking params / missing scheme, rejects bad or wrong-host URLs, supports arrays', () => {
  assert.strictEqual(socials.cleanUrl('www.tiktok.com/@eln0ur_1', 'tiktok'), TIKTOK);
  assert.strictEqual(socials.cleanUrl('https://www.instagram.com/m_9_sta4a?hvrq=bHUwamt2MnJ0cHJs&utm_source=qr', 'instagram'), 'https://www.instagram.com/m_9_sta4a');
  assert.strictEqual(socials.cleanUrl('https://evil.example.com/x', 'tiktok'), null);
  assert.strictEqual(socials.cleanUrl('javascript:alert(1)', 'tiktok'), null);
  const arr = socials.normalize([{ platform: 'instagram', url: INSTAGRAM }, { label: 'Site', url: 'https://example.com' }, { platform: 'tiktok', url: 'nope tiktok' }]);
  assert.deepStrictEqual(arr.map((s) => s.label), ['Instagram', 'Site']);
  assert.strictEqual(socials.buttons([]), null);
});

test('helper: DM lookup falls back to defaults and honours explicit home-guild config', () => {
  const client = { guilds: { cache: new Map() } };
  assert.deepStrictEqual(socials.forDm(client).list.map((s) => s.url), [TIKTOK, INSTAGRAM]);
  settings.set(socials.HOME_GUILD_ID, 'socials', { tiktok: TIKTOK });
  assert.deepStrictEqual(socials.forDm(client).list.map((s) => s.url), [TIKTOK]);
  settings.set(socials.HOME_GUILD_ID, 'socials', {});
  assert.deepStrictEqual(socials.forDm(client).list, []);
  const raw = settings.getRaw(socials.HOME_GUILD_ID); delete raw.socials; settings.save(socials.HOME_GUILD_ID, raw);
});

test('welcome DM: sent with social link buttons when welcome.dm is on', async () => {
  const guild = M.makeGuild();
  const user = M.makeUser('501', 'newbie');
  const member = M.makeMember(guild, user);
  const sent = [];
  member.send = async (p) => { sent.push(p); };
  settings.set(guild.id, 'welcome.dm', false);
  await welcome.onJoin(member);
  assert.strictEqual(sent.length, 0);
  settings.set(guild.id, 'welcome.dm', true);
  await welcome.onJoin(member);
  assert.strictEqual(sent.length, 1);
  const p = sent[0];
  assert.strictEqual(p.embeds.length, 1);
  const urls = p.components[0].toJSON().components.map((b) => b.url);
  assert.deepStrictEqual(urls, [TIKTOK, INSTAGRAM]);
  const fields = p.embeds[0].toJSON().fields || [];
  assert.ok(fields.some((f) => f.value.includes(TIKTOK) && f.value.includes(INSTAGRAM)));
  settings.set(guild.id, 'welcome.dm', false);
});

test('DM auto-reply: replies to a user DM with buttons, ignores bots, cooldown stops spam', async () => {
  const client = { guilds: { cache: new Map() } };
  const mk = (id, bot = false) => {
    const sent = [];
    return { sent, msg: { guild: null, guildId: null, system: false, author: { id, bot, username: `u${id}` }, channel: { send: async (p) => { sent.push(p); } } } };
  };
  const a = mk('601');
  await messageCreate.execute(client, a.msg);
  assert.strictEqual(a.sent.length, 1);
  assert.deepStrictEqual(a.sent[0].components[0].toJSON().components.map((b) => b.url), [TIKTOK, INSTAGRAM]);
  assert.match(a.sent[0].embeds[0].toJSON().description, /السوشيال/);
  await messageCreate.execute(client, a.msg); // within 15s → cooldown
  assert.strictEqual(a.sent.length, 1);
  const b = mk('602', true);
  await messageCreate.execute(client, b.msg);
  assert.strictEqual(b.sent.length, 0);
  const c = mk('603');
  assert.strictEqual(await socials.onDirectMessage(client, c.msg), true);
});

test('client requests DirectMessages intent', () => {
  const src = require('node:fs').readFileSync(require.resolve('../src/index.js'), 'utf8');
  assert.match(src, /GatewayIntentBits\.DirectMessages/);
  assert.match(src, /Partials\.Channel/);
});

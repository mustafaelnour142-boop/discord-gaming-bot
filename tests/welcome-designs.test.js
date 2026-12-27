'use strict';
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const { ChannelType } = require('discord.js');
const M = require('./_mocks');
const settings = require('../src/db/repositories/settings');
const designs = require('../src/config/welcomeDesigns');
const cards = require('../src/systems/cards');
const welcome = require('../src/systems/welcome');
const { buildSchema, validateValue } = require('../src/dashboard/schema');
const { fetchPublicImage } = require('../src/systems/linkResolve');

test('design catalogue: 8 templates, real-photo backgrounds with names in 3 languages', () => {
  assert.strictEqual(designs.TEMPLATES.length, 8);
  const photos = designs.BACKGROUNDS.filter((b) => b.url);
  assert.ok(photos.length >= 12, 'at least 12 photo presets');
  for (const b of designs.BACKGROUNDS) {
    assert.ok(b.ar && b.en && b.de, `${b.id} named in ar/en/de`);
    if (b.url) assert.match(b.url, /^https:\/\/images\.unsplash\.com\/photo-/, `${b.id} is a real Unsplash photo`);
  }
  assert.ok(designs.backgroundIds.includes('custom') && designs.backgroundIds.includes('none'));
  const pub = designs.publicList();
  assert.ok(pub.backgrounds.find((b) => b.id === 'castle').thumb.includes('w=480'), 'thumbnails for the dashboard gallery');
});

test('every template renders a PNG card (photo and gradient)', async () => {
  for (const tp of designs.TEMPLATES) {
    const png = await cards.welcomeCard({
      template: tp.id, displayName: 'Elnour', username: 'elnour2837', memberCount: 14,
      serverName: 'UCHIHA CLAN', line1: 'Welcome to UCHIHA CLAN!', line2: "You're member #14", accent: '#8b5cf6',
    });
    assert.ok(Buffer.isBuffer(png) && png.length > 5000, `${tp.id} renders`);
    assert.strictEqual(png.subarray(1, 4).toString(), 'PNG');
  }
});

test('dashboard schema validates template/background/colour/options', () => {
  const schema = buildSchema([]);
  const ctx = { channels: [{ id: '123456789012345678', type: 0 }], roles: [], commandNames: [], guildId: 'g' };
  assert.strictEqual(validateValue('welcome.template', schema['welcome.template'], 'glass', ctx), 'glass');
  assert.strictEqual(validateValue('welcome.background', schema['welcome.background'], 'castle', ctx), 'castle');
  assert.strictEqual(validateValue('welcome.color', schema['welcome.color'], '#00E5FF', ctx), '#00e5ff');
  assert.throws(() => validateValue('welcome.template', schema['welcome.template'], 'nope', ctx));
  assert.throws(() => validateValue('welcome.color', schema['welcome.color'], 'red', ctx));
  assert.throws(() => validateValue('welcome.autoDeleteMinutes', schema['welcome.autoDeleteMinutes'], -1, ctx));
});

test('background URL choice: preset, custom, none, legacy image', () => {
  const base = { welcome: { background: 'castle', image: null } };
  assert.match(welcome.backgroundUrl(base), /unsplash/);
  assert.strictEqual(welcome.backgroundUrl({ welcome: { background: 'none', image: 'https://x/y.png' } }), null);
  assert.strictEqual(welcome.backgroundUrl({ welcome: { background: 'custom', image: 'https://x/y.png' } }), 'https://x/y.png');
  assert.strictEqual(welcome.backgroundUrl({ welcome: { background: 'starry-mountains', image: 'https://x/legacy.png' } }), 'https://x/legacy.png');
});

test('SSRF-safe background fetch: private targets refused, image accepted, fallback on failure', async () => {
  await assert.rejects(fetchPublicImage('http://127.0.0.1/x.png'), (e) => e.kind === 'private');
  await assert.rejects(fetchPublicImage('https://169.254.169.254/latest/meta-data'), (e) => e.kind === 'private');
  const ok = await fetchPublicImage('https://images.unsplash.com/photo-x', {
    lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    transportImpl: async () => ({ status: 200, location: null, contentType: 'image/jpeg', body: Buffer.from([1, 2, 3]) }),
  });
  assert.strictEqual(ok.length, 3);
  const fb = await welcome.fetchBackground(
    { welcome: { background: 'custom', image: 'http://127.0.0.1/x.png' } },
  );
  assert.strictEqual(fb, null, 'failed background falls back to gradient instead of breaking');
});

function world(gid) {
  const guild = M.makeGuild(); guild.id = gid; guild.name = 'UCHIHA CLAN'; guild.memberCount = 14;
  const sent = [];
  const welcomeCh = { id: 'ch-w', name: 'welcome', type: ChannelType.GuildText, isTextBased: () => true,
    send: async (m) => { const msg = { id: 'm1', payload: m, reactions: [], react: async (e) => msg.reactions.push(e), delete: async () => {} }; sent.push(msg); return msg; } };
  const rulesCh = { id: 'ch-r', name: 'rules', type: ChannelType.GuildText, isTextBased: () => true };
  guild.channels.cache.set(welcomeCh.id, welcomeCh);
  guild.channels.cache.set(rulesCh.id, rulesCh);
  settings.set(gid, 'channels.welcome', welcomeCh.id);
  settings.set(gid, 'welcome.background', 'none'); // no network in tests
  return { guild, sent, welcomeCh, rulesCh };
}

test('onJoin: top text, card, buttons, wave reaction; returning wording; first-message 🎉', async () => {
  const w = world('g-welcome-1');
  settings.set('g-welcome-1', 'welcome.buttonsRules', true);
  settings.set('g-welcome-1', 'welcome.rulesChannelId', w.rulesCh.id);
  const member = M.makeMember(w.guild, M.makeUser('555555555555555555', 'Elnour'), 1);
  await welcome.onJoin(member);
  const first = w.sent.at(-1);
  assert.match(first.payload.content, /Elnour|555555555555555555/);
  assert.strictEqual(first.payload.files.length, 1, 'card image attached');
  assert.strictEqual(first.payload.embeds[0].data.image.url, 'attachment://welcome.png');
  assert.strictEqual(first.payload.components.length, 1, 'rules button row');
  assert.deepStrictEqual(first.reactions, ['👋']);

  // first message gets 🎉 exactly once
  const msg = { guild: w.guild, author: { id: member.id, bot: false }, reactions: [], react: async (e) => msg.reactions.push(e) };
  assert.strictEqual(await welcome.onFirstMessage(msg), true);
  assert.deepStrictEqual(msg.reactions, ['🎉']);
  assert.strictEqual(await welcome.onFirstMessage(msg), false, 'only the first message');

  // rejoin -> returning wording
  await welcome.onJoin(member);
  assert.match(w.sent.at(-1).payload.content, /رجع|عودة|back/i);
  settings.set('g-welcome-1', 'welcome.returning', false);
  await welcome.onJoin(member);
  assert.doesNotMatch(w.sent.at(-1).payload.content, /رجع/);
});

test('options off: no wave reaction, no buttons, card off falls back to embed image', async () => {
  const w = world('g-welcome-2');
  settings.set('g-welcome-2', 'welcome.reactWave', false);
  settings.set('g-welcome-2', 'welcome.card', false);
  settings.set('g-welcome-2', 'welcome.background', 'castle');
  const member = M.makeMember(w.guild, M.makeUser('666666666666666666', 'NewGuy'), 1);
  await welcome.onJoin(member);
  const msg = w.sent.at(-1);
  assert.deepStrictEqual(msg.reactions, []);
  assert.strictEqual(msg.payload.components.length, 0);
  assert.strictEqual(msg.payload.files.length, 0);
  assert.match(msg.payload.embeds[0].data.image.url, /unsplash/, 'preset photo shown in embed when card is off');
});

test('no configured channel: welcome discovered by name, persisted, card sent (the UCHIHA bug)', async () => {
  const guild = M.makeGuild(); guild.id = 'g-welcome-disc'; guild.name = 'UCHIHA CLAN'; guild.memberCount = 15;
  const sent = [];
  const ch = { id: 'ch-disc', name: '👋・welcome', type: ChannelType.GuildText, isTextBased: () => true,
    send: async (m) => { const msg = { id: 'm9', payload: m, reactions: [], react: async (e) => msg.reactions.push(e) }; sent.push(msg); return msg; } };
  guild.channels.cache.set(ch.id, ch);
  settings.set('g-welcome-disc', 'welcome.background', 'none');
  assert.strictEqual(settings.get('g-welcome-disc').channels.welcome, null, 'starts unconfigured');
  const member = M.makeMember(guild, M.makeUser('777777777777777777', 'NewOne'), 1);
  await welcome.onJoin(member);
  assert.strictEqual(sent.length, 1, 'card message sent without manual setup');
  assert.strictEqual(sent[0].payload.files.length, 1, 'welcome card attached');
  assert.strictEqual(settings.get('g-welcome-disc').channels.welcome, 'ch-disc', 'discovered channel persisted');
});

test('Arabic welcome channel name discovered; unwritable configured channel falls through', async () => {
  const guild = M.makeGuild(); guild.id = 'g-welcome-ar'; guild.memberCount = 3;
  const sent = [];
  const ch = { id: 'ch-ar', name: '🌟・الترحيب', type: ChannelType.GuildText, isTextBased: () => true,
    send: async (m) => { sent.push(m); return { id: 'm', react: async () => {} }; } };
  guild.channels.cache.set(ch.id, ch);
  settings.set('g-welcome-ar', 'channels.welcome', 'missing-id');
  settings.set('g-welcome-ar', 'welcome.background', 'none');
  await welcome.onJoin(M.makeMember(guild, M.makeUser('888888888888888888', 'Arab'), 1));
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(settings.get('g-welcome-ar').channels.welcome, 'ch-ar');
});

test('no welcome channel anywhere: auto-created, persisted, card sent (2026-12-27 UCHIHA bug)', async () => {
  const guild = M.makeGuild(); guild.id = 'g-welcome-none'; guild.name = 'UCHIHA CLAN'; guild.memberCount = 17;
  settings.set('g-welcome-none', 'welcome.background', 'none');
  const member = M.makeMember(guild, M.makeUser('999999999999999999', 'Lost'), 1);
  assert.strictEqual(welcome.resolveWelcomeChannel(member, settings.get('g-welcome-none')).channel, null, 'cache-only resolve finds nothing');
  await welcome.onJoin(member); // must create 👋・welcome instead of alerting staff
  const createdId = settings.get('g-welcome-none').channels.welcome;
  assert.ok(createdId, 'auto-created channel persisted');
  assert.match(guild.channels.cache.get(createdId).name, /welcome/);
});

test('decorated names discovered: fancy unicode, Arabic diacritics, 👋 marker', async () => {
  for (const [gid, name] of [['g-welcome-fancy', '👋│𝐰𝐞𝐥𝐜𝐨𝐦𝐞'], ['g-welcome-diac', '🌟・التَّرحيب'], ['g-welcome-wave', '👋・الاستقبال-الجدد']]) {
    const guild = M.makeGuild(); guild.id = gid; guild.memberCount = 5;
    const sent = [];
    const ch = { id: 'ch-' + gid, name, type: ChannelType.GuildText, isTextBased: () => true,
      send: async (m) => { sent.push(m); return { id: 'm', react: async () => {} }; } };
    guild.channels.cache.set(ch.id, ch);
    settings.set(gid, 'welcome.background', 'none');
    await welcome.onJoin(M.makeMember(guild, M.makeUser('111111111111111111', 'Deco'), 1));
    assert.strictEqual(sent.length, 1, name + ' receives the welcome');
    assert.strictEqual(settings.get(gid).channels.welcome, ch.id);
  }
  assert.strictEqual(welcome.normalizeChannelName('𝐖𝐄𝐋𝐂𝐎𝐌𝐄'), 'welcome');
});

test('stale cache: fresh fetch finds the welcome channel', async () => {
  const guild = M.makeGuild(); guild.id = 'g-welcome-fetch'; guild.memberCount = 5;
  const sent = [];
  const ch = { id: 'ch-fetch', name: 'welcome', type: ChannelType.GuildText, isTextBased: () => true,
    send: async (m) => { sent.push(m); return { id: 'm', react: async () => {} }; } };
  guild.channels.fetch = async () => { guild.channels.cache.set(ch.id, ch); return guild.channels.cache; };
  settings.set('g-welcome-fetch', 'welcome.background', 'none');
  await welcome.onJoin(M.makeMember(guild, M.makeUser('222222222222222222', 'Fresh'), 1));
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(settings.get('g-welcome-fetch').channels.welcome, 'ch-fetch');
});

test('existing but unwritable welcome channel: bot grants itself send, no duplicate', async () => {
  const guild = M.makeGuild(); guild.id = 'g-welcome-perm'; guild.memberCount = 5;
  const sent = []; let writable = false; let edited = null;
  const ch = { id: 'ch-perm', name: '👋・welcome', type: ChannelType.GuildText, isTextBased: () => true,
    permissionsFor: () => ({ has: () => writable }),
    permissionOverwrites: { edit: async (id, perms) => { edited = { id, perms }; writable = true; } },
    send: async (m) => { sent.push(m); return { id: 'm', react: async () => {} }; } };
  guild.channels.cache.set(ch.id, ch);
  guild.members.me = { id: 'bot-1', permissions: { has: () => true } };
  settings.set('g-welcome-perm', 'welcome.background', 'none');
  await welcome.onJoin(M.makeMember(guild, M.makeUser('333333333333333333', 'Perm'), 1));
  assert.strictEqual(edited.id, 'bot-1');
  assert.strictEqual(edited.perms.SendMessages, true);
  assert.strictEqual(sent.length, 1, 'welcome sent to the existing channel');
  assert.strictEqual(settings.get('g-welcome-perm').channels.welcome, 'ch-perm');
});

test('no create permission: system channel fallback; failure alert deduped for a day', async () => {
  const guild = M.makeGuild(); guild.id = 'g-welcome-sys'; guild.memberCount = 5;
  const sent = [];
  guild.systemChannel = { id: 'ch-sys', name: 'general', type: ChannelType.GuildText, isTextBased: () => true,
    send: async (m) => { sent.push(m); return { id: 'm', react: async () => {} }; } };
  guild.members.me = { id: 'bot-1', permissions: { has: () => false } };
  settings.set('g-welcome-sys', 'welcome.background', 'none');
  await welcome.onJoin(M.makeMember(guild, M.makeUser('444444444444444444', 'Sys'), 1));
  assert.strictEqual(sent.length, 1, 'system channel receives the welcome');
  assert.strictEqual(await welcome.reportFailure(guild, 'x'), true);
  assert.strictEqual(await welcome.reportFailure(guild, 'x'), false, 'second alert same day suppressed');
});

test('UCHIHA existing 〔📊〕welcome adopted at startup, persisted, no duplicate created', async () => {
  const guild = M.makeGuild(); guild.id = 'g-welcome-uchiha'; guild.name = 'UCHIHA CLAN'; guild.memberCount = 17;
  const sent = []; let writable = false; let creates = 0;
  const ch = { id: 'ch-uchiha-welcome', name: '〔📊〕welcome', type: ChannelType.GuildAnnouncement, isTextBased: () => true,
    permissionsFor: () => ({ has: () => writable }),
    permissionOverwrites: { edit: async () => { writable = true; } },
    send: async (m) => { sent.push(m); return { id: 'm', react: async () => {} }; } };
  guild.channels.cache.set(ch.id, ch);
  guild.channels.create = async () => { creates++; throw new Error('must not create a duplicate'); };
  guild.members.me = { id: 'bot-1', permissions: { has: () => true } };
  settings.set('g-welcome-uchiha', 'welcome.background', 'none');
  assert.strictEqual(settings.get('g-welcome-uchiha').channels.welcome, null, 'starts unconfigured');
  const adopted = await welcome.adoptExistingWelcomeChannel(guild);
  assert.strictEqual(adopted.channel.id, 'ch-uchiha-welcome');
  assert.strictEqual(settings.get('g-welcome-uchiha').channels.welcome, 'ch-uchiha-welcome', 'existing channel persisted');
  assert.strictEqual(creates, 0, 'no duplicate channel created');
  await welcome.onJoin(M.makeMember(guild, M.makeUser('555555555555555555', 'UchihaNew'), 1));
  assert.strictEqual(sent.length, 1, 'welcome card sent to the existing channel');
  assert.strictEqual(creates, 0);
});

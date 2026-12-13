'use strict';
/**
 * One-off provisioning for TEAM FALCONS: backs up settings, creates the birthday + free-games channels and roles through the REST API
 * (idempotent: reuses things with the same name) and stores the settings. Never prints the token.
 *   node scripts/provision-birthdays-freegames.js <guildId> <birthdayCategoryId> <freegamesCategoryId> <backupPath>
 */
const fs = require('node:fs');
const { REST, Routes, PermissionFlagsBits: P, ChannelType } = require('discord.js');
const config = require('../src/config');
require('../src/db').init(config.databasePath);
const settings = require('../src/db/repositories/settings');
const db = require('../src/db');

(async () => {
  const [guildId, bdCat, fgCat, backup] = process.argv.slice(2);
  const rest = new REST({ version: '10' }).setToken(config.token);
  const row = db.get().prepare('SELECT data FROM guild_settings WHERE guild_id = ?').get(guildId);
  fs.writeFileSync(backup, JSON.stringify({ guildId, savedAt: new Date().toISOString(), raw: row ? JSON.parse(row.data) : null }, null, 2));
  console.log('settings backup written:', backup);
  const me = await rest.get(Routes.user('@me'));
  const channels = await rest.get(Routes.guildChannels(guildId));
  const roles = await rest.get(Routes.guildRoles(guildId));
  const everyone = guildId;
  const mkRole = async (name, color, mentionable) => roles.find((r) => r.name === name) || rest.post(Routes.guildRoles(guildId), { body: { name, color, mentionable, hoist: false, permissions: '0' }, reason: 'birthdays/free games' });
  const mkChannel = async (name, parent, topic) => channels.find((c) => c.name === name && c.type === ChannelType.GuildText) || rest.post(Routes.guildChannels(guildId), { body: {
    name, type: ChannelType.GuildText, parent_id: parent, topic,
    permission_overwrites: [
      { id: everyone, type: 0, allow: String(P.ViewChannel | P.ReadMessageHistory | P.AddReactions), deny: String(P.SendMessages | P.CreatePublicThreads | P.CreatePrivateThreads | P.SendMessagesInThreads) },
      { id: me.id, type: 1, allow: String(P.ViewChannel | P.SendMessages | P.EmbedLinks | P.ReadMessageHistory | P.AttachFiles) },
    ],
  }, reason: 'birthdays/free games' });
  const bdRole = await mkRole('🎂│عيد ميلاد', 0xff69b4, false);
  const fgRole = await mkRole('🎮│ألعاب مجانية', 0x2ecc71, true);
  const bdChan = await mkChannel('〔🎂〕أعياد-الميلاد', bdCat, 'تهاني أعياد الميلاد 🎂 سجّل ميلادك بالأمر /birthday set');
  const fgChan = await mkChannel('〔🎮〕ألعاب-مجانية', fgCat, 'تنبيهات الألعاب المجانية 🎮 Epic / Steam وغيرها — خذ رتبة الألعاب المجانية عشان توصلك المنشنات');
  settings.set(guildId, 'birthdays.channelId', bdChan.id); settings.set(guildId, 'birthdays.roleId', bdRole.id);
  settings.set(guildId, 'freegames.channelId', fgChan.id); settings.set(guildId, 'freegames.pingRoleId', fgRole.id);
  console.log(JSON.stringify({ birthdayChannel: bdChan.id, birthdayRole: bdRole.id, freegamesChannel: fgChan.id, freegamesRole: fgRole.id }));
  process.exit(0);
})().catch((e) => { console.error('failed:', e.message); process.exit(1); });

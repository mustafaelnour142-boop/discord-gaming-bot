'use strict';
const { SlashCommandBuilder, version: djsVersion, ChannelType } = require('discord.js');
const { t } = require('../../utils/i18n');
const embeds = require('../../utils/embeds');
const { members, moderation } = require('../../db/repositories');
const { ts, formatDuration } = require('../../utils/time');
const games = require('../../config/games');
const reply = require('../../utils/reply');
const about = require('../../config/about');

module.exports = {
  data: new SlashCommandBuilder().setName('info').setDescription('معلومات عن السيرفر أو عضو أو البوت')
    .addSubcommand((s) => s.setName('server').setDescription('معلومات السيرفر'))
    .addSubcommand((s) => s.setName('user').setDescription('معلومات عضو').addUserOption((o) => o.setName('user').setDescription('العضو')))
    .addSubcommand((s) => s.setName('bot').setDescription('معلومات البوت'))
    .addSubcommand((s) => s.setName('avatar').setDescription('صورة عضو').addUserOption((o) => o.setName('user').setDescription('العضو')))
    .addSubcommand((s) => s.setName('role').setDescription('معلومات رتبة').addRoleOption((o) => o.setName('role').setDescription('الرتبة').setRequired(true))),
  cooldown: 5,
  async execute(interaction, client) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    if (sub === 'server') {
      const ch = guild.channels.cache;
      const e = embeds.base(g).setTitle(guild.name).setThumbnail(guild.iconURL({ size: 256 }))
        .addFields(
          { name: t(g, 'info.owner'), value: `<@${guild.ownerId}>`, inline: true },
          { name: t(g, 'info.created'), value: ts(guild.createdTimestamp, 'D'), inline: true },
          { name: t(g, 'info.members'), value: `${guild.memberCount} (🤖 ${guild.members.cache.filter((m) => m.user.bot).size})`, inline: true },
          { name: t(g, 'info.channels'), value: `💬 ${ch.filter((c) => c.type === ChannelType.GuildText).size} • 🔊 ${ch.filter((c) => c.type === ChannelType.GuildVoice).size}`, inline: true },
          { name: t(g, 'info.roles'), value: String(guild.roles.cache.size), inline: true },
          { name: t(g, 'info.boosts'), value: `${guild.premiumSubscriptionCount || 0} (Tier ${guild.premiumTier})`, inline: true },
        ).setFooter({ text: `ID: ${guild.id}` });
      for (const game of games.list()) {
        const roleId = require('../../db/repositories/settings').get(g).gameRoles?.[game.id];
        const role = roleId && guild.roles.cache.get(roleId);
        if (role) e.addFields({ name: `${game.emoji} ${game.name.ar}`, value: t(g, 'info.players', { n: role.members.size }), inline: true });
      }
      return reply.embed(interaction, e);
    }
    if (sub === 'user') {
      const user = interaction.options.getUser('user') || interaction.user;
      const member = await guild.members.fetch(user.id).catch(() => null);
      const row = members.get(g, user.id);
      const links = members.getLinks(g, user.id);
      const e = embeds.base(g).setTitle(user.tag).setThumbnail(user.displayAvatarURL({ size: 256 }))
        .addFields(
          { name: 'ID', value: user.id, inline: true },
          { name: t(g, 'info.accountCreated'), value: ts(user.createdTimestamp, 'D'), inline: true },
          { name: t(g, 'info.joined'), value: member ? ts(member.joinedTimestamp, 'D') : '—', inline: true },
          { name: t(g, 'info.level'), value: `${row.level} (${row.xp} XP)`, inline: true },
          { name: t(g, 'info.coins'), value: String(row.coins), inline: true },
          { name: t(g, 'info.warns'), value: String(moderation.countWarns(g, user.id)), inline: true },
          { name: 'VIP', value: row.vip_tier || '—', inline: true },
          { name: t(g, 'info.record'), value: `${row.wins}W / ${row.losses}L / ${row.draws}D`, inline: true },
          { name: t(g, 'info.lastActive'), value: row.last_active ? ts(row.last_active, 'R') : '—', inline: true },
        );
      if (links.length) e.addFields({ name: t(g, 'info.linkedAccounts'), value: links.map((l) => `${games.displayName(l.game)}: \`${l.account || '—'}\`${l.rank ? ` • ${l.rank}` : ''}`).join('\n') });
      if (member) e.addFields({ name: t(g, 'info.roles'), value: member.roles.cache.filter((r) => r.id !== g).sort((a, b) => b.position - a.position).map((r) => `<@&${r.id}>`).slice(0, 20).join(' ') || '—' });
      return reply.embed(interaction, e);
    }
    if (sub === 'bot') {
      const mem = process.memoryUsage().rss / 1024 / 1024;
      const e = embeds.base(g).setTitle(client.user.username).setThumbnail(client.user.displayAvatarURL())
        .setDescription(t(g, 'about.botDescription', { games: games.list().map((x) => `${x.emoji} ${x.name.en}`).join(' • ') }))
        .addFields(
          { name: t(g, 'about.designerTitle'), value: t(g, 'about.designerValue', { name: about.designer.name, github: about.designer.github, instagram: about.designer.instagram, tiktok: about.designer.tiktok }), inline: false },
          { name: t(g, 'about.abilitiesTitle'), value: t(g, 'about.abilities'), inline: false },
          { name: t(g, 'info.uptime'), value: formatDuration(client.uptime), inline: true },
          { name: t(g, 'info.ping'), value: `${client.ws.ping}ms`, inline: true },
          { name: t(g, 'info.servers'), value: String(client.guilds.cache.size), inline: true },
          { name: t(g, 'info.commands'), value: String(client.commands.size), inline: true },
          { name: t(g, 'info.memory'), value: `${mem.toFixed(1)} MB`, inline: true },
          { name: 'Node / discord.js', value: `${process.version} / v${djsVersion}`, inline: true },
        );
      return reply.embed(interaction, e);
    }
    if (sub === 'avatar') {
      const user = interaction.options.getUser('user') || interaction.user;
      return reply.embed(interaction, embeds.base(g).setTitle(user.tag).setImage(user.displayAvatarURL({ size: 1024 })));
    }
    if (sub === 'role') {
      const role = interaction.options.getRole('role');
      return reply.embed(interaction, embeds.base(g).setColor(role.color || 0x99aab5).setTitle(role.name).addFields(
        { name: 'ID', value: role.id, inline: true }, { name: t(g, 'info.members'), value: String(role.members.size), inline: true },
        { name: t(g, 'info.created'), value: ts(role.createdTimestamp, 'D'), inline: true }, { name: t(g, 'info.color'), value: role.hexColor, inline: true }));
    }
  },
};

'use strict';
const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { members } = require('../../db/repositories');
const leveling = require('../../systems/leveling');
const cards = require('../../systems/cards');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { num } = require('../../utils/helpers');

/** Achievement labels derived from a member row (pure, exported for tests). */
function achievements(row) {
  const out = [];
  if (row.level >= 50) out.push('👑 أسطورة المستوى 50');
  else if (row.level >= 25) out.push('💎 مستوى 25+');
  else if (row.level >= 10) out.push('⭐ مستوى 10+');
  if (row.wins >= 50) out.push('🏆 50 فوزًا');
  else if (row.wins >= 10) out.push('🏆 10 انتصارات');
  if (row.messages >= 5000) out.push('💬 5000 رسالة');
  else if (row.messages >= 1000) out.push('💬 1000 رسالة');
  if (row.voice_minutes >= 6000) out.push('🔊 100 ساعة صوت');
  else if (row.voice_minutes >= 600) out.push('🔊 10 ساعات صوت');
  if (row.daily_streak >= 30) out.push('🔥 سلسلة 30 يومًا');
  else if (row.daily_streak >= 7) out.push('🔥 سلسلة 7 أيام');
  if (row.coins >= 10000) out.push('🪙 10000 نقطة');
  if (!out.length) out.push('🌱 بداية الرحلة');
  return out.slice(0, 4);
}

module.exports = {
  data: new SlashCommandBuilder().setName('profile').setDescription('بطاقة بروفايل احترافية: المستوى والنقاط والإنجازات')
    .addUserOption((o) => o.setName('user').setDescription('العضو (اختياري)')),
  cooldown: 10,
  achievements,
  async execute(interaction) {
    const g = interaction.guildId;
    const user = interaction.options.getUser('user') || interaction.user;
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    const row = members.get(g, user.id);
    const { level, current, needed } = leveling.levelFromXp(row.xp);
    const rank = members.rankOf(g, user.id, 'xp');
    await interaction.deferReply();
    try {
      const png = await cards.profileCard({
        displayName: member?.displayName || user.displayName || user.username,
        username: user.username,
        // Member's real Discord avatar: server-specific avatar first, then the
        // account avatar; displayAvatarURL falls back to Discord's default.
        avatarURL: (member || user).displayAvatarURL({ extension: 'png', size: 512, forceStatic: true }),
        serverName: interaction.guild.name,
        level, rank, xpCurrent: current, xpNeeded: needed, totalXp: row.xp,
        coins: row.coins, messages: row.messages, voiceMinutes: row.voice_minutes,
        wins: row.wins, losses: row.losses, streak: row.daily_streak,
        vipTier: row.vip_tier, achievements: achievements(row),
        accent: member?.displayColor || undefined,
      });
      return interaction.editReply({ files: [new AttachmentBuilder(png, { name: 'nexora-profile.png' })] });
    } catch {
      // Canvas unavailable → rich embed fallback with the same data.
      const e = embeds.base(g).setTitle(`👤 ${member?.displayName || user.username}`)
        .setThumbnail((member || user).displayAvatarURL({ extension: 'png', size: 512, forceStatic: true }))
        .setDescription(t(g, 'profile.fallback', { level, rank }))
        .addFields(
          { name: '✨ XP', value: `${num(current)} / ${num(needed)} (${num(row.xp)})`, inline: true },
          { name: '🪙', value: num(row.coins), inline: true },
          { name: '💬', value: num(row.messages), inline: true },
          { name: '🔊', value: `${num(row.voice_minutes)}`, inline: true },
          { name: '🏆', value: `${row.wins}W / ${row.losses}L`, inline: true },
          { name: '🔥', value: String(row.daily_streak), inline: true },
          { name: t(g, 'profile.achievements'), value: achievements(row).join('\n') },
        );
      return interaction.editReply({ embeds: [e] });
    }
  },
};

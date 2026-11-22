'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { members } = require('../../db/repositories');
const reply = require('../../utils/reply');
/** AFK status (feature 29). */
module.exports = {
  data: new SlashCommandBuilder().setName('afk').setDescription('ضع حالتك AFK (بعيد)').addStringOption((o) => o.setName('reason').setDescription('السبب').setMaxLength(200)),
  cooldown: 10,
  async execute(interaction) {
    const reason = interaction.options.getString('reason') || '—';
    members.update(interaction.guildId, interaction.user.id, { afk_reason: reason, afk_since: Date.now() });
    const m = interaction.member;
    if (m.manageable && !m.displayName.startsWith('[AFK]')) await m.setNickname(`[AFK] ${m.displayName}`.slice(0, 32)).catch(() => {});
    return reply.ok(interaction, 'afk.set', { reason });
  },
};

'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { economy } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { ts } = require('../../utils/time');
module.exports = {
  data: new SlashCommandBuilder().setName('inventory').setDescription('مشترياتك من المتجر').addUserOption((o) => o.setName('user').setDescription('العضو')),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    const user = interaction.options.getUser('user') || interaction.user;
    const inv = economy.inventory(g, user.id);
    return reply.embed(interaction, embeds.info(g, inv.map((i) => `• **${i.name || '?'}** (${i.type || '?'})${i.expires_at ? ` — ⏳ ${ts(i.expires_at, 'R')}` : ''}`).join('\n') || t(g, 'shop.inventoryEmpty')).setTitle(t(g, 'shop.inventoryTitle', { user: user.username })));
  },
};

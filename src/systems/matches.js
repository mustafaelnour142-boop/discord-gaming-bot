'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { matches, members } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const challenges = require('./challenges');

/** Match history with opponent confirmation (feature 36). */
function confirmRow(guildId, id) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('match', 'ok', id)).setLabel(t(guildId, 'common.confirm')).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(cid('match', 'no', id)).setLabel(t(guildId, 'matches.dispute')).setStyle(ButtonStyle.Danger),
  );
}

function applyResult(guildId, m) {
  if (m.winner) {
    const loser = m.winner === m.p1 ? m.p2 : m.p1;
    members.recordResult(guildId, m.winner, 'win'); members.recordResult(guildId, loser, 'loss');
    members.addCoins(guildId, m.winner, 30);
    challenges.track(guildId, m.winner, 'match_win', 1, m.game);
  } else { members.recordResult(guildId, m.p1, 'draw'); members.recordResult(guildId, m.p2, 'draw'); }
  challenges.track(guildId, m.p1, 'match', 1, m.game); challenges.track(guildId, m.p2, 'match', 1, m.game);
}

module.exports = {
  customIdPrefix: 'match', confirmRow, applyResult,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const m = matches.get(Number(args[0]));
    if (!m || m.status !== 'pending') return interaction.reply({ embeds: [embeds.error(g, t(g, 'matches.notPending'))], flags: MessageFlags.Ephemeral });
    const opponent = m.created_by === m.p1 ? m.p2 : m.p1;
    if (interaction.user.id !== opponent) return interaction.reply({ embeds: [embeds.error(g, t(g, 'matches.onlyOpponent'))], flags: MessageFlags.Ephemeral });
    if (action === 'ok') { matches.setStatus(m.id, 'confirmed'); applyResult(g, m); }
    else matches.setStatus(m.id, 'disputed');
    return interaction.update({ embeds: [embeds.base(g, action === 'ok' ? 'success' : 'warning').setDescription(t(g, action === 'ok' ? 'matches.confirmed' : 'matches.disputed', { id: m.id }))], components: [] });
  },
};

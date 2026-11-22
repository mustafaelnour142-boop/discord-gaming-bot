'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { giveaways, members } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid, shuffle } = require('../utils/helpers');
const { ts } = require('../utils/time');
const logger = require('../utils/logger');

/** Giveaways (feature 31). */
function render(guildId, gw, ended = false, winners = []) {
  const count = giveaways.entries(gw.id).length;
  const e = embeds.base(guildId, ended ? 'info' : 'success').setTitle(`🎉 ${gw.prize}`)
    .setDescription([
      t(guildId, ended ? 'giveaways.ended' : 'giveaways.endsAt', { time: ts(gw.ends_at, 'R') }),
      t(guildId, 'giveaways.host', { user: `<@${gw.host_id}>` }),
      t(guildId, 'giveaways.winnersCount', { n: gw.winners }),
      gw.required_role ? t(guildId, 'giveaways.requiredRole', { role: `<@&${gw.required_role}>` }) : null,
      gw.min_level ? t(guildId, 'giveaways.minLevel', { level: gw.min_level }) : null,
      t(guildId, 'giveaways.entries', { n: count }),
      ended ? t(guildId, 'giveaways.winners', { users: winners.length ? winners.map((w) => `<@${w}>`).join(', ') : '—' }) : null,
    ].filter(Boolean).join('\n')).setFooter({ text: `Giveaway #${gw.id}` });
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(cid('gw', 'enter', gw.id)).setLabel(t(guildId, 'giveaways.enter')).setEmoji('🎉').setStyle(ButtonStyle.Success).setDisabled(ended));
  return { embeds: [e], components: [row] };
}

function pickWinners(entries, n) { return shuffle(entries).slice(0, n); }

async function end(client, gwId, reroll = false) {
  const gw = giveaways.get(gwId);
  if (!gw || (gw.ended && !reroll)) return null;
  const winners = pickWinners(giveaways.entries(gw.id), gw.winners);
  giveaways.end(gw.id, winners);
  const guild = client.guilds.cache.get(gw.guild_id);
  const ch = guild?.channels.cache.get(gw.channel_id);
  if (!ch) return winners;
  const msg = gw.message_id && await ch.messages.fetch(gw.message_id).catch(() => null);
  if (msg) await msg.edit(render(gw.guild_id, gw, true, winners)).catch(() => {});
  await ch.send({ content: winners.length ? t(gw.guild_id, 'giveaways.congrats', { users: winners.map((w) => `<@${w}>`).join(', '), prize: gw.prize }) : t(gw.guild_id, 'giveaways.noEntries') }).catch((e) => logger.debug(e.message));
  return winners;
}

module.exports = {
  customIdPrefix: 'gw', render, end, pickWinners,
  async handleComponent(interaction, { args }) {
    const g = interaction.guildId;
    const gw = giveaways.get(Number(args[0]));
    const eph = (key, vars, type = 'error') => interaction.reply({ embeds: [embeds[type](g, t(g, key, vars))], flags: MessageFlags.Ephemeral });
    if (!gw || gw.ended) return eph('giveaways.notActive');
    if (gw.required_role && !interaction.member.roles.cache.has(gw.required_role)) return eph('giveaways.needRole', { role: `<@&${gw.required_role}>` });
    if (gw.min_level && members.get(g, interaction.user.id).level < gw.min_level) return eph('giveaways.needLevel', { level: gw.min_level });
    if (!giveaways.enter(gw.id, interaction.user.id)) { giveaways.leave(gw.id, interaction.user.id); await interaction.update(render(g, gw)); return interaction.followUp({ embeds: [embeds.info(g, t(g, 'giveaways.left'))], flags: MessageFlags.Ephemeral }); }
    await interaction.update(render(g, gw));
    return interaction.followUp({ embeds: [embeds.success(g, t(g, 'giveaways.entered'))], flags: MessageFlags.Ephemeral });
  },
};

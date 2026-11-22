'use strict';
const { ActionRowBuilder, StringSelectMenuBuilder, MessageFlags } = require('discord.js');
const { potw, members } = require('../db/repositories');
const settings = require('../db/repositories/settings');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const { ts } = require('../utils/time');

const REWARD = 1000;

/** Player of the week vote (feature 21). */
async function render(guild, poll, ended = false) {
  const g = guild.id;
  const tally = Object.fromEntries(potw.tally(poll.id).map((r) => [r.candidate_id, r.c]));
  const total = Object.values(tally).reduce((a, b) => a + b, 0);
  const names = {};
  for (const id of poll.candidates) names[id] = (await guild.members.fetch(id).catch(() => null))?.displayName || id;
  const e = embeds.base(g, ended ? 'success' : 'primary').setTitle(t(g, 'potw.title', { week: poll.week_key }))
    .setDescription(poll.candidates.map((id) => `<@${id}> — \`${embeds.bar(tally[id] || 0, total, 10)}\` ${tally[id] || 0}`).join('\n'))
    .addFields({ name: ended ? t(g, 'potw.winner') : t(g, 'potw.endsAt'), value: ended ? (poll.winner_id ? `🏅 <@${poll.winner_id}>` : '—') : ts(poll.ends_at, 'R') })
    .setFooter({ text: `POTW #${poll.id}` });
  const comps = ended ? [] : [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(cid('potw', 'vote', poll.id)).setPlaceholder(t(g, 'potw.placeholder'))
    .addOptions(poll.candidates.slice(0, 25).map((id) => ({ label: String(names[id]).slice(0, 100), value: id }))))];
  return { embeds: [e], components: comps };
}

async function close(client, pollId) {
  const poll = potw.get(pollId);
  if (!poll || poll.status !== 'open') return null;
  const guild = client.guilds.cache.get(poll.guild_id);
  const top = potw.tally(poll.id)[0];
  const winner = top?.candidate_id || null;
  potw.close(poll.id, winner);
  if (!guild) return winner;
  const s = settings.get(guild.id);
  if (winner) {
    members.addCoins(guild.id, winner, REWARD);
    if (s.roles.potw) {
      const role = guild.roles.cache.get(s.roles.potw);
      if (role) { for (const m of role.members.values()) await m.roles.remove(role).catch(() => {}); const w = await guild.members.fetch(winner).catch(() => null); await w?.roles.add(role).catch(() => {}); }
    }
  }
  const ch = guild.channels.cache.get(poll.channel_id);
  const msg = ch && poll.message_id && await ch.messages.fetch(poll.message_id).catch(() => null);
  if (msg) await msg.edit(await render(guild, { ...poll, winner_id: winner }, true)).catch(() => {});
  if (ch && winner) await ch.send({ embeds: [embeds.success(guild.id, t(guild.id, 'potw.announce', { user: `<@${winner}>`, coins: REWARD }))] }).catch(() => {});
  return winner;
}

module.exports = {
  customIdPrefix: 'potw', render, close, REWARD,
  async handleComponent(interaction, { args }) {
    const g = interaction.guildId;
    const poll = potw.get(Number(args[0]));
    if (!poll || poll.status !== 'open') return interaction.reply({ embeds: [embeds.error(g, t(g, 'potw.notOpen'))], flags: MessageFlags.Ephemeral });
    const choice = interaction.values[0];
    if (choice === interaction.user.id) return interaction.reply({ embeds: [embeds.error(g, t(g, 'potw.noSelfVote'))], flags: MessageFlags.Ephemeral });
    potw.vote(poll.id, interaction.user.id, choice);
    await interaction.update(await render(interaction.guild, poll));
    return interaction.followUp({ embeds: [embeds.success(g, t(g, 'potw.voted', { user: `<@${choice}>` }))], flags: MessageFlags.Ephemeral });
  },
};

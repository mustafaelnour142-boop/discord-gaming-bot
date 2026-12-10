'use strict';
const { ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const games = require('../config/games');
const settings = require('../db/repositories/settings');
const { members, stats } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const { UserError } = require('../utils/errors');

/** Get (or create) the role for a game. Feature 3. */
async function ensureGameRole(guild, gameId) {
  const s = settings.get(guild.id);
  const game = games.get(gameId);
  let role = s.gameRoles?.[gameId] && guild.roles.cache.get(s.gameRoles[gameId]);
  if (!role) role = guild.roles.cache.find((r) => r.name === game.roleName);
  if (!role) role = await guild.roles.create({ name: game.roleName, color: game.color, mentionable: true, reason: 'Game role' });
  if (s.gameRoles?.[gameId] !== role.id) settings.set(guild.id, `gameRoles.${gameId}`, role.id);
  return role;
}

/** Get (or create) the rank role for a game, e.g. "Fortnite • Champion" or "Free Fire • Heroic". Feature 16. */
async function ensureRankRole(guild, gameId, rank) {
  const s = settings.get(guild.id);
  const game = games.get(gameId);
  const stored = s.rankRoles?.[gameId]?.[rank];
  let role = stored && guild.roles.cache.get(stored);
  const name = `${game.roleName} • ${rank}`;
  if (!role) role = guild.roles.cache.find((r) => r.name === name);
  if (!role) role = await guild.roles.create({ name, color: game.color, reason: 'Game rank role' });
  if (stored !== role.id) settings.set(guild.id, `rankRoles.${gameId}.${rank}`, role.id);
  return role;
}

async function setRank(member, gameId, rank) {
  const game = games.get(gameId);
  if (!game || !game.ranks.includes(rank)) throw new UserError('errors.invalidRank');
  const s = settings.get(member.guild.id);
  for (const r of game.ranks) {
    const id = s.rankRoles?.[gameId]?.[r];
    if (id && r !== rank && member.roles.cache.has(id)) await member.roles.remove(id).catch(() => {});
  }
  const role = await ensureRankRole(member.guild, gameId, rank);
  await member.roles.add(role);
  members.setLinkRank(member.guild.id, member.id, gameId, rank);
  return role;
}

function panel(guildId) {
  const lang = settings.get(guildId).language;
  const e = embeds.base(guildId).setTitle(t(guildId, 'gameroles.panelTitle')).setDescription(t(guildId, 'gameroles.panelDesc'));
  for (const g of games.list()) e.addFields({ name: `${g.emoji} ${g.name[lang] || g.name.en}`, value: g.modes.slice(0, 5).join(' • '), inline: true });
  const select = new StringSelectMenuBuilder().setCustomId(cid('groles', 'pick')).setPlaceholder(t(guildId, 'gameroles.placeholder')).setMinValues(0).setMaxValues(games.list().length)
    .addOptions(games.list().map((g) => ({ label: g.name[lang] || g.name.en, value: g.id, emoji: g.emoji })));
  const btns = games.list().slice(0, 20).map((g) => new ButtonBuilder().setCustomId(cid('groles', 'rank', g.id)).setLabel(t(guildId, 'gameroles.setRankBtn', { game: g.name[lang] || g.name.en }).slice(0, 80)).setEmoji(g.emoji).setStyle(ButtonStyle.Secondary));
  const rows = [];
  for (let i = 0; i < btns.length; i += 5) rows.push(new ActionRowBuilder().addComponents(btns.slice(i, i + 5)));
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(select), ...rows] };
}

module.exports = {
  customIdPrefix: 'groles',
  ensureGameRole, ensureRankRole, setRank, panel,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    if (action === 'pick') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const chosen = new Set(interaction.values);
      const added = []; const removed = [];
      for (const game of games.list()) {
        const role = await ensureGameRole(interaction.guild, game.id);
        const has = interaction.member.roles.cache.has(role.id);
        if (chosen.has(game.id) && !has) { await interaction.member.roles.add(role); added.push(role.name); stats.gameActivity(g, game.id, 'role'); }
        if (!chosen.has(game.id) && has) { await interaction.member.roles.remove(role); removed.push(role.name); }
      }
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'gameroles.updated', { added: added.join('، ') || '—', removed: removed.join('، ') || '—' }))] });
    }
    if (action === 'rank') {
      const game = games.get(args[0]);
      const select = new StringSelectMenuBuilder().setCustomId(cid('groles', 'setrank', game.id)).setPlaceholder(t(g, 'gameroles.rankPlaceholder'))
        .addOptions(game.ranks.slice(0, 25).map((r) => ({ label: r, value: r })));
      return interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], flags: MessageFlags.Ephemeral });
    }
    if (action === 'setrank') {
      const role = await setRank(interaction.member, args[0], interaction.values[0]);
      return interaction.update({ content: '', embeds: [embeds.success(g, t(g, 'gameroles.rankSet', { role: `<@&${role.id}>` }))], components: [] });
    }
  },
};

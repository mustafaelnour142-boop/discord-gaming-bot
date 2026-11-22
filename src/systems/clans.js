'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');
const settings = require('../db/repositories/settings');
const { clans, matches } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const games = require('../config/games');
const { UserError } = require('../utils/errors');
const perms = require('../utils/permissions');

const MAX_MEMBERS = 25;

/** Teams/clans with private role + text/voice channels (feature 15). */
async function create(interaction, { name, tag, game, description }) {
  const g = interaction.guildId;
  if (clans.memberClan(g, interaction.user.id)) throw new UserError('clans.alreadyInClan');
  if (clans.byName(g, name) || clans.byName(g, tag)) throw new UserError('clans.nameTaken');
  const id = clans.create(g, { name, tag, game, leaderId: interaction.user.id, description });
  const guild = interaction.guild;
  const s = settings.get(g);
  const role = await guild.roles.create({ name: `[${tag}] ${name}`, color: games.get(game)?.color, reason: 'Clan created' });
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak] },
    { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] },
  ];
  const parent = s.categories.clans || null;
  const text = await guild.channels.create({ name: `clan-${tag}`.toLowerCase(), type: ChannelType.GuildText, parent, permissionOverwrites: overwrites });
  const voice = await guild.channels.create({ name: `🔊 ${tag}`, type: ChannelType.GuildVoice, parent, permissionOverwrites: overwrites });
  clans.update(id, { role_id: role.id, text_channel_id: text.id, voice_channel_id: voice.id });
  await interaction.member.roles.add(role).catch(() => {});
  await text.send({ embeds: [embeds.success(g, t(g, 'clans.welcomeChannel', { name, leader: `<@${interaction.user.id}>` }))] });
  return clans.get(id);
}

async function addMember(guild, clan, userId, role = 'member') {
  if (clans.members(clan.id).length >= MAX_MEMBERS) throw new UserError('clans.full', { max: MAX_MEMBERS });
  clans.addMember(clan.id, guild.id, userId, role);
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member && clan.role_id) await member.roles.add(clan.role_id).catch(() => {});
}

async function removeMember(guild, clan, userId) {
  clans.removeMember(clan.id, userId);
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member && clan.role_id) await member.roles.remove(clan.role_id).catch(() => {});
}

async function disband(guild, clan) {
  for (const id of [clan.text_channel_id, clan.voice_channel_id]) if (id) await guild.channels.cache.get(id)?.delete('Clan disbanded').catch(() => {});
  if (clan.role_id) await guild.roles.cache.get(clan.role_id)?.delete('Clan disbanded').catch(() => {});
  clans.remove(clan.id);
}

function infoEmbed(guildId, clan) {
  const list = clans.members(clan.id);
  const icon = { leader: '👑', officer: '⭐', member: '•' };
  return embeds.base(guildId).setColor(games.get(clan.game)?.color ?? 0x5865f2)
    .setTitle(`[${clan.tag}] ${clan.name}`)
    .setDescription(clan.description || null)
    .addFields(
      { name: t(guildId, 'clans.game'), value: games.displayName(clan.game), inline: true },
      { name: t(guildId, 'clans.points'), value: String(clan.points), inline: true },
      { name: t(guildId, 'clans.record'), value: `${clan.wins}W / ${clan.losses}L`, inline: true },
      { name: `${t(guildId, 'clans.members')} (${list.length}/${MAX_MEMBERS})`, value: list.map((m) => `${icon[m.role]} <@${m.user_id}>`).join('\n').slice(0, 1024) || '—' },
    );
}

/** Elo-like points for clan wars (feature 35). Pure. */
function warPoints(ptsA, ptsB, aWon, k = 32) {
  const expA = 1 / (1 + 10 ** ((ptsB - ptsA) / 400));
  const delta = Math.round(k * ((aWon ? 1 : 0) - expA));
  return { a: delta, b: -delta };
}

async function finishWar(guild, war, scoreA, scoreB) {
  const a = clans.get(war.clan_a); const b = clans.get(war.clan_b);
  if (scoreA === scoreB) { clans.finishWar(war.id, scoreA, scoreB, null); return { a, b, winner: null, delta: { a: 0, b: 0 } }; }
  const aWon = scoreA > scoreB;
  const delta = warPoints(a.points, b.points, aWon);
  clans.addPoints(a.id, delta.a, aWon); clans.addPoints(b.id, delta.b, !aWon);
  const winner = aWon ? a.id : b.id;
  clans.finishWar(war.id, scoreA, scoreB, winner);
  matches.create({ guildId: guild.id, game: war.game, type: 'clanwar', p1: `clan:${a.id}`, p2: `clan:${b.id}`, score1: scoreA, score2: scoreB, winner: `clan:${winner}`, refId: war.id, createdBy: war.created_by });
  return { a, b, winner, delta };
}

module.exports = {
  customIdPrefix: ['clan', 'cwar'], create, addMember, removeMember, disband, infoEmbed, warPoints, finishWar, MAX_MEMBERS,
  inviteRow: (guildId, clanId) => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('clan', 'accept', clanId)).setLabel(t(guildId, 'common.accept')).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(cid('clan', 'decline', clanId)).setLabel(t(guildId, 'common.decline')).setStyle(ButtonStyle.Danger)),
  warRow: (guildId, warId) => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('cwar', 'accept', warId)).setLabel(t(guildId, 'common.accept')).setEmoji('⚔️').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(cid('cwar', 'decline', warId)).setLabel(t(guildId, 'common.decline')).setStyle(ButtonStyle.Danger)),
  async handleComponent(interaction, { system, action, args }) {
    const g = interaction.guildId;
    const eph = (key, vars) => interaction.reply({ embeds: [embeds.error(g, t(g, key, vars))], flags: MessageFlags.Ephemeral });
    if (system === 'clan') {
      const clan = clans.get(Number(args[0]));
      if (!clan) return eph('clans.notFound');
      if (!clans.getInvite(clan.id, interaction.user.id)) return eph('clans.noInvite');
      clans.deleteInvite(clan.id, interaction.user.id);
      if (action === 'decline') return interaction.update({ embeds: [embeds.info(g, t(g, 'clans.inviteDeclined', { user: `<@${interaction.user.id}>` }))], components: [] });
      if (clans.memberClan(g, interaction.user.id)) return eph('clans.alreadyInClan');
      await addMember(interaction.guild, clan, interaction.user.id);
      return interaction.update({ embeds: [embeds.success(g, t(g, 'clans.joined', { user: `<@${interaction.user.id}>`, clan: clan.name }))], components: [] });
    }
    // clan war accept/decline — only the opponent clan's leader/officer or a mod
    const war = clans.getWar(Number(args[0]));
    if (!war || war.status !== 'pending') return eph('clanwars.notPending');
    const mine = clans.memberClan(g, interaction.user.id);
    const allowed = (mine && mine.id === war.clan_b && ['leader', 'officer'].includes(mine.member_role)) || perms.hasLevel(interaction.member, 'mod');
    if (!allowed) return eph('clanwars.onlyOpponent');
    clans.setWarStatus(war.id, action === 'accept' ? 'accepted' : 'declined');
    const a = clans.get(war.clan_a); const b = clans.get(war.clan_b);
    return interaction.update({ embeds: [embeds.base(g, action === 'accept' ? 'success' : 'error').setDescription(t(g, action === 'accept' ? 'clanwars.accepted' : 'clanwars.declined', { a: a.name, b: b.name, id: war.id }))], components: [] });
  },
};

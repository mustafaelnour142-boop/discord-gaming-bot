'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');
const games = require('../config/games');
const settings = require('../db/repositories/settings');
const { lfg, stats } = require('../db/repositories');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { cid } = require('../utils/helpers');
const { ts } = require('../utils/time');
const challenges = require('./challenges');

/** Advanced Looking-For-Group (feature 4). */
function render(post, guildId) {
  const game = games.get(post.game);
  const lang = settings.get(guildId).language;
  const full = post.members.length >= post.slots;
  const status = post.status === 'closed' ? t(guildId, 'lfg.statusClosed') : full ? t(guildId, 'lfg.statusFull') : t(guildId, 'lfg.statusOpen');
  const e = embeds.base(guildId).setColor(game?.color ?? 0x5865f2)
    .setTitle(`${game?.emoji || '🎮'} ${t(guildId, 'lfg.title', { game: game?.name[lang] || post.game })}`)
    .addFields(
      { name: t(guildId, 'lfg.host'), value: `<@${post.author_id}>`, inline: true },
      { name: t(guildId, 'lfg.mode'), value: post.mode || '—', inline: true },
      { name: t(guildId, 'lfg.rank'), value: post.rank || t(guildId, 'lfg.anyRank'), inline: true },
      { name: t(guildId, 'lfg.mic'), value: post.mic ? '🎙️ ✅' : '🔇', inline: true },
      { name: t(guildId, 'lfg.time'), value: post.start_at ? ts(post.start_at, 'f') + ` (${ts(post.start_at, 'R')})` : t(guildId, 'lfg.now'), inline: true },
      { name: t(guildId, 'lfg.status'), value: status, inline: true },
      { name: `${t(guildId, 'lfg.players')} (${post.members.length}/${post.slots})`, value: post.members.map((m) => `<@${m}>`).join('\n') || '—' },
    )
    .setFooter({ text: `LFG #${post.id}` });
  if (post.note) e.setDescription(post.note);
  if (post.voice_channel_id) e.addFields({ name: t(guildId, 'lfg.voice'), value: `<#${post.voice_channel_id}>` });
  const disabled = post.status === 'closed';
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(cid('lfg', 'join', post.id)).setLabel(t(guildId, 'lfg.join')).setStyle(ButtonStyle.Success).setEmoji('➕').setDisabled(disabled || full),
    new ButtonBuilder().setCustomId(cid('lfg', 'leave', post.id)).setLabel(t(guildId, 'lfg.leave')).setStyle(ButtonStyle.Secondary).setEmoji('➖').setDisabled(disabled),
    new ButtonBuilder().setCustomId(cid('lfg', 'voice', post.id)).setLabel(t(guildId, 'lfg.createVoice')).setStyle(ButtonStyle.Primary).setEmoji('🔊').setDisabled(disabled || !!post.voice_channel_id),
    new ButtonBuilder().setCustomId(cid('lfg', 'close', post.id)).setLabel(t(guildId, 'lfg.close')).setStyle(ButtonStyle.Danger).setEmoji('✖️').setDisabled(disabled),
  );
  return { embeds: [e], components: [row] };
}

async function create(interaction, opts) {
  const g = interaction.guildId;
  const s = settings.get(g);
  const channel = (s.channels.lfg && interaction.guild.channels.cache.get(s.channels.lfg)) || interaction.channel;
  const id = lfg.create({ guildId: g, channelId: channel.id, authorId: interaction.user.id, ...opts, expiresAt: (opts.startAt || Date.now()) + (opts.durationMs || 3 * 3600_000) });
  const post = lfg.get(id);
  const gameRole = s.gameRoles?.[opts.game];
  const msg = await channel.send({ content: opts.ping && gameRole ? `<@&${gameRole}>` : undefined, allowedMentions: { roles: opts.ping && gameRole ? [gameRole] : [] }, ...render(post, g) });
  lfg.update(id, { message_id: msg.id });
  stats.gameActivity(g, opts.game, 'lfg');
  challenges.track(g, interaction.user.id, 'lfg', 1, opts.game);
  return { post: { ...post, message_id: msg.id }, channel, message: msg };
}

async function refresh(guild, post) {
  const ch = guild.channels.cache.get(post.channel_id);
  const msg = ch && post.message_id && await ch.messages.fetch(post.message_id).catch(() => null);
  if (msg) await msg.edit(render(post, guild.id)).catch(() => {});
}

async function createVoice(guild, post) {
  const game = games.get(post.game);
  const parent = settings.get(guild.id).categories.tempVoice || guild.channels.cache.get(post.channel_id)?.parentId || null;
  const ch = await guild.channels.create({
    name: `${game?.emoji || '🎮'} LFG #${post.id}`, type: ChannelType.GuildVoice, parent, userLimit: post.slots,
    permissionOverwrites: [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] }, ...post.members.map((m) => ({ id: m, allow: [PermissionFlagsBits.Connect, PermissionFlagsBits.ViewChannel] }))],
  });
  require('../db/repositories').tempVoice.add(ch.id, guild.id, post.author_id);
  return ch;
}

async function close(guild, post, reasonStatus = 'closed') {
  lfg.update(post.id, { status: reasonStatus });
  await refresh(guild, { ...post, status: reasonStatus });
}

module.exports = {
  customIdPrefix: 'lfg', render, create, refresh, close,
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    const post = lfg.get(Number(args[0]));
    const eph = (key, vars, type = 'error') => interaction.reply({ embeds: [embeds[type](g, t(g, key, vars))], flags: MessageFlags.Ephemeral });
    if (!post || post.status === 'closed') return eph('lfg.notFound');
    const uid = interaction.user.id;
    if (action === 'join') {
      if (post.members.includes(uid)) return eph('lfg.alreadyIn');
      if (post.members.length >= post.slots) return eph('lfg.full');
      post.members.push(uid);
      const full = post.members.length >= post.slots;
      lfg.update(post.id, { members: post.members, status: full ? 'full' : 'open' });
      if (post.voice_channel_id) await interaction.guild.channels.cache.get(post.voice_channel_id)?.permissionOverwrites.edit(uid, { Connect: true, ViewChannel: true }).catch(() => {});
      await interaction.update(render({ ...post, status: full ? 'full' : 'open' }, g));
      if (full) await interaction.followUp({ content: t(g, 'lfg.nowFull', { players: post.members.map((m) => `<@${m}>`).join(' ') }) });
      return;
    }
    if (action === 'leave') {
      if (!post.members.includes(uid)) return eph('lfg.notIn');
      if (uid === post.author_id) return eph('lfg.hostCannotLeave');
      post.members = post.members.filter((m) => m !== uid);
      lfg.update(post.id, { members: post.members, status: 'open' });
      return interaction.update(render({ ...post, status: 'open' }, g));
    }
    if (action === 'voice') {
      if (!post.members.includes(uid)) return eph('lfg.notIn');
      const ch = await createVoice(interaction.guild, post);
      lfg.update(post.id, { voice_channel_id: ch.id });
      return interaction.update(render({ ...post, voice_channel_id: ch.id }, g));
    }
    if (action === 'close') {
      const perms = require('../utils/permissions');
      if (uid !== post.author_id && !perms.hasLevel(interaction.member, 'mod')) return eph('lfg.onlyHost');
      lfg.update(post.id, { status: 'closed' });
      return interaction.update(render({ ...post, status: 'closed' }, g));
    }
  },
};

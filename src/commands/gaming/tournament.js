'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const games = require('../../config/games');
const tourSys = require('../../systems/tournaments');
const { tournaments, members } = require('../../db/repositories');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { parseDateTime } = require('../../utils/time');
const { UserError } = require('../../utils/errors');

const tourOpt = (o) => o.setName('tournament').setDescription('البطولة').setRequired(true).setAutocomplete(true);
const getTour = (interaction) => {
  const tour = tournaments.get(Number(interaction.options.getString('tournament')));
  if (!tour || tour.guild_id !== interaction.guildId) throw new UserError('tournaments.notFound');
  return tour;
};

/** Tournaments: create, register, bracket, results, crowning (feature 17). */
module.exports = {
  data: new SlashCommandBuilder().setName('tournament').setDescription('نظام البطولات')
    .addSubcommand((s) => s.setName('create').setDescription('إنشاء بطولة (للإدارة)')
      .addStringOption((o) => o.setName('name').setDescription('اسم البطولة').setRequired(true).setMaxLength(80))
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addIntegerOption((o) => o.setName('max_players').setDescription('أقصى عدد لاعبين').setRequired(true).setMinValue(2).setMaxValue(128))
      .addStringOption((o) => o.setName('prize').setDescription('الجائزة').setMaxLength(100))
      .addStringOption((o) => o.setName('start').setDescription('موعد البدء: 2026-12-01 20:00'))
      .addStringOption((o) => o.setName('rules').setDescription('القوانين').setMaxLength(1000))
      .addChannelOption((o) => o.setName('channel').setDescription('قناة الإعلان').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('start').setDescription('إغلاق التسجيل وتوليد الشجرة (للإدارة)').addStringOption(tourOpt))
    .addSubcommand((s) => s.setName('result').setDescription('تسجيل نتيجة مباراة في الشجرة (للإدارة)').addStringOption(tourOpt)
      .addIntegerOption((o) => o.setName('match').setDescription('رقم المباراة (#)').setRequired(true))
      .addIntegerOption((o) => o.setName('score1').setDescription('نتيجة اللاعب الأول').setRequired(true).setMinValue(0))
      .addIntegerOption((o) => o.setName('score2').setDescription('نتيجة اللاعب الثاني').setRequired(true).setMinValue(0)))
    .addSubcommand((s) => s.setName('bracket').setDescription('عرض الشجرة').addStringOption(tourOpt))
    .addSubcommand((s) => s.setName('players').setDescription('المسجلون').addStringOption(tourOpt))
    .addSubcommand((s) => s.setName('kick').setDescription('إزالة لاعب من التسجيل (للإدارة)').addStringOption(tourOpt).addUserOption((o) => o.setName('user').setDescription('اللاعب').setRequired(true)))
    .addSubcommand((s) => s.setName('cancel').setDescription('إلغاء بطولة (للإدارة)').addStringOption(tourOpt))
    .addSubcommand((s) => s.setName('list').setDescription('البطولات')),
  cooldown: 5,
  subPermissions: { create: 'mod', start: 'mod', result: 'mod', kick: 'mod', cancel: 'mod' },
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'create') {
      const s = settings.get(g);
      const channel = interaction.options.getChannel('channel') || interaction.guild.channels.cache.get(s.channels.tournaments) || interaction.channel;
      const startStr = interaction.options.getString('start');
      const startsAt = startStr ? parseDateTime(startStr) : null;
      if (startStr && !startsAt) throw new UserError('errors.invalidTime');
      const id = tournaments.create(g, { name: interaction.options.getString('name'), game: interaction.options.getString('game'), maxPlayers: interaction.options.getInteger('max_players'),
        prize: interaction.options.getString('prize'), channelId: channel.id, createdBy: interaction.user.id, startsAt, rules: interaction.options.getString('rules') });
      const tour = tournaments.get(id);
      const gameRole = s.gameRoles?.[tour.game];
      const msg = await channel.send({ content: gameRole ? `<@&${gameRole}>` : undefined, ...tourSys.card(g, tour) });
      tournaments.update(id, { message_id: msg.id });
      return reply.ok(interaction, 'tournaments.created', { name: tour.name, channel: `<#${channel.id}>`, id }, true);
    }
    if (sub === 'list') {
      const list = tournaments.list(g);
      return reply.embed(interaction, embeds.info(g, list.map((x) => `\`#${x.id}\` **${x.name}** ${games.get(x.game)?.emoji || ''} — ${t(g, `tournaments.statuses.${x.status}`)}${x.winner_id ? ` 👑 <@${x.winner_id}>` : ''}`).join('\n') || t(g, 'tournaments.none')).setTitle(t(g, 'tournaments.listTitle')));
    }
    const tour = getTour(interaction);
    if (sub === 'bracket') return reply.embed(interaction, embeds.base(g).setTitle(`📊 ${tour.name}`).setDescription(tourSys.bracketText(g, tour.id)));
    if (sub === 'players') return reply.embed(interaction, embeds.info(g, tournaments.participants(tour.id).map((p, i) => `${i + 1}. <@${p.user_id}>`).join('\n') || '—').setTitle(`👥 ${tour.name}`));
    if (sub === 'kick') { tournaments.leave(tour.id, interaction.options.getUser('user').id); await tourSys.refresh(interaction.guild, tour); return reply.ok(interaction, 'tournaments.kicked', {}, true); }
    if (sub === 'cancel') { tournaments.update(tour.id, { status: 'cancelled' }); await tourSys.refresh(interaction.guild, { ...tour, status: 'cancelled' }); return reply.ok(interaction, 'tournaments.cancelled', { name: tour.name }); }
    if (sub === 'start') {
      if (tour.status !== 'registration') throw new UserError('tournaments.closed');
      tourSys.start(tour);
      const updated = tournaments.get(tour.id);
      await tourSys.refresh(interaction.guild, updated);
      const ch = interaction.guild.channels.cache.get(tour.channel_id);
      const players = tournaments.participants(tour.id).map((p) => `<@${p.user_id}>`).join(' ');
      await ch?.send({ content: players.slice(0, 1900), embeds: [embeds.base(g).setTitle(t(g, 'tournaments.startedTitle', { name: tour.name })).setDescription(tourSys.bracketText(g, tour.id))] });
      return reply.ok(interaction, 'tournaments.started', { name: tour.name }, true);
    }
    if (sub === 'result') {
      if (tour.status !== 'running') throw new UserError('tournaments.notRunning');
      const r = tourSys.reportResult(g, tour, interaction.options.getInteger('match'), interaction.options.getInteger('score1'), interaction.options.getInteger('score2'));
      const ch = interaction.guild.channels.cache.get(tour.channel_id);
      if (r.champion) {
        // crowning 👑
        members.addCoins(g, r.champion, 2000);
        const e = embeds.success(g, t(g, 'tournaments.crowned', { user: `<@${r.champion}>`, name: tour.name, prize: tour.prize || '—', runner: `<@${r.runnerUp}>` })).setTitle('👑🏆👑');
        await ch?.send({ content: `<@${r.champion}>`, embeds: [e] });
        await tourSys.refresh(interaction.guild, tournaments.get(tour.id));
        return reply.ok(interaction, 'tournaments.finishedOk', {}, true);
      }
      await ch?.send({ embeds: [embeds.info(g, t(g, 'tournaments.matchResult', { winner: `<@${r.winner}>`, s1: interaction.options.getInteger('score1'), s2: interaction.options.getInteger('score2') }))] });
      return reply.embed(interaction, embeds.base(g).setTitle(`📊 ${tour.name}`).setDescription(tourSys.bracketText(g, tour.id)), true);
    }
  },
  async autocomplete(interaction) {
    const q = interaction.options.getFocused();
    await interaction.respond(tournaments.search(interaction.guildId, q).map((x) => ({ name: `#${x.id} ${x.name} (${x.status})`.slice(0, 100), value: String(x.id) })));
  },
};

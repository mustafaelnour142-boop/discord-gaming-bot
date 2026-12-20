'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const clanSys = require('../../systems/clans');
const { clans } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { parseDateTime, ts } = require('../../utils/time');
const { UserError } = require('../../utils/errors');
const perms = require('../../utils/permissions');

/** Clan wars between teams (feature 35). */
module.exports = {
  data: new SlashCommandBuilder().setName('clanwar').setDescription('حروب الكلانات والمنافسات بين الفرق')
    .addSubcommand((s) => s.setName('challenge').setDescription('تحدي كلان آخر')
      .addStringOption((o) => o.setName('clan').setDescription('الكلان المنافس').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addStringOption((o) => o.setName('format').setDescription('الصيغة مثل BO3 أو 2v2').setMaxLength(50))
      .addStringOption((o) => o.setName('time').setDescription('الموعد: 21:00 أو 2026-12-01 20:00')))
    .addSubcommand((s) => s.setName('result').setDescription('تسجيل نتيجة حرب (قائد أحد الكلانين أو الإدارة)')
      .addIntegerOption((o) => o.setName('id').setDescription('رقم الحرب').setRequired(true))
      .addIntegerOption((o) => o.setName('score_a').setDescription('نتيجة الكلان المتحدي').setRequired(true).setMinValue(0))
      .addIntegerOption((o) => o.setName('score_b').setDescription('نتيجة الكلان المتحدَّى').setRequired(true).setMinValue(0)))
    .addSubcommand((s) => s.setName('history').setDescription('سجل الحروب').addStringOption((o) => o.setName('clan').setDescription('الكلان').setAutocomplete(true))),
  cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const name = (id) => { const c = clans.get(id); return c ? `[${c.tag}] ${c.name}` : '?'; };
    if (sub === 'challenge') {
      const mine = clans.memberClan(g, interaction.user.id);
      if (!mine || !['leader', 'officer'].includes(mine.member_role)) throw new UserError('clans.noClanPermission');
      const q = interaction.options.getString('clan');
      const opp = clans.get(Number(q)) || clans.byName(g, q);
      if (!opp) throw new UserError('clans.notFound');
      if (opp.id === mine.id) throw new UserError('clanwars.selfChallenge');
      const timeStr = interaction.options.getString('time');
      const scheduledAt = timeStr ? parseDateTime(timeStr) : null;
      if (timeStr && !scheduledAt) throw new UserError('errors.invalidTime');
      const id = clans.createWar(g, { clanA: mine.id, clanB: opp.id, game: interaction.options.getString('game'), format: interaction.options.getString('format') || 'BO3', scheduledAt, createdBy: interaction.user.id });
      const e = embeds.base(g, 'warning').setTitle(t(g, 'clanwars.challengeTitle', { id }))
        .setDescription(t(g, 'clanwars.challengeDesc', { a: name(mine.id), b: name(opp.id), game: games.displayName(interaction.options.getString('game')), format: interaction.options.getString('format') || 'BO3', time: scheduledAt ? ts(scheduledAt, 'F') : '—' }));
      return interaction.reply({ content: `<@${opp.leader_id}>${opp.role_id ? ` <@&${opp.role_id}>` : ''}`, allowedMentions: { users: [opp.leader_id], roles: opp.role_id ? [opp.role_id] : [] }, embeds: [e], components: [clanSys.warRow(g, id)] });
    }
    if (sub === 'result') {
      const war = clans.getWar(interaction.options.getInteger('id'));
      if (!war || war.guild_id !== g) throw new UserError('clanwars.notFound');
      if (war.status !== 'accepted') throw new UserError('clanwars.notAccepted');
      const mine = clans.memberClan(g, interaction.user.id);
      const isLeader = mine && [war.clan_a, war.clan_b].includes(mine.id) && mine.member_role === 'leader';
      if (!isLeader && !perms.hasLevel(interaction.member, 'mod')) throw new UserError('clans.noClanPermission');
      const r = await clanSys.finishWar(interaction.guild, war, interaction.options.getInteger('score_a'), interaction.options.getInteger('score_b'));
      return reply.ok(interaction, r.winner ? 'clanwars.finished' : 'clanwars.draw', { winner: r.winner ? name(r.winner) : '', a: name(war.clan_a), b: name(war.clan_b), sa: interaction.options.getInteger('score_a'), sb: interaction.options.getInteger('score_b'), delta: Math.abs(r.delta.a) });
    }
    const q = interaction.options.getString('clan');
    const c = q ? (clans.get(Number(q)) || clans.byName(g, q)) : null;
    const wars = clans.wars(g, c?.id || null, 15);
    const icon = { pending: '⏳', accepted: '⚔️', declined: '✖️', finished: '🏁' };
    return reply.embed(interaction, embeds.info(g, wars.map((w) => `${icon[w.status] || ''} \`#${w.id}\` ${name(w.clan_a)} ${w.status === 'finished' ? `**${w.score_a}-${w.score_b}**` : 'vs'} ${name(w.clan_b)} ${games.get(w.game)?.emoji || ''}${w.scheduled_at ? ` • ${ts(w.scheduled_at, 'R')}` : ''}`).join('\n') || '—').setTitle(t(g, 'clanwars.historyTitle')));
  },
  autocomplete: require('./clan').autocomplete,
};

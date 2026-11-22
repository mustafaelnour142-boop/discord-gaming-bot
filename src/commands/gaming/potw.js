'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const { potw } = require('../../db/repositories');
const potwSys = require('../../systems/potw');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { weekKey, parseDuration } = require('../../utils/time');
const { UserError } = require('../../utils/errors');

/** Player of the week (feature 21). */
module.exports = {
  data: new SlashCommandBuilder().setName('potw').setDescription('تصويت أفضل لاعب في الأسبوع')
    .addSubcommand((s) => s.setName('nominate').setDescription('رشّح لاعباً لهذا الأسبوع').addUserOption((o) => o.setName('user').setDescription('اللاعب').setRequired(true)).addStringOption((o) => o.setName('reason').setDescription('السبب').setMaxLength(200)))
    .addSubcommand((s) => s.setName('nominees').setDescription('المرشحون حتى الآن'))
    .addSubcommand((s) => s.setName('start').setDescription('بدء التصويت (للإدارة)').addStringOption((o) => o.setName('duration').setDescription('مدة التصويت (افتراضي 2d)'))
      .addChannelOption((o) => o.setName('channel').setDescription('القناة').addChannelTypes(ChannelType.GuildText))
      .addUserOption((o) => o.setName('c1').setDescription('مرشح يدوي')).addUserOption((o) => o.setName('c2').setDescription('مرشح يدوي')).addUserOption((o) => o.setName('c3').setDescription('مرشح يدوي')))
    .addSubcommand((s) => s.setName('end').setDescription('إنهاء التصويت وإعلان الفائز (للإدارة)'))
    .addSubcommand((s) => s.setName('history').setDescription('الفائزون السابقون')),
  cooldown: 5, subPermissions: { start: 'mod', end: 'mod' },
  async execute(interaction, client) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const week = weekKey();
    if (sub === 'nominate') {
      const u = interaction.options.getUser('user');
      if (u.bot || u.id === interaction.user.id) throw new UserError('potw.invalidNominee');
      potw.nominate(g, week, u.id, interaction.user.id, interaction.options.getString('reason'));
      return reply.ok(interaction, 'potw.nominated', { user: `<@${u.id}>` }, true);
    }
    if (sub === 'nominees') return reply.embed(interaction, embeds.info(g, potw.topNominees(g, week).map((n, i) => `${i + 1}. <@${n.nominee_id}> — ${n.c} 🗳️`).join('\n') || t(g, 'potw.noNominees')).setTitle(t(g, 'potw.nomineesTitle', { week })));
    if (sub === 'history') return reply.embed(interaction, embeds.info(g, potw.history(g).map((p) => `**${p.week_key}** — ${p.winner_id ? `🏅 <@${p.winner_id}>` : '—'}`).join('\n') || '—').setTitle(t(g, 'potw.historyTitle')));
    if (sub === 'end') {
      const cur = potw.current(g); if (!cur) throw new UserError('potw.notOpen');
      const w = await potwSys.close(client, cur.id);
      return reply.ok(interaction, 'potw.ended', { user: w ? `<@${w}>` : '—' }, true);
    }
    // start
    if (potw.current(g)) throw new UserError('potw.alreadyOpen');
    const manual = ['c1', 'c2', 'c3'].map((k) => interaction.options.getUser(k)).filter(Boolean).map((u) => u.id);
    const candidates = [...new Set([...manual, ...potw.topNominees(g, week, 10).map((n) => n.nominee_id)])].slice(0, 10);
    if (candidates.length < 2) throw new UserError('potw.needCandidates');
    const dur = parseDuration(interaction.options.getString('duration') || '2d');
    if (!dur) throw new UserError('errors.invalidDuration');
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const id = potw.create(g, week, candidates, channel.id, Date.now() + dur);
    const msg = await channel.send(await potwSys.render(interaction.guild, potw.get(id)));
    potw.setMessage(id, msg.id);
    return reply.ok(interaction, 'potw.started', { channel: `<#${channel.id}>` }, true);
  },
};

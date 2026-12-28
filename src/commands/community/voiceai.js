'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');
const voiceAi = require('../../systems/voiceAi');
const gemini = require('../../systems/ai/gemini');

module.exports = {
  data: new SlashCommandBuilder().setName('voice-ai').setDescription('الصوت المباشر: البوت يدخل الروم ويتكلم معاكم صوتيًا (للإدارة فقط)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName('join').setDescription('يدخل رومك الصوتي ويبدأ الكلام'))
    .addSubcommand((s) => s.setName('summon').setDescription('نادي عضو فريق باسمه العربي ييجي الروم بصوته وشخصيته')
      .addStringOption((o) => o.setName('member').setDescription('مين ييجي؟').setRequired(true).addChoices(
        ...Object.entries(voiceAi.PERSONAS).map(([id, p]) => ({ name: p.name, value: id }))))
      .addStringOption((o) => o.setName('topic').setDescription('الموضوع اللي عايزه فيه').setMaxLength(200)))
    .addSubcommand((s) => s.setName('leave').setDescription('يخرج من الروم الصوتي'))
    .addSubcommand((s) => s.setName('status').setDescription('حالة جلسة الصوت والاستخدام اليومي')),
  permission: 'admin',
  cooldown: 5,
  async execute(interaction) {
    const cfg = voiceAi.cfgFor(interaction.guildId);
    const isAdmin = interaction.memberPermissions?.any([PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild]);
    const hasAllowedRole = cfg.allowedRoles.length && interaction.member?.roles?.cache?.some((r) => cfg.allowedRoles.includes(r.id));
    if (!isAdmin && !hasAllowedRole) throw new UserError('voiceai.adminOnly');
    const sub = interaction.options.getSubcommand();
    if (sub === 'status') {
      return reply.info(interaction, 'voiceai.status', {
        state: voiceAi.hasSession(interaction.guildId)
          ? '🎙️ شغالة' + (voiceAi.sessionPersona(interaction.guildId) ? ' — اللي في الروم: ' + voiceAi.personaOf(voiceAi.sessionPersona(interaction.guildId)).name : '')
          : '⏸️ واقفة',
        used: Math.round(voiceAi.usedToday(interaction.guildId)),
        limit: cfg.dailyMinutes || '∞',
        session: cfg.sessionMinutes,
      }, true);
    }
    if (sub === 'leave') {
      if (!voiceAi.stopSession(interaction.guildId, 'command')) throw new UserError('voiceai.notRunning');
      return reply.ok(interaction, 'voiceai.left', {}, true);
    }
    if (sub === 'summon') {
      await interaction.deferReply();
      const out = await voiceAi.summonToVoice({ guild: interaction.guild, invoker: interaction.member,
        textChannel: interaction.channel, personaId: interaction.options.getString('member', true),
        topic: interaction.options.getString('topic') || null });
      return reply[out.ok ? 'ok' : 'warn'](interaction, 'voiceai.summon', { message: out.message });
    }
    // join
    if (!cfg.enabled) throw new UserError('voiceai.disabled');
    if (!gemini.hasKey()) throw new UserError('voiceai.noKey');
    const channel = interaction.member.voice.channel;
    if (!channel) throw new UserError('voiceai.notInVoice');
    if (cfg.allowedChannels.length && !cfg.allowedChannels.includes(channel.id)) throw new UserError('voiceai.channelNotAllowed');
    const me = interaction.guild.members.me;
    const perms = channel.permissionsFor(me);
    if (!perms?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) throw new UserError('voiceai.noPerms');
    if (voiceAi.hasSession(interaction.guildId)) throw new UserError('voiceai.already');
    if (!voiceAi.canStart(interaction.guildId, cfg.dailyMinutes)) throw new UserError('voiceai.dailyLimit', { limit: cfg.dailyMinutes });
    await interaction.deferReply();
    try {
      await voiceAi.startSession({ guild: interaction.guild, channel, textChannel: interaction.channel, cfg, invokerId: interaction.user.id });
    } catch (e) {
      if (e.code === 'noKey') throw new UserError('voiceai.noKey');
      if (e.code === 'already') throw new UserError('voiceai.already');
      if (e.code === 'dailyLimit') throw new UserError('voiceai.dailyLimit', { limit: cfg.dailyMinutes });
      throw new UserError('voiceai.joinFailed');
    }
    return reply.ok(interaction, 'voiceai.joined', { channel: `<#${channel.id}>`, session: cfg.sessionMinutes });
  },
};

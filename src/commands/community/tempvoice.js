'use strict';
const { SlashCommandBuilder } = require('discord.js');
const { tempVoice } = require('../../db/repositories');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');

/** Owner controls for temporary voice channels (feature 34). Hub configured with /config tempvoice or /setup quick. */
function ownedChannel(interaction) {
  const ch = interaction.member.voice.channel;
  const row = ch && tempVoice.get(ch.id);
  if (!row) throw new UserError('tempvoice.notInTemp');
  if (row.owner_id !== interaction.user.id) throw new UserError('tempvoice.notOwner');
  return ch;
}

module.exports = {
  data: new SlashCommandBuilder().setName('tempvoice').setDescription('التحكم في رومك الصوتي المؤقت')
    .addSubcommand((s) => s.setName('rename').setDescription('تغيير الاسم').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(90)))
    .addSubcommand((s) => s.setName('limit').setDescription('حد الأعضاء').addIntegerOption((o) => o.setName('limit').setDescription('0 = بلا حد').setRequired(true).setMinValue(0).setMaxValue(99)))
    .addSubcommand((s) => s.setName('lock').setDescription('قفل الروم'))
    .addSubcommand((s) => s.setName('unlock').setDescription('فتح الروم'))
    .addSubcommand((s) => s.setName('permit').setDescription('السماح لعضو بالدخول').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('kick').setDescription('طرد عضو من رومك').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('claim').setDescription('امتلاك الروم إذا غادر صاحبه'))
    .addSubcommand((s) => s.setName('password').setDescription('تعيين كلمة مرور للروم (فارغة = إلغاء)').addStringOption((o) => o.setName('password').setDescription('كلمة المرور').setMaxLength(50)))
    .addSubcommand((s) => s.setName('join').setDescription('دخول روم مؤقت بكلمة مرور').addChannelOption((o) => o.setName('channel').setDescription('الروم').setRequired(true)).addStringOption((o) => o.setName('password').setDescription('كلمة المرور').setRequired(true))),
  cooldown: 5,
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'claim') {
      const ch = interaction.member.voice.channel; const row = ch && tempVoice.get(ch.id);
      if (!row) throw new UserError('tempvoice.notInTemp');
      if (ch.members.has(row.owner_id)) throw new UserError('tempvoice.ownerPresent');
      tempVoice.setOwner(ch.id, interaction.user.id);
      await ch.permissionOverwrites.edit(interaction.user.id, { ManageChannels: true, MoveMembers: true, Connect: true });
      return reply.ok(interaction, 'tempvoice.claimed', {}, true);
    }
    if (sub === 'join') {
      const target = interaction.options.getChannel('channel');
      const row = tempVoice.get(target.id);
      if (!row?.password_hash) throw new UserError('tempvoice.notInTemp');
      const hash = require('node:crypto').createHash('sha256').update(interaction.options.getString('password')).digest('hex');
      if (hash !== row.password_hash) throw new UserError('tempvoice.wrongPassword');
      await target.permissionOverwrites.edit(interaction.user.id, { Connect: true, ViewChannel: true });
      if (interaction.member.voice.channel) await interaction.member.voice.setChannel(target).catch(() => {});
      return reply.ok(interaction, 'tempvoice.updated', {}, true);
    }
    const ch = ownedChannel(interaction);
    const user = interaction.options.getUser('user');
    if (sub === 'password') {
      const pw = interaction.options.getString('password');
      tempVoice.setPassword(ch.id, pw ? require('node:crypto').createHash('sha256').update(pw).digest('hex') : null);
      if (pw) await ch.permissionOverwrites.edit(interaction.guild.roles.everyone, { Connect: false });
    }
    if (sub === 'rename') await ch.setName(interaction.options.getString('name'));
    if (sub === 'limit') await ch.setUserLimit(interaction.options.getInteger('limit'));
    if (sub === 'lock') await ch.permissionOverwrites.edit(interaction.guild.roles.everyone, { Connect: false });
    if (sub === 'unlock') await ch.permissionOverwrites.edit(interaction.guild.roles.everyone, { Connect: null });
    if (sub === 'permit') await ch.permissionOverwrites.edit(user.id, { Connect: true, ViewChannel: true });
    if (sub === 'kick') { const m = ch.members.get(user.id); if (m) await m.voice.disconnect().catch(() => {}); await ch.permissionOverwrites.edit(user.id, { Connect: false }); }
    return reply.ok(interaction, 'tempvoice.updated', {}, true);
  },
};

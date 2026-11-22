'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const clanSys = require('../../systems/clans');
const { clans } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

function myClan(interaction, roles = null) {
  const c = clans.memberClan(interaction.guildId, interaction.user.id);
  if (!c) throw new UserError('clans.notInClan');
  if (roles && !roles.includes(c.member_role)) throw new UserError('clans.noClanPermission');
  return c;
}

/** Teams / clans (feature 15). */
module.exports = {
  data: new SlashCommandBuilder().setName('clan').setDescription('نظام الفرق والكلانات')
    .addSubcommand((s) => s.setName('create').setDescription('إنشاء كلان جديد (رتبة + قنوات خاصة)')
      .addStringOption((o) => o.setName('name').setDescription('اسم الكلان').setRequired(true).setMinLength(3).setMaxLength(32))
      .addStringOption((o) => o.setName('tag').setDescription('التاق (2-5 أحرف)').setRequired(true).setMinLength(2).setMaxLength(5))
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addStringOption((o) => o.setName('description').setDescription('وصف').setMaxLength(300)))
    .addSubcommand((s) => s.setName('invite').setDescription('دعوة عضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('kick').setDescription('طرد عضو من الكلان').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('leave').setDescription('مغادرة الكلان'))
    .addSubcommand((s) => s.setName('promote').setDescription('ترقية عضو لنائب (Officer)').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('demote').setDescription('تنزيل نائب لعضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('transfer').setDescription('نقل القيادة').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('edit').setDescription('تعديل الوصف').addStringOption((o) => o.setName('description').setDescription('الوصف').setRequired(true).setMaxLength(300)))
    .addSubcommand((s) => s.setName('info').setDescription('معلومات كلان').addStringOption((o) => o.setName('clan').setDescription('الكلان (فارغ = كلانك)').setAutocomplete(true)))
    .addSubcommand((s) => s.setName('list').setDescription('ترتيب الكلانات'))
    .addSubcommand((s) => s.setName('disband').setDescription('حل الكلان (القائد أو الإدارة)').addStringOption((o) => o.setName('clan').setDescription('للإدارة: اسم الكلان').setAutocomplete(true))),
  cooldown: 5, botPermissions: [],
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const user = interaction.options.getUser('user');
    switch (sub) {
      case 'create': {
        await interaction.deferReply();
        const c = await clanSys.create(interaction, { name: interaction.options.getString('name'), tag: interaction.options.getString('tag').toUpperCase(), game: interaction.options.getString('game'), description: interaction.options.getString('description') });
        return reply.embed(interaction, clanSys.infoEmbed(g, c).setDescription(t(g, 'clans.created', { channel: `<#${c.text_channel_id}>` })));
      }
      case 'invite': {
        const c = myClan(interaction, ['leader', 'officer']);
        if (user.bot) throw new UserError('errors.noBots');
        if (clans.memberClan(g, user.id)) throw new UserError('clans.targetInClan');
        clans.invite(c.id, user.id, interaction.user.id);
        return interaction.reply({ content: `<@${user.id}>`, embeds: [embeds.info(g, t(g, 'clans.invited', { user: `<@${user.id}>`, clan: `[${c.tag}] ${c.name}`, by: `<@${interaction.user.id}>` }))], components: [clanSys.inviteRow(g, c.id)] });
      }
      case 'kick': {
        const c = myClan(interaction, ['leader', 'officer']);
        const target = clans.members(c.id).find((m) => m.user_id === user.id);
        if (!target) throw new UserError('clans.notMember');
        if (target.role === 'leader' || (target.role === 'officer' && c.member_role !== 'leader')) throw new UserError('clans.noClanPermission');
        await clanSys.removeMember(interaction.guild, c, user.id);
        return reply.ok(interaction, 'clans.kicked', { user: `<@${user.id}>` });
      }
      case 'leave': {
        const c = myClan(interaction);
        if (c.member_role === 'leader') throw new UserError('clans.leaderCannotLeave');
        await clanSys.removeMember(interaction.guild, c, interaction.user.id);
        return reply.ok(interaction, 'clans.left', { clan: c.name });
      }
      case 'promote': case 'demote': {
        const c = myClan(interaction, ['leader']);
        if (!clans.members(c.id).some((m) => m.user_id === user.id && m.role !== 'leader')) throw new UserError('clans.notMember');
        clans.setMemberRole(c.id, user.id, sub === 'promote' ? 'officer' : 'member');
        return reply.ok(interaction, sub === 'promote' ? 'clans.promoted' : 'clans.demoted', { user: `<@${user.id}>` });
      }
      case 'transfer': {
        const c = myClan(interaction, ['leader']);
        if (!clans.members(c.id).some((m) => m.user_id === user.id)) throw new UserError('clans.notMember');
        clans.setMemberRole(c.id, interaction.user.id, 'officer'); clans.setMemberRole(c.id, user.id, 'leader'); clans.update(c.id, { leader_id: user.id });
        return reply.ok(interaction, 'clans.transferred', { user: `<@${user.id}>` });
      }
      case 'edit': { const c = myClan(interaction, ['leader', 'officer']); clans.update(c.id, { description: interaction.options.getString('description') }); return reply.ok(interaction, 'clans.edited', {}, true); }
      case 'info': {
        const q = interaction.options.getString('clan');
        const c = q ? (clans.get(Number(q)) || clans.byName(g, q)) : clans.memberClan(g, interaction.user.id);
        if (!c) throw new UserError(q ? 'clans.notFound' : 'clans.notInClan');
        return reply.embed(interaction, clanSys.infoEmbed(g, c));
      }
      case 'list': {
        const list = clans.list(g);
        return reply.embed(interaction, embeds.base(g).setTitle(t(g, 'clans.listTitle')).setDescription(list.slice(0, 20).map((c, i) => `**${i + 1}.** [${c.tag}] ${c.name} ${games.get(c.game)?.emoji || ''} — 🏅 ${c.points} • ${c.wins}W/${c.losses}L • 👥 ${c.members}`).join('\n') || t(g, 'clans.none')));
      }
      case 'disband': {
        const q = interaction.options.getString('clan');
        let c;
        if (q) { reply.requireLevel(interaction, 'mod'); c = clans.get(Number(q)) || clans.byName(g, q); if (!c) throw new UserError('clans.notFound'); }
        else c = myClan(interaction, ['leader']);
        await interaction.deferReply();
        await clanSys.disband(interaction.guild, c);
        return reply.ok(interaction, 'clans.disbanded', { clan: c.name });
      }
    }
  },
  async autocomplete(interaction) {
    const q = interaction.options.getFocused();
    await interaction.respond(clans.search(interaction.guildId, q).map((c) => ({ name: `[${c.tag}] ${c.name}`.slice(0, 100), value: String(c.id) })));
  },
};

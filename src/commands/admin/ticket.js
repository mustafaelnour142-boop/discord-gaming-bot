'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const { tickets } = require('../../db/repositories');
const ticketSys = require('../../systems/tickets');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');

/** Ticket management commands (feature 11). */
module.exports = {
  data: new SlashCommandBuilder().setName('ticket').setDescription('نظام التذاكر')
    .addSubcommand((s) => s.setName('panel').setDescription('إرسال لوحة فتح التذاكر').addChannelOption((o) => o.setName('channel').setDescription('القناة').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('add').setDescription('إضافة عضو للتذكرة الحالية').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('remove').setDescription('إزالة عضو من التذكرة الحالية').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('rename').setDescription('إعادة تسمية التذكرة').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(90)))
    .addSubcommand((s) => s.setName('categories').setDescription('تحديد أقسام التذاكر (افصل بفاصلة)').addStringOption((o) => o.setName('list').setDescription('support,report,tournament,partnership,vip,other').setRequired(true)))
    .addSubcommand((s) => s.setName('stats').setDescription('إحصائيات التذاكر')),
  permission: 'mod', subPermissions: { panel: 'admin', categories: 'admin' },
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'panel') { const ch = interaction.options.getChannel('channel') || interaction.channel; await ch.send(ticketSys.panel(g)); return reply.ok(interaction, 'setup.panelSent', { channel: `<#${ch.id}>` }, true); }
    if (sub === 'categories') {
      const allowed = ['support', 'report', 'tournament', 'partnership', 'vip', 'other'];
      const list = interaction.options.getString('list').split(',').map((x) => x.trim()).filter((x) => allowed.includes(x));
      if (!list.length) throw new UserError('tickets.invalidCategories');
      settings.set(g, 'tickets.categories', list); return reply.ok(interaction, 'config.saved', { key: 'tickets.categories', value: list.join(', ') }, true);
    }
    if (sub === 'stats') { const s = tickets.stats(g); return reply.info(interaction, 'tickets.stats', { total: s.total || 0, open: s.open || 0 }, true); }
    const ticket = tickets.byChannel(interaction.channelId);
    if (!ticket) throw new UserError('tickets.notTicketChannel');
    if (sub === 'rename') { await interaction.channel.setName(interaction.options.getString('name')); return reply.ok(interaction, 'tickets.renamed'); }
    const user = interaction.options.getUser('user');
    if (sub === 'add') { await interaction.channel.permissionOverwrites.edit(user.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }); return reply.ok(interaction, 'tickets.userAdded', { user: `<@${user.id}>` }); }
    if (sub === 'remove') { await interaction.channel.permissionOverwrites.delete(user.id); return reply.ok(interaction, 'tickets.userRemoved', { user: `<@${user.id}>` }); }
  },
};

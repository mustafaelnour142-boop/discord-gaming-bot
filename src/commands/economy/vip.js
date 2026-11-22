'use strict';
const { SlashCommandBuilder } = require('discord.js');
const config = require('../../config');
const economySys = require('../../systems/economy');
const { members } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { ts } = require('../../utils/time');
const { num } = require('../../utils/helpers');
const { UserError } = require('../../utils/errors');
const settings = require('../../db/repositories/settings');

const tierChoices = Object.entries(config.vipTiers).map(([k, v]) => ({ name: `${v.emoji} ${k}`, value: k }));

/** VIP ranks — purchased, earned by level, or granted by staff (feature 37). */
module.exports = {
  data: new SlashCommandBuilder().setName('vip').setDescription('نظام VIP والرتب المميزة')
    .addSubcommand((s) => s.setName('status').setDescription('حالة VIP').addUserOption((o) => o.setName('user').setDescription('العضو')))
    .addSubcommand((s) => s.setName('tiers').setDescription('مستويات VIP ومميزاتها'))
    .addSubcommand((s) => s.setName('buy').setDescription('شراء VIP بالعملات').addStringOption((o) => o.setName('tier').setDescription('المستوى').setRequired(true).addChoices(...tierChoices)))
    .addSubcommand((s) => s.setName('grant').setDescription('منح VIP (للإدارة)').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addStringOption((o) => o.setName('tier').setDescription('المستوى').setRequired(true).addChoices(...tierChoices)).addIntegerOption((o) => o.setName('days').setDescription('الأيام (0 = دائم)').setMinValue(0).setMaxValue(3650)))
    .addSubcommand((s) => s.setName('revoke').setDescription('سحب VIP (للإدارة)').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))),
  cooldown: 5, subPermissions: { grant: 'admin', revoke: 'admin' },
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'tiers') {
      return reply.embed(interaction, embeds.base(g).setTitle('💎 VIP').setDescription(Object.entries(require('../../systems/rates').vipTiers(g)).map(([k, v]) => `${v.emoji} **${k}**\n> 🪙 ${num(v.price)} / ${v.days}d • ⚡ XP x${v.xpMultiplier} • 🎁 +${v.dailyBonus} ${t(g, 'vip.daily')} • 🆙 ${t(g, 'vip.earnAt', { level: v.earnLevel })}`).join('\n\n')));
    }
    if (sub === 'buy') {
      const def = await economySys.buyVip(interaction.member, interaction.options.getString('tier'));
      return reply.ok(interaction, 'vip.bought', { tier: `${def.emoji} ${interaction.options.getString('tier')}`, days: def.days });
    }
    const user = interaction.options.getUser('user') || interaction.user;
    if (sub === 'grant') {
      const member = await interaction.guild.members.fetch(user.id).catch(() => null);
      if (!member) throw new UserError('errors.memberNotFound');
      await economySys.grantVip(member, interaction.options.getString('tier'), interaction.options.getInteger('days') ?? 30, 'granted');
      return reply.ok(interaction, 'vip.granted', { user: `<@${user.id}>`, tier: interaction.options.getString('tier') });
    }
    if (sub === 'revoke') {
      members.update(g, user.id, { vip_tier: null, vip_expires: null, vip_source: null });
      const roleId = settings.get(g).roles.vip;
      if (roleId) { const m = await interaction.guild.members.fetch(user.id).catch(() => null); await m?.roles.remove(roleId).catch(() => {}); }
      return reply.ok(interaction, 'vip.revoked', { user: `<@${user.id}>` });
    }
    const row = members.get(g, user.id);
    const def = row.vip_tier && require('../../systems/rates').vipTiers(g)[row.vip_tier];
    if (!def) return reply.info(interaction, 'vip.none', { user: `<@${user.id}>` });
    return reply.info(interaction, 'vip.status', { user: `<@${user.id}>`, tier: `${def.emoji} ${row.vip_tier}`, source: t(g, `vip.sources.${row.vip_source || 'granted'}`), expires: row.vip_expires ? ts(row.vip_expires, 'R') : '∞' });
  },
};

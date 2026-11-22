'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const { giveaways } = require('../../db/repositories');
const gwSys = require('../../systems/giveaways');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { parseDuration, ts } = require('../../utils/time');
const { UserError } = require('../../utils/errors');
const settings = require('../../db/repositories/settings');

/** Giveaways (feature 31). */
module.exports = {
  data: new SlashCommandBuilder().setName('giveaway').setDescription('سحب الجوائز')
    .addSubcommand((s) => s.setName('start').setDescription('بدء سحب')
      .addStringOption((o) => o.setName('prize').setDescription('الجائزة').setRequired(true).setMaxLength(200))
      .addStringOption((o) => o.setName('duration').setDescription('المدة مثل 1h أو 2d').setRequired(true))
      .addIntegerOption((o) => o.setName('winners').setDescription('عدد الفائزين').setMinValue(1).setMaxValue(20))
      .addChannelOption((o) => o.setName('channel').setDescription('القناة').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addRoleOption((o) => o.setName('required_role').setDescription('رتبة مطلوبة للمشاركة'))
      .addIntegerOption((o) => o.setName('min_level').setDescription('أقل مستوى للمشاركة').setMinValue(1).setMaxValue(500)))
    .addSubcommand((s) => s.setName('end').setDescription('إنهاء سحب الآن').addIntegerOption((o) => o.setName('id').setDescription('رقم السحب').setRequired(true)))
    .addSubcommand((s) => s.setName('reroll').setDescription('إعادة السحب').addIntegerOption((o) => o.setName('id').setDescription('رقم السحب').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('السحوبات النشطة')),
  permission: 'mod', cooldown: 5,
  async execute(interaction, client) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') return reply.embed(interaction, embeds.info(g, giveaways.active(g).map((x) => `\`#${x.id}\` **${x.prize}** — ${ts(x.ends_at, 'R')} • <#${x.channel_id}>`).join('\n') || t(g, 'giveaways.none')).setTitle(t(g, 'giveaways.listTitle')), true);
    if (sub === 'end' || sub === 'reroll') {
      const gw = giveaways.get(interaction.options.getInteger('id'));
      if (!gw || gw.guild_id !== g) throw new UserError('giveaways.notFound');
      if (sub === 'reroll' && !gw.ended) throw new UserError('giveaways.notEnded');
      await gwSys.end(client, gw.id, sub === 'reroll');
      return reply.ok(interaction, 'giveaways.endedOk', {}, true);
    }
    const dur = parseDuration(interaction.options.getString('duration'));
    if (!dur || dur < 30_000 || dur > 60 * 864e5) throw new UserError('errors.invalidDuration');
    const s = settings.get(g);
    const channel = interaction.options.getChannel('channel') || interaction.guild.channels.cache.get(s.channels.giveaways) || interaction.channel;
    const id = giveaways.create({ guildId: g, channelId: channel.id, prize: interaction.options.getString('prize'), winners: interaction.options.getInteger('winners') || 1, endsAt: Date.now() + dur,
      hostId: interaction.user.id, requiredRole: interaction.options.getRole('required_role')?.id, minLevel: interaction.options.getInteger('min_level') });
    const msg = await channel.send(gwSys.render(g, giveaways.get(id)));
    giveaways.setMessage(id, msg.id);
    return reply.ok(interaction, 'giveaways.started', { id, channel: `<#${channel.id}>` }, true);
  },
};

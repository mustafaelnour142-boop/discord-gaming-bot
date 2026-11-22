'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const games = require('../../config/games');
const { events } = require('../../db/repositories');
const evSys = require('../../systems/events');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { parseDateTime, ts } = require('../../utils/time');
const { UserError } = require('../../utils/errors');

const evOpt = (o) => o.setName('event').setDescription('الفعالية').setRequired(true).setAutocomplete(true);

/** Events with automatic open/close notifications (feature 39). */
module.exports = {
  data: new SlashCommandBuilder().setName('event').setDescription('الفعاليات وإشعارات الفتح والإغلاق')
    .addSubcommand((s) => s.setName('create').setDescription('إنشاء فعالية (للإدارة)')
      .addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(100))
      .addStringOption((o) => o.setName('start').setDescription('البدء: 2026-12-01 20:00 أو 21:00 أو 2h').setRequired(true))
      .addStringOption((o) => o.setName('end').setDescription('الانتهاء (اختياري)'))
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices()))
      .addStringOption((o) => o.setName('description').setDescription('الوصف').setMaxLength(1000))
      .addChannelOption((o) => o.setName('channel').setDescription('القناة').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((s) => s.setName('open').setDescription('فتح الفعالية الآن (للإدارة)').addStringOption(evOpt))
    .addSubcommand((s) => s.setName('close').setDescription('إغلاق الفعالية الآن (للإدارة)').addStringOption(evOpt))
    .addSubcommand((s) => s.setName('list').setDescription('الفعاليات القادمة والمفتوحة')),
  cooldown: 5, subPermissions: { create: 'mod', open: 'mod', close: 'mod' },
  async execute(interaction, client) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') return reply.embed(interaction, embeds.info(g, events.list(g).map((e) => `\`#${e.id}\` **${e.name}** — ${t(g, `events.statuses.${e.status}`)} • ${ts(e.starts_at, 'R')}`).join('\n') || t(g, 'events.none')).setTitle(t(g, 'events.listTitle')));
    if (sub === 'create') {
      const startsAt = parseDateTime(interaction.options.getString('start'));
      if (!startsAt) throw new UserError('errors.invalidTime');
      const endStr = interaction.options.getString('end');
      const endsAt = endStr ? parseDateTime(endStr, startsAt) : null;
      if (endStr && (!endsAt || endsAt <= startsAt)) throw new UserError('errors.invalidTime');
      const channel = interaction.options.getChannel('channel') || interaction.guild.channels.cache.get(settings.get(g).channels.events) || interaction.channel;
      const id = events.create({ guildId: g, name: interaction.options.getString('name'), game: interaction.options.getString('game'), description: interaction.options.getString('description'), channelId: channel.id, startsAt, endsAt, createdBy: interaction.user.id });
      const msg = await channel.send(evSys.render(g, events.get(id)));
      events.setMessage(id, msg.id);
      return reply.ok(interaction, 'events.created', { id, channel: `<#${channel.id}>` }, true);
    }
    const ev = events.get(Number(interaction.options.getString('event')));
    if (!ev || ev.guild_id !== g) throw new UserError('events.notFound');
    await interaction.deferReply({ flags: reply.Ephemeral });
    await evSys.setStatus(client, ev, sub === 'open' ? 'open' : 'closed');
    return reply.ok(interaction, sub === 'open' ? 'events.openedOk' : 'events.closedOk', { name: ev.name });
  },
  async autocomplete(interaction) {
    await interaction.respond(events.search(interaction.guildId, interaction.options.getFocused()).map((e) => ({ name: `#${e.id} ${e.name} (${e.status})`.slice(0, 100), value: String(e.id) })));
  },
};

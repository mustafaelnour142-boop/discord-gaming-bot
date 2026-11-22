'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const lfgSys = require('../../systems/lfg');
const { lfg } = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { parseDateTime, parseDuration, ts } = require('../../utils/time');
const { UserError } = require('../../utils/errors');

/** Advanced LFG (feature 4). */
module.exports = {
  data: new SlashCommandBuilder().setName('lfg').setDescription('البحث عن لاعبين (Looking For Group)')
    .addSubcommand((s) => s.setName('create').setDescription('إنشاء طلب بحث عن فريق')
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addStringOption((o) => o.setName('mode').setDescription('الطور').setRequired(true).setAutocomplete(true))
      .addIntegerOption((o) => o.setName('players').setDescription('عدد اللاعبين الكلي (معك)').setMinValue(2).setMaxValue(16))
      .addStringOption((o) => o.setName('rank').setDescription('الرانك المطلوب').setAutocomplete(true))
      .addStringOption((o) => o.setName('time').setDescription('وقت اللعب: 21:30 أو 2026-12-01 20:00 أو 30m (فارغ = الآن)'))
      .addBooleanOption((o) => o.setName('mic').setDescription('مايك مطلوب؟'))
      .addStringOption((o) => o.setName('note').setDescription('ملاحظة').setMaxLength(300))
      .addStringOption((o) => o.setName('duration').setDescription('مدة صلاحية الطلب (افتراضي 3h)'))
      .addBooleanOption((o) => o.setName('ping').setDescription('منشن رتبة اللعبة؟')))
    .addSubcommand((s) => s.setName('list').setDescription('الطلبات المفتوحة').addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('close').setDescription('إغلاق طلباتك المفتوحة')),
  cooldown: 30,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const posts = lfg.open(g, interaction.options.getString('game'));
      const lines = posts.map((p) => `${games.get(p.game)?.emoji || '🎮'} **#${p.id}** ${p.mode} • ${p.rank || '—'} • ${p.members.length}/${p.slots} • <@${p.author_id}>${p.start_at ? ` • ${ts(p.start_at, 'R')}` : ''}${p.message_id ? ` • [↗](https://discord.com/channels/${g}/${p.channel_id}/${p.message_id})` : ''}`);
      return reply.embed(interaction, embeds.info(g, lines.join('\n') || t(g, 'lfg.none')).setTitle(t(g, 'lfg.listTitle')), true);
    }
    if (sub === 'close') {
      const mine = lfg.byAuthorOpen(g, interaction.user.id);
      for (const p of mine) await lfgSys.close(interaction.guild, lfg.get(p.id));
      return reply.ok(interaction, 'lfg.closedMine', { n: mine.length }, true);
    }
    const gameId = interaction.options.getString('game');
    const game = games.get(gameId);
    if (lfg.byAuthorOpen(g, interaction.user.id).length >= 2) throw new UserError('lfg.tooMany');
    const timeStr = interaction.options.getString('time');
    const startAt = timeStr ? parseDateTime(timeStr) : null;
    if (timeStr && !startAt) throw new UserError('errors.invalidTime');
    const durStr = interaction.options.getString('duration');
    const durationMs = durStr ? parseDuration(durStr) : null;
    if (durStr && (!durationMs || durationMs > 48 * 3600_000)) throw new UserError('errors.invalidDuration');
    const { channel } = await lfgSys.create(interaction, {
      game: gameId, mode: interaction.options.getString('mode'), rank: interaction.options.getString('rank'),
      slots: interaction.options.getInteger('players') || game.maxSquad, startAt, mic: interaction.options.getBoolean('mic') ?? false,
      note: interaction.options.getString('note'), durationMs, ping: interaction.options.getBoolean('ping') ?? false,
    });
    return reply.ok(interaction, 'lfg.created', { channel: `<#${channel.id}>` }, true);
  },
  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    const game = games.get(interaction.options.getString('game')) || games.list()[0];
    const list = focused.name === 'mode' ? game.modes : game.ranks;
    await interaction.respond(list.filter((x) => x.toLowerCase().includes(focused.value.toLowerCase())).slice(0, 25).map((x) => ({ name: x, value: x })));
  },
};

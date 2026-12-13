'use strict';
const { SlashCommandBuilder, ChannelType } = require('discord.js');
const fg = require('../../systems/freegames');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

const STAFF_SUBS = new Set(['setup', 'sources', 'stores', 'check', 'status']);
const SOURCES = [{ name: 'Epic Games Store (API رسمي)', value: 'epic' }, { name: 'GamerPower (Steam / GOG / Ubisoft ...)', value: 'gamerpower' }];

/** ألعاب مجانية: automatic alerts for free games (Epic Games Store + GamerPower: Steam, GOG, Ubisoft, consoles ...). */
module.exports = {
  data: new SlashCommandBuilder().setName('freegames').setDescription('الألعاب المجانية 🎮: تنبيهات تلقائية لألعاب Epic و Steam وغيرها')
    .addSubcommand((s) => s.setName('now').setDescription('اعرض الألعاب المجانية المتاحة الحين'))
    .addSubcommand((s) => s.setName('setup').setDescription('إعداد قناة التنبيهات ورتبة المنشن (للإدارة)')
      .addChannelOption((o) => o.setName('channel').setDescription('قناة الألعاب المجانية').setRequired(true).addChannelTypes(ChannelType.GuildText))
      .addRoleOption((o) => o.setName('ping_role').setDescription('رتبة تنعمل لها منشن مع كل لعبة'))
      .addBooleanOption((o) => o.setName('create_role').setDescription('أنشئ رتبة 🎮│ألعاب مجانية للمنشن'))
      .addBooleanOption((o) => o.setName('clear_ping').setDescription('أوقف المنشن'))
      .addBooleanOption((o) => o.setName('enabled').setDescription('تشغيل أو إيقاف التنبيهات')))
    .addSubcommand((s) => s.setName('sources').setDescription('شغّل أو أوقف مصدر (للإدارة)')
      .addStringOption((o) => o.setName('source').setDescription('المصدر').setRequired(true).addChoices(...SOURCES))
      .addBooleanOption((o) => o.setName('enabled').setDescription('تشغيل؟').setRequired(true)))
    .addSubcommand((s) => s.setName('stores').setDescription('فلتر المتاجر لـ GamerPower، مثال: steam, epic, gog (فارغ = الافتراضي) (للإدارة)')
      .addStringOption((o) => o.setName('list').setDescription('أسماء المتاجر مفصولة بفاصلة (فارغ = الافتراضي)')))
    .addSubcommand((s) => s.setName('check').setDescription('افحص المصادر الحين وانشر الألعاب الجديدة (للإدارة)'))
    .addSubcommand((s) => s.setName('status').setDescription('الإعدادات الحالية وآخر الألعاب المنشورة (للإدارة)')),
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    if (STAFF_SUBS.has(sub) && !fg.isStaff(interaction.member)) throw new UserError('freegames.staffOnly');
    const cfg = () => settings.get(g).freegames;

    if (sub === 'now') {
      await interaction.deferReply();
      const s = cfg();
      const { games, errors } = await fg.collect({ epic: s.epic, gamerpower: s.gamerpower });
      const shown = games.filter((x) => fg.matchesStores(x, s.stores));
      const seen = new Set(); const unique = shown.filter((x) => (seen.has(x.titleKey) ? false : seen.add(x.titleKey)));
      return interaction.editReply({ embeds: [fg.nowEmbed(g, unique, errors)] });
    }
    if (sub === 'setup') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const channel = interaction.options.getChannel('channel');
      const res = await fg.setup(interaction.guild, channel, {
        pingRole: interaction.options.getRole('ping_role'), createRole: interaction.options.getBoolean('create_role') === true,
        clearPing: interaction.options.getBoolean('clear_ping') === true, enabled: interaction.options.getBoolean('enabled'),
      });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, res.role || res.settings.pingRoleId ? 'freegames.setupDonePing' : 'freegames.setupDone', { channel: `<#${channel.id}>`, role: `<@&${res.role?.id || res.settings.pingRoleId}>` }))] });
    }
    if (sub === 'sources') {
      const source = interaction.options.getString('source'); const on = interaction.options.getBoolean('enabled');
      if (!['epic', 'gamerpower'].includes(source)) throw new UserError('freegames.badSource');
      settings.set(g, `freegames.${source}`, on);
      return reply.ok(interaction, on ? 'freegames.sourceOn' : 'freegames.sourceOff', { source: source === 'epic' ? 'Epic Games' : 'GamerPower' }, true);
    }
    if (sub === 'stores') {
      const list = fg.parseStores(interaction.options.getString('list'));
      settings.set(g, 'freegames.stores', list);
      return reply.ok(interaction, list.length ? 'freegames.storesSet' : 'freegames.storesReset', { stores: list.join(', '), defaults: fg.DEFAULT_STORES.join(', ') }, true);
    }
    if (sub === 'check') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      if (!cfg().channelId) throw new UserError('freegames.notConfigured');
      const r = await fg.poll({ guilds: { cache: new Map([[g, interaction.guild]]) } });
      return interaction.editReply({ embeds: [embeds.success(g, t(g, r.errors.length ? 'freegames.checkDoneErrors' : 'freegames.checkDone', { n: r.posted, sources: r.errors.map((x) => x.source).join(', ') }))] });
    }
    // status
    const s = cfg();
    const latest = require('../../db/repositories').freegames.latest(g, 5);
    const e = embeds.base(g).setTitle(t(g, 'freegames.statusTitle')).addFields(
      { name: t(g, 'freegames.statusChannel'), value: s.channelId ? `<#${s.channelId}>` : '—', inline: true },
      { name: t(g, 'freegames.statusPing'), value: s.pingRoleId ? `<@&${s.pingRoleId}>` : '—', inline: true },
      { name: t(g, 'freegames.statusEnabled'), value: s.enabled ? '✅' : '⛔', inline: true },
      { name: t(g, 'freegames.statusSources'), value: `Epic: ${s.epic ? '✅' : '⛔'} • GamerPower: ${s.gamerpower ? '✅' : '⛔'}`, inline: false },
      { name: t(g, 'freegames.statusStores'), value: (s.stores?.length ? s.stores : fg.DEFAULT_STORES).join(', ').slice(0, 1000), inline: false },
      { name: t(g, 'freegames.statusLatest'), value: latest.length ? latest.map((r) => `🎮 ${r.title} — <t:${Math.floor(r.posted_at / 1000)}:R>`).join('\n') : t(g, 'freegames.statusNone'), inline: false },
    );
    return reply.embed(interaction, e, true);
  },
};

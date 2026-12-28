'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const settings = require('../../db/repositories/settings');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const reply = require('../../utils/reply');
const games = require('../../config/games');
const gameRoles = require('../../systems/gameRoles');
const tickets = require('../../systems/tickets');
const mod = require('../../systems/moderation');
const perms = require('../../utils/permissions');
const { cid } = require('../../utils/helpers');
const templates = require('../../systems/templates');
const onboardingPrompts = require('../../systems/onboardingPrompts');

const MODULES = ['welcome.enabled', 'leave.enabled', 'automod.enabled', 'logging.enabled', 'leveling.enabled', 'economy.enabled', 'news.enabled'];
const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);

/** Admin control panel (feature 41). */
function panel(guildId) {
  const s = settings.get(guildId);
  const ch = (id) => (id ? `<#${id}>` : '`—`');
  const e = embeds.base(guildId).setTitle(t(guildId, 'setup.panelTitle'))
    .addFields(
      { name: t(guildId, 'setup.modules'), value: MODULES.map((m) => `${get(s, m) ? '🟢' : '🔴'} ${t(guildId, `setup.moduleNames.${m.split('.')[0]}`)}`).join('\n'), inline: true },
      { name: t(guildId, 'setup.channels'), value: Object.entries(s.channels).map(([k, v]) => `${t(guildId, `config.channelTypes.${k}`)}: ${ch(v)}`).join('\n').slice(0, 1024), inline: true },
      { name: t(guildId, 'setup.general'), value: [
        `🌐 ${t(guildId, 'setup.language')}: \`${s.language}\``, `🎨 ${t(guildId, 'setup.theme')}: \`${s.theme}\``,
        `🛡️ Mod: ${s.roles.mod.map((r) => `<@&${r}>`).join(' ') || '—'}`, `👑 Admin: ${s.roles.admin.map((r) => `<@&${r}>`).join(' ') || '—'}`,
        `🎮 ${games.list().map((g) => `${g.emoji} ${s.gameRoles?.[g.id] ? `<@&${s.gameRoles[g.id]}>` : '—'}`).join(' ')}`,
      ].join('\n') },
    ).setFooter({ text: t(guildId, 'setup.panelFooter') });
  const rows = [new ActionRowBuilder(), new ActionRowBuilder()];
  MODULES.forEach((m, i) => rows[i < 4 ? 0 : 1].addComponents(new ButtonBuilder().setCustomId(cid('setup', 'toggle', m)).setLabel(t(guildId, `setup.moduleNames.${m.split('.')[0]}`))
    .setStyle(get(s, m) ? ButtonStyle.Success : ButtonStyle.Secondary)));
  rows[1].addComponents(new ButtonBuilder().setCustomId(cid('setup', 'theme')).setLabel(s.theme === 'dark' ? '🌙 → ☀️' : '☀️ → 🌙').setStyle(ButtonStyle.Primary));
  return { embeds: [e], components: rows };
}

async function quick(interaction) {
  const guild = interaction.guild;
  const g = guild.id;
  const created = [];
  const everyone = guild.roles.everyone.id;
  const mkCat = async (name) => guild.channels.create({ name, type: ChannelType.GuildCategory });
  const mkText = async (name, parent, opts = {}) => { const c = await guild.channels.create({ name, type: ChannelType.GuildText, parent, ...opts }); created.push(`<#${c.id}>`); return c; };
  const staffOnly = [{ id: everyone, deny: [PermissionFlagsBits.ViewChannel] }, { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }];
  const readOnly = [{ id: everyone, deny: [PermissionFlagsBits.SendMessages] }, { id: interaction.client.user.id, allow: [PermissionFlagsBits.SendMessages] }];
  const s = settings.get(g);

  const info = await mkCat('📢 معلومات');
  const gaming = await mkCat('🎮 الألعاب');
  const staff = await mkCat('🛡️ الإدارة');
  const ticketsCat = await mkCat('🎫 التذاكر');
  const clansCat = await mkCat('⚔️ الكلانات');
  const voiceCat = await mkCat('🔊 رومات اللعب');

  const set = (k, v) => settings.set(g, k, v);
  if (!s.channels.welcome) set('channels.welcome', (await mkText('👋・الترحيب', info.id, { permissionOverwrites: readOnly })).id);
  if (!s.channels.leave) set('channels.leave', s.channels.welcome || settings.get(g).channels.welcome);
  if (!s.channels.news) set('channels.news', (await mkText('📰・أخبار-الألعاب', info.id, { permissionOverwrites: readOnly })).id);
  if (!s.channels.updates) set('channels.updates', (await mkText('🆕・التحديثات', info.id, { permissionOverwrites: readOnly })).id);
  if (!s.channels.events) set('channels.events', (await mkText('📅・الفعاليات', info.id, { permissionOverwrites: readOnly })).id);
  if (!s.channels.lfg) set('channels.lfg', (await mkText('🔎・ابحث-عن-فريق', gaming.id)).id);
  if (!s.channels.tournaments) set('channels.tournaments', (await mkText('🏆・البطولات', gaming.id, { permissionOverwrites: readOnly })).id);
  const rolesCh = await mkText('🎮・اختر-لعبتك', gaming.id, { permissionOverwrites: readOnly });
  const ticketCh = await mkText('🎫・افتح-تذكرة', ticketsCat.id, { permissionOverwrites: readOnly });
  if (!s.channels.logs) set('channels.logs', (await mkText('📜・السجلات', staff.id, { permissionOverwrites: staffOnly })).id);
  if (!s.channels.modLogs) set('channels.modLogs', (await mkText('🛡️・سجل-العقوبات', staff.id, { permissionOverwrites: staffOnly })).id);
  if (!s.channels.reports) set('channels.reports', (await mkText('🚨・البلاغات', staff.id, { permissionOverwrites: staffOnly })).id);
  if (!s.channels.transcripts) set('channels.transcripts', (await mkText('📄・نصوص-التذاكر', staff.id, { permissionOverwrites: staffOnly })).id);
  if (!s.channels.challengesReview) set('channels.challengesReview', (await mkText('✅・مراجعة-التحديات', staff.id, { permissionOverwrites: staffOnly })).id);
  set('categories.tickets', ticketsCat.id);
  set('categories.clans', clansCat.id);
  set('categories.tempVoice', voiceCat.id);
  const hub = await guild.channels.create({ name: '➕ أنشئ رومك', type: ChannelType.GuildVoice, parent: voiceCat.id });
  set('tempVoice.hubChannel', hub.id);
  created.push(`<#${hub.id}>`);

  for (const game of games.list()) await gameRoles.ensureGameRole(guild, game.id);
  await mod.ensureMutedRole(guild);
  const aiAdminCh = await require('../../systems/aiadmin').ensureChannel(guild, interaction.client.user.id).catch(() => null);
  if (aiAdminCh?.created) created.push(`<#${aiAdminCh.channel.id}>`);
  await rolesCh.send(gameRoles.panel(g));
  await ticketCh.send(tickets.panel(g));
  return created;
}

module.exports = {
  data: new SlashCommandBuilder().setName('setup').setDescription('تجهيز البوت ولوحة التحكم')
    .addSubcommand((s) => s.setName('quick').setDescription('إنشاء كل القنوات والرتب تلقائياً (تجهيز سريع)'))
    .addSubcommand((s) => s.setName('template').setDescription('قالب سيرفر جاهز حسب نوع سيرفرك (يضيف فقط، لا يحذف شيئاً)')
      .addStringOption((o) => o.setName('type').setDescription('نوع السيرفر').setRequired(true)
        .addChoices(...templates.list().map((tpl) => ({ name: `${tpl.emoji} ${tpl.name}`, value: tpl.id })))))
    .addSubcommand((s) => s.setName('anpassen').setDescription('تحديث أسئلة Anpassen: البلد والجنس والعمر واللغة'))
    .addSubcommand((s) => s.setName('panel').setDescription('لوحة التحكم: حالة الأنظمة وتشغيل/إيقاف'))
    .addSubcommand((s) => s.setName('gameroles').setDescription('إرسال لوحة اختيار الألعاب والرتب').addChannelOption((o) => o.setName('channel').setDescription('القناة').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('tickets').setDescription('إرسال لوحة التذاكر').addChannelOption((o) => o.setName('channel').setDescription('القناة').addChannelTypes(ChannelType.GuildText)))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  permission: 'admin', cooldown: 10, customIdPrefix: 'setup',
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const g = interaction.guildId;
    if (sub === 'quick') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const created = await quick(interaction);
      await interaction.editReply({ embeds: [embeds.success(g, t(g, 'setup.quickDone', { list: created.join(' ').slice(0, 3500) }))] });
      return interaction.followUp({ ...panel(g), flags: MessageFlags.Ephemeral });
    }
    if (sub === 'template') {
      const type = interaction.options.getString('type');
      const plan = templates.plan(interaction.guild, type);
      const e = embeds.base(g).setTitle(t(g, 'setup.templateTitle', { name: `${plan.tpl.emoji} ${plan.tpl.name}` }))
        .setDescription(`${plan.tpl.desc}\n\n${t(g, 'setup.templateConfirm', { create: plan.create.length, skip: plan.skip.length })}`)
        .addFields({ name: t(g, 'setup.templateWillCreate'), value: (plan.create.join('\n') || '—').slice(0, 1024) });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(cid('setup', 'tpl', type)).setLabel(t(g, 'setup.templateApply')).setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(cid('setup', 'tplcancel')).setLabel(t(g, 'common.cancel')).setStyle(ButtonStyle.Secondary),
      );
      return interaction.reply({ embeds: [e], components: [row], flags: MessageFlags.Ephemeral });
    }
    if (sub === 'anpassen') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const r = await onboardingPrompts.sync(interaction.guild, { force: true });
        const text = r.ok
          ? `🎨 تم تحديث أسئلة Anpassen: ${r.questions} أسئلة (البلد بكل الدول العربية والقارات، الجنس، العمر، أشهر 20 لغة)${r.deletedOld ? ` — اتحذف ${r.deletedOld} سؤال قديم` : ''}${r.createdRoles ? ` — أُنشئت ${r.createdRoles} رتبة جديدة` : ''}${r.skipped === 'alreadySynced' ? ' — كانت محدثة أصلًا' : ''}.`
          : `⚠️ ما قدرت أحدّث Anpassen (${r.skipped || r.error || 'خطأ'}). تأكد إن البوت عنده صلاحية إدارة السيرفر.`;
        return interaction.editReply({ embeds: [r.ok ? embeds.success(g, text) : embeds.error(g, text)] });
      } catch (e) {
        return interaction.editReply({ embeds: [embeds.error(g, `⚠️ فشل تحديث Anpassen: ${e.message}`)] });
      }
    }
    if (sub === 'panel') return interaction.reply({ ...panel(g), flags: MessageFlags.Ephemeral });
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    await channel.send(sub === 'gameroles' ? gameRoles.panel(g) : tickets.panel(g));
    return reply.ok(interaction, 'setup.panelSent', { channel: `<#${channel.id}>` }, true);
  },
  async handleComponent(interaction, { action, args }) {
    const g = interaction.guildId;
    if (!perms.hasLevel(interaction.member, 'admin')) return interaction.reply({ embeds: [embeds.error(g, t(g, 'errors.noPermission', { level: t(g, 'permissions.levels.admin') }))], flags: MessageFlags.Ephemeral });
    if (action === 'tplcancel') return interaction.update({ embeds: [embeds.info(g, t(g, 'setup.templateCancelled'))], components: [] });
    if (action === 'tpl') {
      await interaction.deferUpdate();
      const { created, reused } = await templates.apply(interaction.guild, args[0], interaction.client.user.id);
      return interaction.editReply({ embeds: [embeds.success(g, t(g, 'setup.templateDone', { created: created.length, reused: reused.length, list: created.join(' ').slice(0, 3000) }))], components: [] });
    }
    if (action === 'toggle' && MODULES.includes(args[0])) settings.set(g, args[0], !get(settings.get(g), args[0]));
    if (action === 'theme') settings.set(g, 'theme', settings.get(g).theme === 'dark' ? 'light' : 'dark');
    return interaction.update(panel(g));
  },
  panel,
  quick,
};

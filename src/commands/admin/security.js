'use strict';
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const security = require('../../systems/security');
const settings = require('../../db/repositories/settings');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');

const onOff = (v) => (v ? '✅ مفعّلة' : '⛔ معطّلة');
const PUNISHMENT = { timeout: 'تايم آوت', stripRoles: 'سحب الرولات الخطيرة', ban: 'حظر' };
const JOIN_ACTION = { quarantine: 'حجر (رول)', kick: 'طرد', alert: 'تنبيه فقط' };

module.exports = {
  data: new SlashCommandBuilder().setName('security').setDescription('الحماية: Anti-Nuke + Join Guard + قائمة المراقبة')
    .addSubcommand((s) => s.setName('status').setDescription('عرض إعدادات الحماية الحالية'))
    .addSubcommandGroup((g) => g.setName('watchlist').setDescription('قائمة مراقبة الأعضاء')
      .addSubcommand((s) => s.setName('add').setDescription('إضافة عضو لقائمة المراقبة')
        .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('سبب المراقبة').setMaxLength(200)))
      .addSubcommand((s) => s.setName('remove').setDescription('إزالة عضو من قائمة المراقبة')
        .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
      .addSubcommand((s) => s.setName('list').setDescription('عرض قائمة المراقبة')))
    .addSubcommand((s) => s.setName('quarantine').setDescription('عرض/تعيين رول الحجر الخاص بـ Join Guard')
      .addRoleOption((o) => o.setName('role').setDescription('رول الحجر (اتركه فارغًا لعرض الحالي)')))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  permission: 'admin', cooldown: 5,

  async execute(interaction) {
    const g = interaction.guildId;
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();

    if (group === 'watchlist') {
      if (sub === 'add') {
        const user = interaction.options.getUser('user', true);
        const reason = interaction.options.getString('reason');
        security.addWatch(g, user.id, interaction.user.id, reason);
        return reply.embed(interaction, embeds.success(g,
          `👁️ <@${user.id}> صار تحت المراقبة${reason ? ` — السبب: ${reason}` : ''}. أي نشاط مُبلَّغ عنه هيوصلك تنبيه في قناة اللوجز.`), true);
      }
      if (sub === 'remove') {
        const user = interaction.options.getUser('user', true);
        const removed = security.removeWatch(g, user.id);
        return reply.embed(interaction, removed
          ? embeds.success(g, `<@${user.id}> اتشال من قائمة المراقبة.`)
          : embeds.warning(g, `<@${user.id}> مش موجود أصلًا في قائمة المراقبة.`), true);
      }
      const rows = security.listWatch(g);
      const desc = rows.length
        ? rows.slice(0, 25).map((r, i) => `${i + 1}. <@${r.user_id}>${r.reason ? ` — ${r.reason}` : ''}${r.added_by ? ` (أضافه <@${r.added_by}>)` : ''}`).join('\n')
          + (rows.length > 25 ? `\n…و ${rows.length - 25} آخرين` : '')
        : 'قائمة المراقبة فاضية.';
      return reply.embed(interaction, embeds.info(g, desc, '👁️ قائمة المراقبة'), true);
    }

    if (sub === 'quarantine') {
      const role = interaction.options.getRole('role');
      if (role) {
        settings.set(g, 'joinGuard.quarantineRoleId', role.id);
        return reply.embed(interaction, embeds.success(g,
          `رول الحجر صار <@&${role.id}>. تأكد إن الرول ده مالوش صلاحيات كتابة/كلام في القنوات، وفعّل Join Guard من الداشبورد مع إجراء «حجر».`), true);
      }
      const cfg = security.joinCfg(g);
      return reply.embed(interaction, embeds.info(g, [
        `Join Guard: ${onOff(cfg.enabled)}`,
        `الإجراء: **${JOIN_ACTION[cfg.action] || cfg.action}**`,
        `رول الحجر: ${cfg.quarantineRoleId ? `<@&${cfg.quarantineRoleId}>` : 'مش متعيّن — عيّنه بـ `/security quarantine role:@رول`'}`,
        `أقل عمر حساب: ${cfg.minAccountDays} يوم · صورة شخصية مطلوبة: ${cfg.requireAvatar ? 'نعم' : 'لا'}`,
      ].join('\n'), '🚪 Join Guard'), true);
    }

    // status
    const cfg = security.securityCfg(g);
    const join = security.joinCfg(g);
    const watched = security.listWatch(g).length;
    return reply.embed(interaction, embeds.info(g, [
      `**🛡️ Anti-Nuke:** ${onOff(cfg.enabled)}`,
      `العتبات خلال ${cfg.windowSeconds} ثانية — حظر: ${cfg.banThreshold} · طرد: ${cfg.kickThreshold} · حذف قنوات: ${cfg.channelDeleteThreshold} · حذف رولات: ${cfg.roleDeleteThreshold}`,
      `العقوبة: **${PUNISHMENT[cfg.punishment] || cfg.punishment}**${cfg.punishment === 'timeout' ? ` (${cfg.timeoutMinutes} دقيقة)` : ''}`,
      `حماية فورية — إضافة بوت: ${onOff(cfg.protectBotAdd)} · منح Administrator: ${onOff(cfg.protectAdminGrant)} · تغيير vanity: ${onOff(cfg.protectVanity)}`,
      `قناة التنبيه: ${cfg.alertChannelId ? `<#${cfg.alertChannelId}>` : 'قناة اللوجز'} · رولات موثوقة (معفاة): ${cfg.trustedRoles?.length ? cfg.trustedRoles.map((r) => `<@&${r}>`).join(' ') : 'لا يوجد'}`,
      '',
      `**🚪 Join Guard:** ${onOff(join.enabled)} — إجراء: **${JOIN_ACTION[join.action] || join.action}** · أقل عمر حساب: ${join.minAccountDays} يوم · صورة مطلوبة: ${join.requireAvatar ? 'نعم' : 'لا'} · رول الحجر: ${join.quarantineRoleId ? `<@&${join.quarantineRoleId}>` : 'مش متعيّن'}`,
      `**👁️ قائمة المراقبة:** ${watched} عضو`,
      '',
      'تعديل الإعدادات من الداشبورد (قسم الحماية).',
    ].join('\n'), '🛡️ حالة الحماية'), true);
  },
};

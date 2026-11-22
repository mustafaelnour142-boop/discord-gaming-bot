'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const chal = require('../../systems/challenges');
const { challenges } = require('../../db/repositories');
const settings = require('../../db/repositories/settings');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { isUrl } = require('../../utils/helpers');
const { UserError } = require('../../utils/errors');

const statusIcon = (c) => (c.status === 'claimed' ? '✅' : c.done ? '🎁' : c.status === 'review' ? '⏳' : c.status === 'rejected' ? '❌' : '▫️');

/** Daily & weekly challenges (feature 20). */
module.exports = {
  data: new SlashCommandBuilder().setName('challenges').setDescription('التحديات اليومية والأسبوعية')
    .addSubcommand((s) => s.setName('view').setDescription('تحدياتك الحالية وتقدمك'))
    .addSubcommand((s) => s.setName('claim').setDescription('استلم مكافآت التحديات المكتملة'))
    .addSubcommand((s) => s.setName('submit').setDescription('أرسل إثبات تحدٍ يدوي (لقطة شاشة)')
      .addStringOption((o) => o.setName('challenge').setDescription('التحدي').setRequired(true).setAutocomplete(true))
      .addAttachmentOption((o) => o.setName('proof').setDescription('صورة الإثبات'))
      .addStringOption((o) => o.setName('link').setDescription('أو رابط الإثبات')))
    .addSubcommand((s) => s.setName('add').setDescription('إضافة تحدٍ مخصص (للإدارة)')
      .addStringOption((o) => o.setName('period').setDescription('الفترة').setRequired(true).addChoices({ name: 'يومي', value: 'daily' }, { name: 'أسبوعي', value: 'weekly' }))
      .addStringOption((o) => o.setName('title').setDescription('العنوان').setRequired(true).setMaxLength(120))
      .addStringOption((o) => o.setName('kind').setDescription('طريقة التتبع').setRequired(true).addChoices(
        { name: 'يدوي (إثبات + مراجعة)', value: 'manual' }, { name: 'رسائل', value: 'messages' }, { name: 'دقائق صوت', value: 'voice' }, { name: 'منشورات LFG', value: 'lfg' }, { name: 'مباريات', value: 'match' }, { name: 'انتصارات', value: 'match_win' }))
      .addIntegerOption((o) => o.setName('reward').setDescription('المكافأة (عملات)').setRequired(true).setMinValue(1).setMaxValue(100000))
      .addIntegerOption((o) => o.setName('target').setDescription('الهدف (للتتبع التلقائي)').setMinValue(1).setMaxValue(100000))
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').addChoices(...games.choices())))
    .addSubcommand((s) => s.setName('remove').setDescription('حذف تحدٍ مخصص (للإدارة)').addIntegerOption((o) => o.setName('id').setDescription('الرقم').setRequired(true))),
  cooldown: 5, subPermissions: { add: 'admin', remove: 'admin' },
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const uid = interaction.user.id;
    if (sub === 'view') {
      const e = embeds.base(g).setTitle(t(g, 'challenges.title'));
      for (const period of ['daily', 'weekly']) {
        e.addFields({ name: t(g, `challenges.${period}`), value: chal.status(g, uid, period).map((c) => `${statusIcon(c)} ${games.get(c.game)?.emoji || '🎮'} **${c.title}** — ${c.kind === 'manual' ? t(g, 'challenges.manual') : `${Math.min(c.progress, c.target)}/${c.target}`} • 🪙 ${c.reward}`).join('\n') || '—' });
      }
      e.setFooter({ text: t(g, 'challenges.footer') });
      return reply.embed(interaction, e, true);
    }
    if (sub === 'claim') {
      const { claimed, coins } = chal.claimAll(g, uid);
      if (!claimed.length) throw new UserError('challenges.nothingToClaim');
      return reply.ok(interaction, 'challenges.claimed', { n: claimed.length, coins });
    }
    if (sub === 'submit') {
      const key = interaction.options.getString('challenge');
      const all = [...chal.status(g, uid, 'daily'), ...chal.status(g, uid, 'weekly')];
      const c = all.find((x) => x.key === key);
      if (!c || c.kind !== 'manual') throw new UserError('challenges.notManual');
      if (['review', 'approved', 'claimed'].includes(c.status)) throw new UserError('challenges.alreadySubmitted');
      const proof = interaction.options.getAttachment('proof')?.url || interaction.options.getString('link');
      if (!proof || !isUrl(proof)) throw new UserError('challenges.needProof');
      challenges.setStatus(g, uid, c.periodKey, c.key, 'review', proof);
      const s = settings.get(g);
      const ch = interaction.guild.channels.cache.get(s.channels.challengesReview || s.channels.modLogs || s.channels.logs);
      if (!ch) throw new UserError('challenges.noReviewChannel');
      const e = embeds.base(g, 'warning').setTitle(t(g, 'challenges.reviewTitle')).setDescription(`<@${uid}> — **${c.title}** (🪙 ${c.reward})`).setImage(/\.(png|jpe?g|gif|webp)(\?|$)/i.test(proof) ? proof : null).addFields({ name: t(g, 'reports.evidence'), value: proof });
      await ch.send({ embeds: [e], components: [chal.reviewButtons(g, uid, c.periodKey, c.key)] });
      return reply.ok(interaction, 'challenges.submitted', {}, true);
    }
    if (sub === 'add') {
      const kind = interaction.options.getString('kind');
      const id = challenges.addCustom(g, { period: interaction.options.getString('period'), title: interaction.options.getString('title'), kind, target: kind === 'manual' ? 1 : (interaction.options.getInteger('target') || 1), reward: interaction.options.getInteger('reward'), game: interaction.options.getString('game') });
      return reply.ok(interaction, 'challenges.added', { id });
    }
    if (sub === 'remove') { if (!challenges.removeCustom(g, interaction.options.getInteger('id'))) throw new UserError('challenges.notFound'); return reply.ok(interaction, 'challenges.removed'); }
  },
  async autocomplete(interaction) {
    const g = interaction.guildId; const q = interaction.options.getFocused().toLowerCase();
    const list = [...chal.status(g, interaction.user.id, 'daily'), ...chal.status(g, interaction.user.id, 'weekly')].filter((c) => c.kind === 'manual' && c.title.toLowerCase().includes(q));
    await interaction.respond(list.slice(0, 25).map((c) => ({ name: c.title.slice(0, 100), value: c.key })));
  },
};

'use strict';
const { SlashCommandBuilder } = require('discord.js');
const probot = require('../../systems/probot');
const repo = require('../../db/repositories/probot');
const { members } = require('../../db/repositories');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
/** Backgrounds shop, coin gifts, redeem codes. */
module.exports = {
  data: new SlashCommandBuilder().setName('gift').setDescription('الخلفيات والهدايا وأكواد الاسترداد')
    .addSubcommand((s) => s.setName('backgrounds').setDescription('متجر خلفيات الملف الشخصي'))
    .addSubcommand((s) => s.setName('buy-bg').setDescription('شراء خلفية').addStringOption((o) => o.setName('id').setDescription('الخلفية').setRequired(true).addChoices(...probot.BACKGROUNDS.map((b) => ({ name: `${b.name} — ${b.price}`, value: b.id })))))
    .addSubcommand((s) => s.setName('equip-bg').setDescription('تجهيز خلفية تملكها').addStringOption((o) => o.setName('id').setDescription('الخلفية').setRequired(true).addChoices(...probot.BACKGROUNDS.map((b) => ({ name: b.name, value: b.id })))))
    .addSubcommand((s) => s.setName('send').setDescription('إهداء عملات لعضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addIntegerOption((o) => o.setName('amount').setDescription('المبلغ').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('redeem').setDescription('استرداد كود').addStringOption((o) => o.setName('code').setDescription('الكود').setRequired(true)))
    .addSubcommand((s) => s.setName('create-code').setDescription('إنشاء كود استرداد (للإدارة)').addIntegerOption((o) => o.setName('coins').setDescription('العملات').setRequired(true).setMinValue(1)).addIntegerOption((o) => o.setName('uses').setDescription('عدد الاستخدامات').setMinValue(1).setMaxValue(1000))),
  cooldown: 5, subPermissions: { 'create-code': 'admin' },
  async execute(i) {
    const g = i.guildId; const sub = i.options.getSubcommand();
    if (sub === 'backgrounds') {
      const owned = repo.backgrounds(g, i.user.id); const cur = members.get(g, i.user.id).background;
      return reply.embed(i, embeds.base(g).setTitle('🖼️ متجر الخلفيات').setDescription(probot.BACKGROUNDS.map((b) => `${b.name} — **${b.price}** 🪙 ${owned.includes(b.id) ? (cur === b.id ? '✅ مجهزة' : '✔️ تملكها') : ''}`).join('\n') + '\nاشترِ بـ `/gift buy-bg` وجهّز بـ `/gift equip-bg`'));
    }
    if (sub === 'buy-bg') { const bg = probot.buyBackground(g, i.user.id, i.options.getString('id')); return reply.embed(i, embeds.success(g, `🖼️ اشتريت وجهزت **${bg.name}**!`)); }
    if (sub === 'equip-bg') { const bg = probot.equipBackground(g, i.user.id, i.options.getString('id')); return reply.embed(i, embeds.success(g, `🖼️ جهزت **${bg.name}**`)); }
    if (sub === 'send') {
      const u = i.options.getUser('user'); const amount = i.options.getInteger('amount');
      probot.giftCoins(g, i.user.id, u.id, amount);
      return reply.embed(i, embeds.success(g, `🎁 أهديت <@${u.id}> **${amount}** 🪙`));
    }
    if (sub === 'redeem') { const r = probot.redeemCode(g, i.user.id, i.options.getString('code')); return reply.embed(i, embeds.success(g, `🎟️ استرديت الكود وخدت **${r.coins}** 🪙 — رصيدك **${r.balance}**`)); }
    const code = probot.createCode(g, i.user.id, i.options.getInteger('coins'), i.options.getInteger('uses') || 1);
    return reply.embed(i, embeds.success(g, `🎟️ الكود: \`${code}\``), true);
  },
};

'use strict';
const { SlashCommandBuilder } = require('discord.js');
const probot = require('../../systems/probot');
const repo = require('../../db/repositories/probot');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
/** Public server directory: list this server, bump it, vote for rewards. */
module.exports = {
  data: new SlashCommandBuilder().setName('directory').setDescription('دليل السيرفرات العام والتصويت والرفع')
    .addSubcommand((s) => s.setName('list').setDescription('أدرج سيرفرك في الدليل (للإدارة)')
      .addStringOption((o) => o.setName('description').setDescription('وصف السيرفر').setRequired(true).setMaxLength(300))
      .addStringOption((o) => o.setName('category').setDescription('الفئة').addChoices({ name: '🎮 ألعاب', value: 'gaming' }, { name: '💬 مجتمع', value: 'community' }, { name: '🎌 أنمي', value: 'anime' }, { name: '📚 تعليم', value: 'education' }))
      .addStringOption((o) => o.setName('invite').setDescription('رابط دعوة دائم')))
    .addSubcommand((s) => s.setName('unlist').setDescription('إزالة سيرفرك من الدليل (للإدارة)'))
    .addSubcommand((s) => s.setName('bump').setDescription('ارفع سيرفرك في الدليل'))
    .addSubcommand((s) => s.setName('vote').setDescription('صوّت لسيرفرك وخد مكافأة'))
    .addSubcommand((s) => s.setName('top').setDescription('أعلى السيرفرات في الدليل')),
  cooldown: 5, subPermissions: { list: 'admin', unlist: 'admin' },
  async execute(i) {
    const g = i.guildId; const sub = i.options.getSubcommand();
    if (sub === 'list') {
      let invite = i.options.getString('invite');
      if (!invite) { const ch = i.guild.systemChannel || i.channel; const inv = ch?.createInvite ? await ch.createInvite({ maxAge: 0, maxUses: 0 }).catch(() => null) : null; invite = inv?.url; }
      probot.listServer(i.guild, { description: i.options.getString('description'), category: i.options.getString('category') || 'gaming', language: 'ar', invite });
      return reply.embed(i, embeds.success(g, '🌐 سيرفرك بقى مدرج في دليل NEXORA العام. ارفعه بـ `/directory bump` وصوّت بـ `/directory vote`.'), true);
    }
    if (sub === 'unlist') { repo.unlist(g); return reply.embed(i, embeds.success(g, 'تمت إزالة السيرفر من الدليل.'), true); }
    if (sub === 'bump') { const r = probot.bump(g); return reply.embed(i, embeds.success(g, `🚀 اترفع السيرفر في الدليل! مرات الرفع: **${r.bumps}** • الأصوات: **${r.votes}**`)); }
    if (sub === 'vote') { const r = probot.vote(g, i.user.id); return reply.embed(i, embeds.success(g, `🗳️ شكرًا لتصويتك! خدت **${r.reward}** 🪙 — رصيدك **${r.balance}**. أصوات السيرفر: **${r.votes}**`)); }
    const rows = repo.listings(10);
    return reply.embed(i, embeds.base(g).setTitle('🌐 دليل سيرفرات NEXORA').setDescription(rows.map((r, n) => `${n + 1}. **${r.name}** — 🗳️ ${r.votes} • 🚀 ${r.bumps}${r.invite ? ` • [انضم](${r.invite})` : ''}\n> ${r.description || ''}`).join('\n') || 'لسه ما في سيرفرات مدرجة.'));
  },
};

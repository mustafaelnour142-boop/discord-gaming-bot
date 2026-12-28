'use strict';
const { SlashCommandBuilder } = require('discord.js');
const probot = require('../../systems/probot');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
/** Battles: card packs, 1v1 fights, seasonal pass. */
module.exports = {
  data: new SlashCommandBuilder().setName('battle').setDescription('معارك البطاقات والتصريح الموسمي')
    .addSubcommand((s) => s.setName('pack').setDescription('اشترِ حزمة بطاقة بالعملات'))
    .addSubcommand((s) => s.setName('deck').setDescription('بطاقاتك وقوة مجموعتك'))
    .addSubcommand((s) => s.setName('fight').setDescription('تحدَّ عضوًا 1 ضد 1').addUserOption((o) => o.setName('user').setDescription('الخصم').setRequired(true)))
    .addSubcommand((s) => s.setName('pass').setDescription('التصريح الموسمي واستلام مكافآته')),
  cooldown: 5,
  async execute(i) {
    const g = i.guildId; const sub = i.options.getSubcommand();
    if (sub === 'pack') {
      const r = probot.buyPack(g, i.user.id);
      return reply.embed(i, embeds.success(g, `🎴 فتحت حزمة بـ **${r.price}** 🪙 وطلع لك **${r.card.name}** (قوة ${r.card.power} • ${r.card.rarity})! رصيدك **${r.balance}**`));
    }
    if (sub === 'deck') {
      const d = probot.deckPower(g, i.user.id); const p = probot.profile(g, i.user.id);
      return reply.embed(i, embeds.base(g).setTitle('🎴 مجموعتك').setDescription(`أقوى بطاقاتك: ${d.top.map((c) => `${c.name} (${c.power})`).join(' • ') || 'ما عندك بطاقات، اشترِ حزمة بـ `/battle pack`'}\nالقوة الكلية: **${d.power}** • البطاقات: **${d.count}** • فوز/خسارة: **${p.wins}/${p.losses}**`));
    }
    if (sub === 'fight') {
      const u = i.options.getUser('user');
      const r = probot.fight(g, i.user.id, u.id);
      return reply.embed(i, embeds.base(g).setTitle('⚔️ معركة بطاقات').setDescription(`<@${i.user.id}> (قوة ${r.da.power}) ضد <@${u.id}> (قوة ${r.db.power})\n\n🏆 الفائز: <@${r.winner}> وخد **${r.prize}** 🪙 ونقاط تصريح موسمي!`));
    }
    const p = probot.profile(g, i.user.id);
    try {
      const r = probot.claimPass(g, i.user.id);
      return reply.embed(i, embeds.success(g, `🎟️ استلمت مكافآت التصريح لحد المستوى **${r.tier}**: **${r.coins}** 🪙 — رصيدك **${r.balance}**`));
    } catch (e) {
      if (e.key !== 'probot.passNothing') throw e;
      const next = probot.PASS_TIERS[p.pass_claimed];
      return reply.embed(i, embeds.base(g).setTitle(`🎟️ التصريح الموسمي ${p.season}`).setDescription(`نقاطك: **${p.pass_xp}** • المستوى المستلم: **${p.pass_claimed}/${probot.PASS_TIERS.length}**${next ? `\nالمستوى الجاي عند **${next}** نقطة (العب معارك عشان تجمع).` : '\nخلصت كل المستويات!'}`), true);
    }
  },
};

'use strict';
const { SlashCommandBuilder } = require('discord.js');
const probot = require('../../systems/probot');
const repo = require('../../db/repositories/probot');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
/** Reputation (ProBot-style rep): give daily, view, leaderboard. */
module.exports = {
  data: new SlashCommandBuilder().setName('rep').setDescription('نظام السمعة بين الأعضاء')
    .addSubcommand((s) => s.setName('give').setDescription('امنح نقطة سمعة لعضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('view').setDescription('سمعة عضو').addUserOption((o) => o.setName('user').setDescription('العضو')))
    .addSubcommand((s) => s.setName('top').setDescription('أعلى الأعضاء سمعة')),
  cooldown: 3,
  async execute(i) {
    const g = i.guildId; const sub = i.options.getSubcommand();
    if (sub === 'give') {
      const u = i.options.getUser('user');
      const r = probot.giveRep(g, i.user.id, u.id);
      return reply.embed(i, embeds.success(g, `⭐ منحت نقطة سمعة لـ <@${u.id}> — سمعته الآن **${r.rep}**`));
    }
    if (sub === 'top') {
      const rows = repo.repTop(g);
      return reply.embed(i, embeds.base(g).setTitle('⭐ أعلى سمعة').setDescription(rows.map((r, n) => `${n + 1}. <@${r.user_id}> — **${r.rep}** ⭐`).join('\n') || 'لسه ما في سمعة.'));
    }
    const u = i.options.getUser('user') || i.user;
    return reply.embed(i, embeds.base(g).setDescription(`⭐ سمعة <@${u.id}>: **${repo.repOf(g, u.id)}**`));
  },
};

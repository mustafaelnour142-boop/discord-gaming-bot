'use strict';
const {SlashCommandBuilder}=require('discord.js');
const {ori:repo}=require('../../db/repositories');const embeds=require('../../utils/embeds');const reply=require('../../utils/reply');const {t}=require('../../utils/i18n');
module.exports={data:new SlashCommandBuilder().setName('invites').setDescription('دعواتك: من دعوت وعدد دعواتك')
 .addUserOption(o=>o.setName('user').setDescription('العضو (اختياري)')),cooldown:5,
 async execute(interaction){const g=interaction.guildId;const user=interaction.options.getUser('user')||interaction.user;
  const st=repo.inviteStats(g,user.id)||{total:0,active:0};const by=repo.invitedBy(g,user.id);
  const top=repo.inviteTop(g,5).map((r,i)=>`${i+1}. <@${r.inviter_id}> — ${r.total}`).join('\n');
  const e=embeds.base(g).setTitle(t(g,'ori.invitesTitle',{user:user.username}))
   .setDescription(t(g,'ori.invitesDesc',{total:st.total||0,active:st.active||0,inviter:by?.inviter_id?`<@${by.inviter_id}>`:'—'}))
   .addFields({name:t(g,'ori.invitesTop'),value:top||'—'});
  return reply.embed(interaction,e);}};

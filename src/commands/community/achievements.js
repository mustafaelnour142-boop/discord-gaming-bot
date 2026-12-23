'use strict';
const {SlashCommandBuilder}=require('discord.js');
const ori=require('../../systems/ori');const {ori:repo}=require('../../db/repositories');const settings=require('../../db/repositories/settings');
const embeds=require('../../utils/embeds');const reply=require('../../utils/reply');const {t}=require('../../utils/i18n');
module.exports={data:new SlashCommandBuilder().setName('achievements').setDescription('إنجازات العضو المفتوحة والمتبقية')
 .addUserOption(o=>o.setName('user').setDescription('العضو (اختياري)')),cooldown:5,
 async execute(interaction){const g=interaction.guildId;const user=interaction.options.getUser('user')||interaction.user;
  await ori.syncAchievements(interaction.guild,user.id,{announce:false});
  const unlocked=new Map(repo.achList(g,user.id).map(r=>[r.achievement_id,r.unlocked_at]));
  const lang=settings.get(g).language==='en'?'en':'ar';
  const lines=ori.ACHIEVEMENTS.map(a=>`${unlocked.has(a.id)?'✅':'🔒'} ${a.icon} ${a[lang]}${unlocked.has(a.id)?` — <t:${Math.floor(unlocked.get(a.id)/1000)}:d>`:''}`);
  const e=embeds.base(g).setTitle(t(g,'ori.achTitle',{user:user.username,n:unlocked.size,total:ori.ACHIEVEMENTS.length})).setDescription(lines.join('\n'));
  return reply.embed(interaction,e);}};

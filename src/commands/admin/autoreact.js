'use strict';
const {SlashCommandBuilder,PermissionFlagsBits}=require('discord.js');
const settings=require('../../db/repositories/settings');const reply=require('../../utils/reply');const embeds=require('../../utils/embeds');const {t}=require('../../utils/i18n');const {UserError}=require('../../utils/errors');
module.exports={data:new SlashCommandBuilder().setName('autoreact').setDescription('تفاعلات إيموجي تلقائية على كلمات')
 .addSubcommand(s=>s.setName('add').setDescription('إضافة قاعدة').addStringOption(o=>o.setName('keyword').setDescription('الكلمة').setRequired(true).setMaxLength(100))
  .addStringOption(o=>o.setName('emoji').setDescription('الإيموجي').setRequired(true).setMaxLength(64)))
 .addSubcommand(s=>s.setName('list').setDescription('القواعد'))
 .addSubcommand(s=>s.setName('remove').setDescription('حذف قاعدة').addIntegerOption(o=>o.setName('index').setDescription('الرقم').setRequired(true).setMinValue(1)))
 .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),permission:'admin',cooldown:3,
 async execute(interaction){const g=interaction.guildId;const rules=[...(settings.get(g).autoReactions?.rules||[])];const sub=interaction.options.getSubcommand();
  if(sub==='add'){if(rules.length>=50)throw new UserError('ori.autoLimit');
   rules.push({keyword:interaction.options.getString('keyword').trim(),emoji:interaction.options.getString('emoji').trim()});
   settings.set(g,'autoReactions.rules',rules);settings.set(g,'autoReactions.enabled',true);return reply.ok(interaction,'ori.reactAdded',{n:rules.length},true);}
  if(sub==='remove'){const i=interaction.options.getInteger('index')-1;if(!rules[i])throw new UserError('ori.autoNotFound');
   rules.splice(i,1);settings.set(g,'autoReactions.rules',rules);return reply.ok(interaction,'ori.autoRemoved',{},true);}
  return reply.embed(interaction,embeds.info(g,rules.map((r,i)=>`${i+1}. **${r.keyword}** → ${r.emoji}`).join('\n')||t(g,'ori.reactNone')).setTitle(t(g,'ori.reactList')),true);}};

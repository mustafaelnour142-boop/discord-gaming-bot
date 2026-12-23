'use strict';
const {SlashCommandBuilder,PermissionFlagsBits}=require('discord.js');
const settings=require('../../db/repositories/settings');const reply=require('../../utils/reply');const embeds=require('../../utils/embeds');const {t}=require('../../utils/i18n');const {UserError}=require('../../utils/errors');
module.exports={data:new SlashCommandBuilder().setName('autoresponder').setDescription('الردود التلقائية على كلمات مفتاحية')
 .addSubcommand(s=>s.setName('add').setDescription('إضافة قاعدة').addStringOption(o=>o.setName('keyword').setDescription('الكلمة المفتاحية').setRequired(true).setMaxLength(100))
  .addStringOption(o=>o.setName('response').setDescription('الرد ({user} {server})').setRequired(true).setMaxLength(1000))
  .addBooleanOption(o=>o.setName('exact').setDescription('مطابقة الرسالة كاملة فقط')))
 .addSubcommand(s=>s.setName('list').setDescription('قائمة القواعد'))
 .addSubcommand(s=>s.setName('remove').setDescription('حذف قاعدة').addIntegerOption(o=>o.setName('index').setDescription('رقم القاعدة').setRequired(true).setMinValue(1)))
 .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),permission:'admin',cooldown:3,
 async execute(interaction){const g=interaction.guildId;const rules=[...(settings.get(g).autoresponders?.rules||[])];const sub=interaction.options.getSubcommand();
  if(sub==='add'){if(rules.length>=50)throw new UserError('ori.autoLimit');
   rules.push({keyword:interaction.options.getString('keyword').trim(),response:interaction.options.getString('response').trim(),exact:Boolean(interaction.options.getBoolean('exact'))});
   settings.set(g,'autoresponders.rules',rules);settings.set(g,'autoresponders.enabled',true);return reply.ok(interaction,'ori.autoAdded',{n:rules.length},true);}
  if(sub==='remove'){const i=interaction.options.getInteger('index')-1;if(!rules[i])throw new UserError('ori.autoNotFound');
   rules.splice(i,1);settings.set(g,'autoresponders.rules',rules);return reply.ok(interaction,'ori.autoRemoved',{},true);}
  const lines=rules.map((r,i)=>`${i+1}. **${r.keyword}**${r.exact?' (=)':''} → ${r.response.slice(0,80)}`);
  return reply.embed(interaction,embeds.info(g,lines.join('\n')||t(g,'ori.autoNone')).setTitle(t(g,'ori.autoList')),true);}};

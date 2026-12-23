'use strict';
const {SlashCommandBuilder,PermissionFlagsBits,ChannelType}=require('discord.js');
const settings=require('../../db/repositories/settings');const ori=require('../../systems/ori');
const reply=require('../../utils/reply');const {t}=require('../../utils/i18n');const {UserError}=require('../../utils/errors');
module.exports={data:new SlashCommandBuilder().setName('verify').setDescription('نظام تحقق الأعضاء الجدد')
 .addSubcommand(s=>s.setName('setup').setDescription('إعداد التحقق').addRoleOption(o=>o.setName('role').setDescription('رتبة بعد التحقق').setRequired(true))
  .addChannelOption(o=>o.setName('channel').setDescription('قناة لوحة التحقق').addChannelTypes(ChannelType.GuildText))
  .addBooleanOption(o=>o.setName('approval').setDescription('موافقة الإدارة قبل منح الرتبة'))
  .addChannelOption(o=>o.setName('staff_channel').setDescription('قناة طلبات الموافقة').addChannelTypes(ChannelType.GuildText)))
 .addSubcommand(s=>s.setName('panel').setDescription('نشر لوحة التحقق هنا'))
 .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),permission:'admin',cooldown:5,
 async execute(interaction){const g=interaction.guildId;
  if(interaction.options.getSubcommand()==='setup'){const role=interaction.options.getRole('role');
   if(role.managed||role.id===g)throw new UserError('ori.verifyBadRole');
   settings.set(g,'verification.roleId',role.id);settings.set(g,'verification.enabled',true);
   const ch=interaction.options.getChannel('channel');if(ch)settings.set(g,'verification.channelId',ch.id);
   const ap=interaction.options.getBoolean('approval');if(ap!==null)settings.set(g,'verification.approval',ap);
   const st=interaction.options.getChannel('staff_channel');if(st)settings.set(g,'verification.staffChannelId',st.id);
   return reply.ok(interaction,'ori.verifySetup',{role:`<@&${role.id}>`},true);}
  const s=settings.get(g);if(s.verification?.enabled===false||!s.verification?.roleId)throw new UserError('ori.verifyNoRole');
  await interaction.channel.send(ori.verifyPanel(g));return reply.ok(interaction,'ori.verifyPanelSent',{},true);}};

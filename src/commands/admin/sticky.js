'use strict';
const {SlashCommandBuilder,PermissionFlagsBits,ChannelType}=require('discord.js');
const settings=require('../../db/repositories/settings');const ori=require('../../systems/ori');const reply=require('../../utils/reply');
module.exports={data:new SlashCommandBuilder().setName('sticky').setDescription('رسالة لاصقة أسفل قناة')
 .addSubcommand(s=>s.setName('set').setDescription('تعيين الرسالة اللاصقة').addStringOption(o=>o.setName('text').setDescription('النص').setRequired(true).setMaxLength(1900))
  .addChannelOption(o=>o.setName('channel').setDescription('القناة (افتراضيًا هذه)').addChannelTypes(ChannelType.GuildText)))
 .addSubcommand(s=>s.setName('remove').setDescription('إزالة الرسالة اللاصقة'))
 .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),permission:'admin',cooldown:5,
 async execute(interaction){const g=interaction.guildId;
  if(interaction.options.getSubcommand()==='remove'){settings.set(g,'sticky.text',null);settings.set(g,'sticky.channelId',null);settings.set(g,'sticky.messageId',null);
   return reply.ok(interaction,'ori.stickyRemoved',{},true);}
  const ch=interaction.options.getChannel('channel')||interaction.channel;
  settings.set(g,'sticky.channelId',ch.id);settings.set(g,'sticky.text',interaction.options.getString('text'));settings.set(g,'sticky.enabled',true);settings.set(g,'sticky.messageId',null);
  await ori.repostSticky(ch);return reply.ok(interaction,'ori.stickySet',{channel:`<#${ch.id}>`},true);}};

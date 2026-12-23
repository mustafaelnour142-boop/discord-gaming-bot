'use strict';
const {SlashCommandBuilder,PermissionFlagsBits,ChannelType}=require('discord.js');
const settings=require('../../db/repositories/settings');const reply=require('../../utils/reply');
module.exports={data:new SlashCommandBuilder().setName('starboard').setDescription('قناة أفضل الرسائل بالنجوم')
 .addSubcommand(s=>s.setName('setup').setDescription('إعداد Starboard').addChannelOption(o=>o.setName('channel').setDescription('القناة').setRequired(true).addChannelTypes(ChannelType.GuildText))
  .addIntegerOption(o=>o.setName('threshold').setDescription('عدد النجوم').setMinValue(1).setMaxValue(100))
  .addStringOption(o=>o.setName('emoji').setDescription('الإيموجي').setMaxLength(16)))
 .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),permission:'admin',cooldown:5,
 async execute(interaction){const g=interaction.guildId;const ch=interaction.options.getChannel('channel');
  settings.set(g,'starboard.channelId',ch.id);settings.set(g,'starboard.enabled',true);
  const th=interaction.options.getInteger('threshold');if(th)settings.set(g,'starboard.threshold',th);
  const em=interaction.options.getString('emoji');if(em)settings.set(g,'starboard.emoji',em);
  return reply.ok(interaction,'ori.starSetup',{channel:`<#${ch.id}>`,n:settings.get(g).starboard.threshold},true);}};

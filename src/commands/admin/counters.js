'use strict';
const {SlashCommandBuilder,PermissionFlagsBits}=require('discord.js');
const ori=require('../../systems/ori');const settings=require('../../db/repositories/settings');const reply=require('../../utils/reply');
module.exports={data:new SlashCommandBuilder().setName('counters').setDescription('قنوات إحصائيات السيرفر')
 .addSubcommand(s=>s.setName('setup').setDescription('إنشاء قنوات الأعضاء/البوتات/الأونلاين'))
 .addSubcommand(s=>s.setName('off').setDescription('إيقاف التحديث'))
 .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),permission:'admin',cooldown:10,
 async execute(interaction){const g=interaction.guildId;
  if(interaction.options.getSubcommand()==='off'){settings.set(g,'counters.enabled',false);return reply.ok(interaction,'ori.countersOff',{},true);}
  await interaction.deferReply({ephemeral:true});await ori.setupCounters(interaction.guild);
  return interaction.editReply({content:require('../../utils/i18n').t(g,'ori.countersSetup')});}};

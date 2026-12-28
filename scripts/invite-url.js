'use strict';
// Prints the bot invite URL with exactly the permissions the bot needs.
const { PermissionsBitField, PermissionFlagsBits: P } = require('discord.js');
const config = require('../src/config');
const perms = new PermissionsBitField([
  P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.AddReactions, P.UseExternalEmojis,
  P.ManageMessages, P.ManageChannels, P.ManageRoles, P.ManageNicknames, P.KickMembers, P.BanMembers, P.ModerateMembers,
  P.Connect, P.Speak, P.MoveMembers, P.MuteMembers, P.MentionEveryone, P.ViewAuditLog,
  P.ManageGuild, // Manage Server: required by Discord's onboarding (Anpassen) API
]);
const id = config.clientId || 'YOUR_CLIENT_ID';
console.log(`Permissions integer: ${perms.bitfield}`);
console.log(`https://discord.com/oauth2/authorize?client_id=${id}&permissions=${perms.bitfield}&integration_type=0&scope=bot+applications.commands`);

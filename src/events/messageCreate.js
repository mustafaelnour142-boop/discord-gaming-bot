'use strict';
const { Events } = require('discord.js');
const settings = require('../db/repositories/settings');
const { members } = require('../db/repositories');
const automod = require('../systems/automod');
const leveling = require('../systems/leveling');
const afk = require('../systems/afk');
const autopin = require('../systems/autopin');
const challenges = require('../systems/challenges');
const rates = require('../systems/rates');
const modules = require('../config/modules');

const xpCooldown = new Map();

module.exports = {
  name: Events.MessageCreate,
  async execute(client, message) {
    if (!message.guild) { await require('../systems/socials').onDirectMessage(client, message); return; } // DM auto-reply with social links
    if (message.author.bot || message.system) return;
    if (await automod.check(message)) return; // feature 13
    require('../systems/aimod').onMessage(message).catch(() => {}); // AI moderation: local prefilter on every message, Gemini only for suspicious ones (never blocks, never throws)
    if (await require('../systems/voiceAi').handleSummonMessage(message).catch(() => null)) { /* «يا برق تعال الروم…» in «غرفة-الفريق»: that teammate joins voice at once */ }
    else if (await require('../systems/ai/teamRoom').onMessage(message).catch(() => null)) { /* «غرفة-الفريق»: staff ask, every teammate answers by name */ }
    else if (await require('../systems/aiadmin').onMessage(message).catch(() => null)) { /* dedicated staff channel handled it */ }
    else if (await require('../systems/ticketAssistant').onMessage(message).catch(() => null)) { /* «مساعد الإدارة» inside the ticket handled it (or stood down for staff) */ }
    else require('../systems/fnai').handleMessage(client, message).catch(() => {});
    require('../systems/fnstats').onMessage(message).catch(() => {}); // Fortnite stats screenshots in optional dedicated stats channels (never blocks, never throws) // AI Fortnite helper: answers every message in the dedicated AI channel (never blocks XP; never throws)
    const g = message.guild.id;
    members.touchActivity(g, message.author.id, { messages: 1 }); // feature 29/45
    challenges.track(g, message.author.id, 'messages', 1); // feature 20
    const s = settings.get(g);
    if (modules.isEnabled(s, 'afk')) await afk.onMessage(message); // feature 29
    if (modules.isEnabled(s, 'autopin')) await autopin.onMessage(message); // feature 32
    const ori = require('../systems/ori');
    if (modules.isEnabled(s, 'autoresponders')) await ori.onAutorespond(message).catch(() => {});
    if (modules.isEnabled(s, 'sticky')) ori.onSticky(message);
    if (modules.isEnabled(s, 'autoReactions')) await ori.onAutoReact(message).catch(() => {});
    if (modules.isEnabled(s, 'achievements')) ori.syncAchievements(message.guild, message.author.id).catch(() => {});
    require('../systems/welcome').onFirstMessage(message).catch(() => {}); // 🎉 first message after joining

    // XP + coins (features 16, 19)
    const xpRates = rates.xp(g);
    if (!s.leveling.enabled || s.leveling.noXpChannels.includes(message.channel.id)) return;
    const key = `${g}:${message.author.id}`;
    const last = xpCooldown.get(key) || 0;
    if (Date.now() - last < xpRates.cooldownSeconds * 1000) return;
    xpCooldown.set(key, Date.now());
    if (s.economy.enabled) members.addCoins(g, message.author.id, rates.economy(g).messageCoins);
    const amount = xpRates.min + Math.floor(Math.random() * (xpRates.max - xpRates.min + 1));
    if (message.member) await leveling.addXp(message.member, amount, message.channel);
  },
};

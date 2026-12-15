'use strict';
const gameRegistry = require('./games');
/** Default per-guild settings. Stored as JSON in guild_settings and deep-merged. */
module.exports = {
  language: 'ar',
  theme: 'dark',
  channels: {
    welcome: null, leave: null, logs: null, modLogs: null, reports: null, transcripts: null,
    news: null, updates: null, lfg: null, tournaments: null, events: null, levelUp: null, giveaways: null, challengesReview: null, streams: null,
  },
  categories: { tickets: null, clans: null, tempVoice: null },
  roles: { admin: [], mod: [], muted: null, vip: null, potw: null, inactive: null, eventPing: null, autoJoin: [] },
  gameRoles: {}, // { fortnite: roleId, efootball: roleId, fc: roleId, gta: roleId, skate: roleId, freefire: roleId }
  welcome: { enabled: true, dm: false, image: null, card: true },
  leave: { enabled: true },
  automod: {
    enabled: true,
    antiSpam: true, spamMessages: 6, spamSeconds: 5,
    antiLinks: true, allowedDomains: ['tenor.com', 'giphy.com', 'fortnite.com', 'efootball.konami.net', 'ea.com', 'rockstargames.com', 'ff.garena.com', 'youtube.com', 'youtu.be'],
    antiInvites: true,
    bannedWords: [],
    maxMentions: 6,
    bypassRoles: [],
    timeoutAfterWarns: 3, timeoutMinutes: 10,
  },
  logging: { enabled: true, events: { messages: true, members: true, moderation: true, voice: true, roles: true, channels: true, server: true } },
  leveling: { enabled: true, announce: true, stackRoles: true, noXpChannels: [] },
  economy: { enabled: true },
  streams: { enabled: true, pingRole: null },
  efootball: { enabled: true, leaderboardChannel: null, reviewChannel: null, leaderboardMessage: null, kingRole: null, kingUser: null, staffRole: null },
  kalja: { channelId: null }, // دفتر كلجات channel
  fnvote: { channelId: null, messageId: null, aimRoleId: null, editRoleId: null, aimUser: null, editUser: null, editMessageId: null, useGameRole: true }, // Fortnite voting: live board + champion roles (+ current holders)
  fnai: { // AI intelligence (Gemini): dedicated channel, server/bot knowledge (RAG), general knowledge, web search. All editable live from the dashboard "AI Intelligence" page.
    enabled: true, channelId: null, channels: [], cooldownSeconds: 20, userDaily: 15, guildDaily: 300, rulesText: null,
    model: null, // null = GEMINI_MODEL env or the built-in default (gemini-4-hydrogen) with fallbacks
    temperature: 0.5, answerLength: 'normal', // short | normal | long
    language: 'auto', // auto (answer in the member's language) | ar | en | de
    generalKnowledge: true, // answer any topic (science, football, coding, anime...), not only server/Fortnite
    webSearch: { enabled: true, perQuestion: 3, dailyCap: 150, cacheMinutes: 45 },
    rag: { enabled: true, topK: 6, embeddings: true },
    memory: { enabled: true, exchanges: 6, ttlMinutes: 30, retentionDays: 7, perChannelThreads: true },
    logConversations: false, logRetentionDays: 7, // opt-in conversation log (privacy: off by default)
    feedbackButtons: true,
    tools: {}, // per-tool access override: { toolName: 'everyone' | 'staff' | 'off' } (defaults in systems/ai/tools.js)
    reindexAt: 0, // bumped by the dashboard "re-index" button; the bot rebuilds its index when this is newer than its last build
  },
  playing: { enabled: true, channelId: null, messageId: null, manual: {}, bootstrapped: false }, // "who is playing Fortnite now" live panel
  birthdays: { enabled: true, channelId: null, roleId: null, coins: 100, timezone: 'Europe/Berlin', hour: 8 }, // birthday congrats: channel, 24h role, yearly coin gift, guild timezone + greeting hour
  freegames: { enabled: true, channelId: null, pingRoleId: null, epic: true, gamerpower: true, stores: [], maxPerPoll: 3 }, // free game alerts (stores [] = default list)
  efhub: { enabled: true, channelId: null, panelMessageId: null, bootstrapped: false, packs: true, articles: true, maxPerPoll: 2 }, // eFHUB feed: new packs + articles in the eFootball channel + pinned link panel
  fnpack: { // Fortnite pack: item shop, weekly leaderboard, season countdown, kill races
    channelId: null, // where the shop / weekly / season posts go (the Fortnite channel)
    shop: { enabled: true, pingRoleId: null },
    weekly: { enabled: true, hour: 20, timezone: 'Europe/Berlin', rewards: [500, 300, 200, 100, 50] },
    season: { name: null, endsAt: null, reminded: false },
    killrace: { maxReward: 5000 },
  },
  socials: { tiktok: 'https://www.tiktok.com/@eln0ur_1', instagram: 'https://www.instagram.com/m_9_sta4a/' }, // social link buttons (welcome DM + DM auto-reply)
  news: { enabled: true, games: Object.fromEntries(gameRegistry.list().map((g) => [g.id, true])), pingRole: null },
  tickets: { enabled: true, categories: ['support', 'report', 'tournament', 'partnership'], maxOpen: 1, supportRoles: [] },
  tempVoice: { enabled: true, hubChannel: null, nameTemplate: '🎮 روم {user}', defaultLimit: 0 },
  inactive: { days: 30 },
  // simple on/off systems (see src/config/modules.js)
  lfg: { enabled: true }, clans: { enabled: true }, tournaments: { enabled: true }, matches: { enabled: true },
  challenges: { enabled: true }, potw: { enabled: true }, giveaways: { enabled: true }, polls: { enabled: true },
  events: { enabled: true }, reports: { enabled: true }, afk: { enabled: true }, autopin: { enabled: true }, fun: { enabled: true },
  rates: {},          // per-guild XP/economy overrides: xpMin, xpMax, xpCooldown, voicePerMinute, messageCoins, daily, streakBonus, streakMax, weekly
  vipTiers: {},       // per-guild VIP overrides: { silver: { price, days, earnLevel, xpMultiplier, dailyBonus } }
  cooldowns: {},      // { commandName: seconds }
  permissions: {},    // { commandName: 'everyone'|'mod'|'admin'|'owner' }
  disabledCommands: [],
};

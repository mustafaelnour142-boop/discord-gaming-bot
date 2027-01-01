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
  gameRoles: {}, // { fortnite: roleId, gta: roleId, freefire: roleId }
  welcome: { enabled: true, dm: false, image: null, card: true,
    template: 'classic', background: 'starry-mountains', color: '#8b5cf6',
    buttonsRules: false, buttonsSayHi: false, rulesChannelId: null, sayHiChannelId: null,
    reactWave: true, firstMessageReact: true, returning: true, autoDeleteMinutes: 0, showInviter: true }, // showInviter: welcome says who invited them / external site (DISBOARD)
  leave: { enabled: true, destination: 'news' }, // destination: 'news' = goodbye in the news channel (fallback leave channel) | 'leave' = leave channel first
  automod: {
    enabled: true,
    antiSpam: true, spamMessages: 6, spamSeconds: 5, repeatMessages: 3, repeatSeconds: 60, // identical repeats count as spam even when slow
    antiLinks: true, resolveLinks: true, // trace shortened/bare links to their final destination (SSRF-safe, headers only) and judge that
    allowedDomains: ['tenor.com', 'giphy.com', 'fortnite.com', 'rockstargames.com', 'ff.garena.com', 'youtube.com', 'youtu.be'],
    antiInvites: true,
    bannedWords: [],
    maxMentions: 6,
    bypassRoles: [],
    timeoutAfterWarns: 3, timeoutMinutes: 10,
  },
  logging: { enabled: true, events: { messages: true, members: true, moderation: true, voice: true, roles: true, channels: true, server: true },
    categoryChannels: { messages: null, members: null, moderation: null, voice: null, roles: null, channels: null, server: null },
    actionChannels: { kick: null, ban: null, warn: null, timeout: null }, // per-action mod-log channel (null = discover a channel named kick/ban/warn/time-out, else modLogs/logs)
    ignoreChannels: [], ignoreRoles: [] }, // per-category log channel (null = shared logs channel), ignore lists; watchlist via /security
  leveling: { enabled: true, announce: true, card: true, destination: 'auto', stackRoles: true, noXpChannels: [],
    voiceMultiplier: 1, roleMultipliers: [] }, // roleMultipliers: [{ roleId, multiplier }] stack with VIP
  // card: LEVEL UP card image on level-up (off = rich embed). destination: 'auto' = channels.levelUp,
  // else a LEVEL UP channel found by name, else same channel, else DM | 'same' = same channel | 'dm' = private message.
  economy: { enabled: true },
  probot: { directoryEnabled: true, battlesEnabled: true, repEnabled: true, tagsEnabled: true,
    voteReward: 100, bumpCooldownHours: 2, packPrice: 300, battlePrize: 50,
    passEnabled: true, repDailyLimit: 3, tagsMax: 200 },
  streams: { enabled: true, pingRole: null },
  kalja: { channelId: null }, // دفتر كلجات channel
  fnvote: { channelId: null, messageId: null, aimRoleId: null, editRoleId: null, aimUser: null, editUser: null, editMessageId: null, useGameRole: true }, // Fortnite voting: live board + champion roles (+ current holders)
  aiAdmin: { enabled: true, fullBot: true, channelId: null, // fullBot: «المساعد = البوت نفسه» — every bot system by natural language (dashboard switch, enforced server-side) // private staff channel «مساعد-الإدارة» auto-created on join/setup; dashboard page «مساعد الإدارة» (admin-only edits)
    report: { enabled: true, hour: 9, minute: 0, days: [0, 1, 2, 3, 4, 5, 6], showGoals: true, lastDay: null }, // morning staff report (days: 0=Sunday..6=Saturday; [] = never)
    alerts: { enabled: true, raid: true, spam: true, suspicious: true, alt: true }, // instant danger alerts by type in the admin channel
    health: { enabled: true, day: 5, hour: 9, minute: 0, lastWeek: null }, // weekly server-health analysis (default Friday 09:00, as before)
    tools: { // voice tools in the admin channel, each switchable from the dashboard
      search: { enabled: true, messageLimit: 50 }, // history search: messages scanned per channel
      summarize: { enabled: true, messageLimit: 50 }, // channel summary: messages read
      translate: { enabled: true },
      tournaments: true, // create tournaments by voice
      announcements: true, // draft + publish announcements by voice
      scheduling: true, // reminders / scheduled posts / Discord scheduled events by voice
    },
    inactive: { enabled: true }, // inactive-member detection by voice; threshold days = inactive.days (shared, Channels page)
    suspicion: { enabled: true, sensitivity: 'normal' }, // suspicious/alt join detection: low | normal | high (alert only)
    smartWelcome: true, // welcome message points known-game members at their game channel/roles
    tickets: { enabled: true, maxReplies: 8, cooldownSeconds: 10 },
    teamRoom: { enabled: true, channelId: null, verbosity: 'handoffs', maxPerHour: 20, staffCanChat: true }, // «غرفة-الفريق»: private staff-only room where the AI team asks/hands off to each other in the open; verbosity handoffs = asks+solved+failed only, all = + every done/note; coalesced + capped, no mentions // «مساعد الإدارة» answers inside tickets first and pings staff only on escalation (sensitive/big/needs a staff decision); maxReplies/cooldown bound cost+annoyance per ticket
    reminders: [], announcements: [], goals: [], // staff reminders / scheduled posts / goals board (voice or dashboard)
  },
  aiProviders: { // control panel for the AI team providers (dashboard "AI Intelligence" page, admin-only; keys stay in host env, never shown; extra providers run only when their key is set)
    gemini: { enabled: true, model: null, dailyCap: 0 }, // GEMINI_API_KEY → main assistant; dailyCap 0 = no local cap
    gemini2: { enabled: true, model: null, dailyCap: 0 }, // GEMINI_API_KEY_2 → admin assistant + moderation confirmation
    groq: { enabled: true, model: null, dailyCap: 0 }, // GROQ_API_KEY → fast insult classifier (any language)
    openrouter: { enabled: true, model: null, dailyCap: 0 }, // OPENROUTER_API_KEY → free-model chat/knowledge teammate
    mistral: { enabled: true, model: null, dailyCap: 0 }, // keyless: Mistral Small via OVHcloud free tier → translator
    ovhcloud: { enabled: true, model: null, dailyCap: 0 }, // keyless OVHcloud free tier → summarizer
    sambanova: { enabled: true, model: null, dailyCap: 0 }, // SAMBANOVA_API_KEY → fast Llama teammate
    kilo: { enabled: true, model: null, dailyCap: 0 }, // keyless Kilo free models → quiz maker
    fallbackOrder: ['groq', 'gemini2', 'gemini', 'ovhcloud', 'sambanova', 'openrouter', 'mistral', 'kilo'], // who is tried first when a task can use several providers
  },
  fnai: { // AI intelligence (Gemini): dedicated channel, server/bot knowledge (RAG), general knowledge, web search. All editable live from the dashboard "AI Intelligence" page.
    enabled: true, channelId: null, channels: [], cooldownSeconds: 20, userDaily: 15, guildDaily: 300, rulesText: null,
    model: null, // null = GEMINI_MODEL env or the built-in default (gemini-4-hydrogen) with fallbacks
    temperature: 0.35, answerLength: 'normal', // short | normal | long
    language: 'auto', // auto (answer in the member's language) | ar | en | de
    generalKnowledge: true, // answer any topic (science, football, coding, anime...), not only server/Fortnite
    webSearch: { enabled: true, perQuestion: 3, dailyCap: 150, cacheMinutes: 45 },
    rag: { enabled: true, topK: 6, embeddings: true },
    memory: { enabled: true, exchanges: 6, ttlMinutes: 30, retentionDays: 7, perChannelThreads: true },
    logConversations: false, logRetentionDays: 7, // opt-in conversation log (privacy: off by default)
    feedbackButtons: true,
    tools: {}, // per-tool access override: { toolName: 'everyone' | 'staff' | 'off' } (defaults in systems/ai/tools.js)
    reindexAt: 0, // bumped by the dashboard "re-index" button; the bot rebuilds its index when this is newer than its last build
    persona: null, // extra persona text from the dashboard (name/style), max 600 chars; the security rules always stay on top
    tone: 'friendly', // friendly | formal | fun | short
  },
  aimod: { // AI moderation (systems/aimod.js): local prefilter → Gemini verdict → log / report to staff / act. Dashboard page "AI Settings".
    enabled: true,
    monitorAll: true, channels: [], excludeChannels: [], // monitorAll=false → only "channels"
    exemptRoles: [], skipStaff: true,
    reportChannel: null, // null = the mod-log channel (channels.modLogs), else the logs channel
    thresholds: { log: 0.4, report: 0.6, auto: 0.9 }, // Gemini confidence: below "log" nothing; log-only; report to staff with buttons; act automatically
    autoAction: true, // act alone when confidence >= thresholds.auto (delete + warn + escalating timeout; ban per escalation.banMode)
    autoMinSeverity: 'medium', // low | medium | high: auto actions only for verdicts at least this severe
    actions: { delete: true, warn: true, notify: true },
    timeoutMinutes: 10, // the ⏱️ button
    escalation: { enabled: true, banMode: 'confirm', banAfterWarns: 5, severeBan: true },
    // punishment ladder on auto action: medium = timeout, high/repeat = longer timeout (doubling, cap 7d).
    // Ban candidate = high severity threat/hate (severeBan) or warns >= banAfterWarns. banMode: 'confirm' (default, staff
    // button in the report) | 'auto' (bot bans itself, only at confidence >= 0.95) | 'off'.
    warnMessage: '⚠️ تنبيه من إدارة {server}: رسالتك في {channel} انحذفت لأنها خالفت قانون السيرفر ({rule}). {reason}\nهذا تحذير رسمي (رقم {warns}) وتكرار المخالفة يعرّضك للتايم آوت. نرجو الالتزام بالاحترام 🙏',
    extraWords: [], allowWords: [],
    checkRules: true, // give Gemini the server rules text
    prefilterAuto: true, // without AI: act alone on unambiguous/directed insults (delete+warn+timeout, staff report with Undo)
    groq: true, // use Groq (GROQ_API_KEY) as the fast first insult classifier in any language; Gemini confirms borderline cases
    aiScanAll: true, // AI-first: the AI team judges every member message itself; the local wordlist is only a fast helper, not the gate
    instantWarn: true, // confirmed insult below the auto threshold: immediate public warning in-channel (staff still decide)
    model: null, // null = light model chain (gemini-3.5-flash-lite → 3.1-flash-lite → flash-lite-latest → 3.6-flash)
    dailyBudget: 200, userPerHour: 8, channelPerMinute: 8, contextMessages: 4,
  },
  aimedia: { // AI media (systems/aimedia.js)
    vision: true, visionDaily: 10, // image understanding in the AI channel (per member per day)
    clips: true, clipDaily: 3, clipMaxMB: 10, clipCooldownMinutes: 10, // gameplay clip feedback in the AI channel
    draw: true, drawDaily: 3, // image generation (needs a Gemini key with image quota)
    guildDaily: 80, // all media AI calls of the server per day
    tournamentImages: true, // local poster + champion card (no AI quota)
    visionModel: null, imageModel: null,
    panelChannelId: null, panelMessageId: null,
  },
  airank: { // AI rank requests (systems/airank.js): member tells the AI their rank → staff approve/reject/edit. Dashboard page "AI Settings".
    enabled: true,
    staffChannel: null, // null = mod-log / logs channel
    userDaily: 5, cooldownSeconds: 30, // per member
    proofPrecheck: true, // advisory AI check of an attached proof image (never approves)
    model: null,
  },
  fnstats: { // Fortnite career stats screenshots → AI reads them, code scores them, server leaderboard (systems/fnstats.js). Dashboard page "AI Settings".
    enabled: true,
    inAiChannel: true, // accept screenshots in the AI channel (🤖・اسأل-البوت)
    channels: [], // optional extra stats channels
    staffChannel: null, // null = AI-mod report / mod-log channel
    minMatches: 20, // fewer matches → rated but not ranked
    requireReview: false, // true = every submission waits for staff approval
    userDaily: 5, // submissions per member per day
    keep: 'best', // 'best' = the member's highest score counts, 'latest' = the newest approved one
    minConfidence: 0.75, // below → staff review
    checkEpicName: true, // flag when the name on the card differs from the member's linked Fortnite account
    panelChannelId: null, panelMessageId: null,
    weekly: false, weeklyChannel: null, lastWeekly: null, // optional weekly top-10 post (off by default)
  },
  playing: { enabled: true, channelId: null, messageId: null, manual: {}, bootstrapped: false }, // "who is playing Fortnite now" live panel
  birthdays: { enabled: true, channelId: null, roleId: null, coins: 100, timezone: 'Europe/Berlin', hour: 8 }, // birthday congrats: channel, 24h role, yearly coin gift, guild timezone + greeting hour
  freegames: { enabled: true, channelId: null, pingRoleId: null, epic: true, gamerpower: true, stores: [], maxPerPoll: 3 }, // free game alerts (stores [] = default list)
  fnpack: { // Fortnite pack: item shop, weekly leaderboard, season countdown, kill races
    channelId: null, // where the shop / weekly / season posts go (the Fortnite channel)
    shop: { enabled: true, pingRoleId: null },
    weekly: { enabled: true, hour: 20, timezone: 'Europe/Berlin', rewards: [500, 300, 200, 100, 50] },
    season: { name: null, endsAt: null, reminded: false },
    killrace: { maxReward: 5000 },
  },
  socials: { tiktok: 'https://www.tiktok.com/@eln0ur_1', instagram: 'https://www.instagram.com/m_9_sta4a/' }, // social link buttons (welcome DM + DM auto-reply)
  news: { enabled: true, games: Object.fromEntries(gameRegistry.list().map((g) => [g.id, true])), pingRole: null },
  tickets: { enabled: true, categories: ['support', 'report', 'tournament', 'partnership'], maxOpen: 1, supportRoles: [], notifyStaff: true, staffChannelId: null,
    categoryRoles: {}, idleCloseHours: 0, rating: true }, // categoryRoles: { support: [roleIds] } claim-by-specialty; idleCloseHours 0 = never auto-close
  tempVoice: { enabled: true, hubChannel: null, nameTemplate: '🎮 روم {user}', defaultLimit: 0, waitingRoom: false }, // waitingRoom: locked rooms get a waiting channel
  inactive: { days: 30 },
  weeklySummary: { enabled: true, channelId: null, day: 5, hour: 18, lastWeek: null }, // Friday 18:00 server time
  raidGuard: { enabled: true, joinThreshold: 8, newAccountThreshold: 5, windowSeconds: 60, newAccountDays: 7, lockdownMinutes: 10 },
  // simple on/off systems (see src/config/modules.js)
  lfg: { enabled: true }, clans: { enabled: true }, tournaments: { enabled: true }, matches: { enabled: true },
  challenges: { enabled: true }, potw: { enabled: true }, giveaways: { enabled: true }, polls: { enabled: true },
  events: { enabled: true }, quests: { enabled: true }, minigames: { enabled: true }, reports: { enabled: true }, afk: { enabled: true }, autopin: { enabled: true }, fun: { enabled: true },
  onboarding: { enabled: true, autoSync: true, country: true, gender: true, age: true, language: true, required: false }, // «Anpassen» questions (systems/onboardingPrompts.js): all Arab countries + continents, gender, age brackets, top-20 languages; autoSync only where onboarding already enabled
  verification: { enabled: true, channelId: null, roleId: null, approval: false, staffChannelId: null, message: null }, // new-member verification button (+ optional staff approval) → role
  autoresponders: { enabled: true, rules: [] }, // [{keyword, response, exact}] keyword auto-replies (dashboard or /autoresponder)
  inviteTracker: { enabled: true, announceChannelId: null }, // who invited whom (invite-use diff on join)
  counters: { enabled: true, membersChannelId: null, botsChannelId: null, onlineChannelId: null }, // stat voice channels, renamed periodically
  sticky: { enabled: true, channelId: null, text: null, messageId: null }, // sticky message reposted at channel bottom
  achievements: { enabled: true, announceChannelId: null }, // persisted achievement unlocks (/achievements)
  starboard: { enabled: true, channelId: null, threshold: 3, emoji: '⭐' }, // ⭐-threshold hall of fame (inert until channel set)
  autoReactions: { enabled: true, rules: [] }, // [{keyword, emoji}] auto-react rules (/autoreact)
  voiceAi: { enabled: true, voice: 'Puck', language: 'ar', autoLanguage: false, personality: null, assistantName: null, greeting: null, knowledge: null, speed: 'normal', tone: 'friendly', style: 'brief', vadSensitivity: 'normal', allowInterruption: true, smartInterruption: true, adminCommands: true, teamSummon: true, allowedChannels: [], allowedRoles: [], silenceMinutes: 3, sessionMinutes: 10, dailyMinutes: 60 }, // live voice AI (/voice-ai join): Gemini Live, session+daily minute caps
  // ---- ZMN-parity systems (PR: zmn features) ----
  security: { enabled: true, windowSeconds: 60, banThreshold: 3, kickThreshold: 3, channelDeleteThreshold: 3, roleDeleteThreshold: 3,
    punishment: 'timeout', timeoutMinutes: 60, alertChannelId: null, trustedRoles: [],
    protectBotAdd: true, protectAdminGrant: true, protectVanity: true }, // Anti-Nuke: audit-log rate limits + instant guards
  joinGuard: { enabled: true, minAccountDays: 0, requireAvatar: false, quarantineRoleId: null, action: 'alert', alertChannelId: null }, // new-account/avatar gate; inert until minAccountDays/requireAvatar set (no web captcha/VPN: needs a paid service)
  staff: { enabled: true, logChannelId: null, managerRoles: [] }, // recruitment/promote/warn/terminate with a log
  applications: { enabled: true, questions: ['ليش عايز تنضم للفريق؟', 'عندك خبرة سابقة؟', 'كم ساعة تقدر تكون متواجد يومياً؟'], reviewChannelId: null, acceptRoleId: null, minScore: 0 },
  attendance: { enabled: true, logChannelId: null, staffRoles: [] }, // staff clock in/out + shift report
  reactionRoles: { enabled: true },
  adhkar: { enabled: true, channelId: null, hour: 7, timezone: 'Europe/Berlin' }, // daily dhikr/verse post (inert until channel set)
  analytics: { enabled: true }, // server health score + activity
  serverTemplates: { enabled: true }, // snapshot/restore guild structure (add-only)
  guildSite: { enabled: true, slug: null, description: null }, // public page /g/<slug> on the bot site (inert until slug set)
  roleRestore: { enabled: true, days: 30 }, // give roles back when a member rejoins within the window
  embedBuilder: { enabled: true },
  dashboardAccess: { units: {} }, // { unitId: [roleIds] } extra per-unit dashboard access (owner/admin always full)
  rates: {},          // per-guild XP/economy overrides: xpMin, xpMax, xpCooldown, voicePerMinute, messageCoins, daily, streakBonus, streakMax, weekly
  vipTiers: {},       // per-guild VIP overrides: { silver: { price, days, earnLevel, xpMultiplier, dailyBonus } }
  cooldowns: {},      // { commandName: seconds }
  permissions: {},    // { commandName: 'everyone'|'mod'|'admin'|'owner' }
  disabledCommands: [],
};

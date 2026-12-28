'use strict';
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const root = path.join(__dirname, '..', '..');

const config = {
  token: process.env.DISCORD_TOKEN || '',
  clientId: process.env.CLIENT_ID || '',
  guildId: process.env.GUILD_ID || '',
  ownerIds: (process.env.OWNER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
  defaultLanguage: process.env.DEFAULT_LANGUAGE || 'ar',
  databasePath: process.env.DATABASE_PATH || path.join(root, 'data', 'bot.sqlite'),
  backupDir: process.env.BACKUP_DIR || path.join(root, 'backups'),
  fortniteApiKey: process.env.FORTNITE_API_KEY || '',
  newsPollMinutes: Number(process.env.NEWS_POLL_MINUTES || 15),
  streamPollMinutes: Number(process.env.STREAM_POLL_MINUTES || 5),
  logLevel: process.env.LOG_LEVEL || 'info',
  // Public dashboard base URL (for /privacy + /terms links in /help and onboarding).
  // DASHBOARD_URL may be "auto" (tunnel) — then only RENDER_EXTERNAL_URL is usable here.
  dashboardUrl: (/^https:\/\//.test(process.env.DASHBOARD_URL || '') ? process.env.DASHBOARD_URL : process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, ''),

  // Default command cooldown (seconds) — can be overridden per command and per guild
  defaultCooldown: 3,

  // XP / levels
  xp: { min: 15, max: 25, cooldownSeconds: 60, voicePerMinute: 2 },

  // Economy
  economy: {
    currency: '🪙',
    dailyAmount: 150,
    dailyStreakBonus: 25,
    dailyStreakMax: 10,
    weeklyAmount: 700,
    monthlyAmount: 3000,
    messageCoins: 1,
  },

  // VIP tiers: purchasable with coins or earned by level
  vipTiers: {
    silver: { price: 5000, days: 30, earnLevel: 20, xpMultiplier: 1.25, dailyBonus: 50, emoji: '🥈' },
    gold: { price: 12000, days: 30, earnLevel: 40, xpMultiplier: 1.5, dailyBonus: 120, emoji: '🥇' },
    diamond: { price: 30000, days: 30, earnLevel: 70, xpMultiplier: 2, dailyBonus: 300, emoji: '💎' },
  },

  // Light / dark embed themes (feature 42)
  themes: {
    dark: { primary: 0x5865f2, success: 0x2ecc71, error: 0xe74c3c, warning: 0xf1c40f, info: 0x2b2d31, footerIcon: '🌙' },
    light: { primary: 0x7289da, success: 0x57f287, error: 0xed4245, warning: 0xfee75c, info: 0xf2f3f5, footerIcon: '☀️' },
  },
};

module.exports = config;

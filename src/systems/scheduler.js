'use strict';
const config = require('../config');
const settings = require('../db/repositories/settings');
const repo = require('../db/repositories');
const logger = require('../utils/logger');

const timers = [];
const running = new Set();

/** Run a job safely, never overlapping with itself. */
function every(name, ms, fn, runNow = false) {
  const wrapped = async () => {
    if (running.has(name)) return;
    running.add(name);
    try { await fn(); } catch (e) { logger.error(`[scheduler:${name}]`, e); } finally { running.delete(name); }
  };
  timers.push(setInterval(wrapped, ms));
  if (runNow) timers.push(setTimeout(wrapped, 5_000));
}

function start(client) {
  const giveaways = require('./giveaways');
  const polls = require('./polls');
  const potw = require('./potw');
  const events = require('./events');
  const lfg = require('./lfg');
  const news = require('./news');
  const leveling = require('./leveling');
  const challenges = require('./challenges');
  const tempVoice = require('./tempVoice');

  every('timed', 30_000, async () => {
    for (const g of repo.giveaways.due()) await giveaways.end(client, g.id);
    for (const p of repo.polls.due()) await polls.end(client, p.id);
    for (const p of repo.potw.due()) await potw.close(client, p.id);
    for (const ev of repo.events.dueOpen()) await events.setStatus(client, ev, 'open');
    for (const ev of repo.events.dueClose()) await events.setStatus(client, ev, 'closed');
    for (const a of repo.moderation.dueActions()) {
      repo.moderation.doneAction(a.id);
      const guild = client.guilds.cache.get(a.guild_id);
      if (!guild) continue;
      if (a.action === 'unban') await guild.members.unban(a.user_id, 'Temp ban expired').catch(() => {});
      if (a.action === 'unmute') {
        const roleId = settings.get(guild.id).roles.muted;
        const m = await guild.members.fetch(a.user_id).catch(() => null);
        if (m && roleId) { await m.roles.remove(roleId, 'Temp mute expired').catch(() => {}); await m.voice?.setMute(false).catch(() => {}); }
      }
    }
    for (const post of repo.lfg.expired()) { const guild = client.guilds.cache.get(post.guild_id); if (guild) await lfg.close(guild, post, 'closed'); else repo.lfg.update(post.id, { status: 'closed' }); }
  }, true);

  // Voice activity: XP + stats + challenge progress (features 16, 20, 45)
  every('voice', 60_000, async () => {
    for (const guild of client.guilds.cache.values()) {
      if (!settings.get(guild.id).leveling.enabled) continue;
      for (const state of guild.voiceStates.cache.values()) {
        if (!state.channelId || !state.member || state.member.user.bot) continue;
        if (state.channelId === guild.afkChannelId || state.selfDeaf || state.serverDeaf) continue;
        const humans = state.channel?.members.filter((m) => !m.user.bot).size || 0;
        if (humans < 2) continue;
        repo.members.touchActivity(guild.id, state.id, { voiceMinutes: 1 });
        challenges.track(guild.id, state.id, 'voice', 1);
        await leveling.addXp(state.member, require('./rates').xp(guild.id).voicePerMinute * (settings.get(guild.id).leveling.voiceMultiplier ?? 1));
      }
    }
  });

  every('counters', 10 * 60_000, () => require('./ori').tickCounters(client), true); // stat channels (rename only on change)
  every('adhkar', 10 * 60_000, () => require('./communityPlus').tickAdhkar(client), true); // daily dhikr (once per guild per day)
  every('ticketIdle', 30 * 60_000, () => require('./tickets').closeIdleTickets(client)); // auto-close idle tickets when configured
  every('news', Math.max(5, config.newsPollMinutes) * 60_000, () => news.poll(client), true);
  // Live-stream / upload alerts (YouTube RSS + optional Twitch Helix)
  every('streams', Math.max(2, config.streamPollMinutes) * 60_000, () => require('./streams').poll(client), true);

  // Birthdays: congrats + 24h role + coin gift (guild timezone), expiring roles
  every('birthdays', 10 * 60_000, () => require('./birthdays').tick(client), true);
  // Free games: Epic Games Store API + GamerPower giveaways
  every('freegames', 30 * 60_000, () => require('./freegames').poll(client), true);


  // Fortnite pack: item shop (right after the 00:00 UTC reset) + wishlist DMs, weekly leaderboard (Sundays), season reminder
  every('fnshop', 10 * 60_000, () => require('./fnshop').poll(client), true);
  every('fnweekly', 30 * 60_000, () => require('./fnweekly').tick(client));
  every('fnstats', 30 * 60_000, () => require('./fnstats').tick(client)); // optional weekly top-10 of rated stats screenshots (off by default)
  every('fnseason', 30 * 60_000, () => require('./fnseason').tick(client), true);
  // 'Who is playing Fortnite now' live panel: edits only when the player list changed
  every('fnplaying', 90_000, () => require('./fnplaying').tick(client), true);

  every('expiry', 10 * 60_000, async () => {
    for (const row of repo.members.expiredVip()) {
      repo.members.update(row.guild_id, row.user_id, { vip_tier: null, vip_expires: null, vip_source: null });
      const guild = client.guilds.cache.get(row.guild_id);
      const roleId = guild && settings.get(guild.id).roles.vip;
      if (roleId) { const m = await guild.members.fetch(row.user_id).catch(() => null); await m?.roles.remove(roleId).catch(() => {}); }
    }
    for (const inv of repo.economy.expiredInventory()) {
      repo.economy.deactivate(inv.id);
      const guild = client.guilds.cache.get(inv.guild_id);
      if (guild && inv.role_id) { const m = await guild.members.fetch(inv.user_id).catch(() => null); await m?.roles.remove(inv.role_id).catch(() => {}); }
    }
    await tempVoice.sweep(client);
  }, true);

  // Inactive members: auto-assign the "inactive" role if configured (feature 29)
  every('inactive', 6 * 3600_000, async () => {
    for (const guild of client.guilds.cache.values()) {
      const s = settings.get(guild.id);
      if (!s.roles.inactive) continue;
      const since = Date.now() - s.inactive.days * 864e5;
      const inactive = new Set(repo.members.inactiveSince(guild.id, since).map((r) => r.user_id));
      const role = guild.roles.cache.get(s.roles.inactive);
      if (!role) continue;
      for (const m of role.members.values()) if (!inactive.has(m.id)) await m.roles.remove(role).catch(() => {});
      for (const id of [...inactive].slice(0, 200)) { const m = guild.members.cache.get(id); if (m && !m.user.bot && !m.roles.cache.has(role.id)) await m.roles.add(role).catch(() => {}); }
    }
  });
  // Automatic guild backups: check every 6h (and shortly after start, so a
  // restart after downtime catches up); a backup is taken only when the
  // newest automatic one is at least 24h old. Stored in the database, so
  // they survive Render disk wipes; manual backups are never pruned.
  every('autobackup', 6 * 3600_000, async () => {
    for (const guild of client.guilds.cache.values()) {
      const r = repo.backup.autoBackupIfDue(guild.id);
      if (r.created) logger.info(`[autobackup] ${guild.id} -> ${r.file}`);
    }
  }, true);

  // Weekly server summary (hourly check, posts once per configured week)
  every('weeklySummary', 3600_000, () => require('./weeklySummary').tick(client));
  // Anti-raid lockdown expiry
  every('raidGuard', 60_000, () => require('./raidGuard').tick(client));
  // AI admin assistant: morning report, weekly health, reminders, scheduled posts
  every('aiadmin', 60_000, () => require('./aiadminServer').tick(client));
  // Anpassen questions: hourly idempotent retry, so granting Manage Server
  // (or fixing onboarding) replaces the old questions without a restart.
  // «غرفة-الفريق»: hourly idempotent retry, so fixing Manage Channels
  // creates the room without a restart (creation failure alerts staff).
  every('aiTeamRoom', 3600_000, async () => {
    for (const guild of client.guilds.cache.values()) {
      await require('./ai/teamRoom').ensureChannel(guild, client.user.id)
        .catch((e) => logger.warn('[ai-team-room] hourly ensure failed for ' + guild.id + ': ' + e.message));
    }
  });
  every('anpassen', 3600_000, async () => {
    for (const guild of client.guilds.cache.values()) {
      await require('./onboardingPrompts').sync(guild)
        .catch((e) => logger.warn('[anpassen] hourly sync failed for ' + guild.id + ': ' + e.message));
    }
  });

  logger.info('[scheduler] started');
}

function stop() { for (const t of timers) { clearInterval(t); clearTimeout(t); } timers.length = 0; }

module.exports = { start, stop, every };

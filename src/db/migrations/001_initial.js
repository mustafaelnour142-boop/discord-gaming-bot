'use strict';
module.exports = {
  version: 1,
  name: 'initial schema',
  up: `
CREATE TABLE IF NOT EXISTS guild_settings (guild_id TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '{}', updated_at INTEGER);
CREATE TABLE IF NOT EXISTS custom_messages (guild_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (guild_id, key));

CREATE TABLE IF NOT EXISTS members (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
  xp INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 0, coins INTEGER NOT NULL DEFAULT 0,
  messages INTEGER NOT NULL DEFAULT 0, voice_minutes INTEGER NOT NULL DEFAULT 0,
  last_active INTEGER, last_xp_at INTEGER,
  daily_last INTEGER, daily_streak INTEGER NOT NULL DEFAULT 0, weekly_last INTEGER,
  afk_reason TEXT, afk_since INTEGER,
  vip_tier TEXT, vip_expires INTEGER, vip_source TEXT,
  xp_boost_until INTEGER,
  wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_xp ON members (guild_id, xp DESC);

CREATE TABLE IF NOT EXISTS game_links (guild_id TEXT, user_id TEXT, game TEXT, account TEXT, rank TEXT, platform TEXT, linked_at INTEGER, PRIMARY KEY (guild_id, user_id, game));

CREATE TABLE IF NOT EXISTS warns (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, user_id TEXT, mod_id TEXT, reason TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_warns ON warns (guild_id, user_id);
CREATE TABLE IF NOT EXISTS mod_cases (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, action TEXT, user_id TEXT, mod_id TEXT, reason TEXT, duration INTEGER, created_at INTEGER);

CREATE TABLE IF NOT EXISTS tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, channel_id TEXT, user_id TEXT, category TEXT, subject TEXT, claimed_by TEXT, status TEXT DEFAULT 'open', created_at INTEGER, closed_at INTEGER, closed_by TEXT);

CREATE TABLE IF NOT EXISTS level_roles (guild_id TEXT, level INTEGER, role_id TEXT, PRIMARY KEY (guild_id, level));

CREATE TABLE IF NOT EXISTS shop_items (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, name TEXT, description TEXT, type TEXT, price INTEGER, role_id TEXT, color TEXT, duration_days INTEGER, stock INTEGER, data TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS inventory (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, user_id TEXT, item_id INTEGER, acquired_at INTEGER, expires_at INTEGER, active INTEGER DEFAULT 1);

CREATE TABLE IF NOT EXISTS clans (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, name TEXT, tag TEXT, game TEXT, leader_id TEXT, role_id TEXT, text_channel_id TEXT, voice_channel_id TEXT, points INTEGER DEFAULT 1000, wins INTEGER DEFAULT 0, losses INTEGER DEFAULT 0, description TEXT, created_at INTEGER, UNIQUE (guild_id, name));
CREATE TABLE IF NOT EXISTS clan_members (clan_id INTEGER, guild_id TEXT, user_id TEXT, role TEXT DEFAULT 'member', joined_at INTEGER, PRIMARY KEY (clan_id, user_id));
CREATE TABLE IF NOT EXISTS clan_invites (clan_id INTEGER, user_id TEXT, invited_by TEXT, created_at INTEGER, PRIMARY KEY (clan_id, user_id));
CREATE TABLE IF NOT EXISTS clan_wars (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, clan_a INTEGER, clan_b INTEGER, game TEXT, format TEXT, scheduled_at INTEGER, status TEXT DEFAULT 'pending', score_a INTEGER, score_b INTEGER, winner INTEGER, created_by TEXT, created_at INTEGER);

CREATE TABLE IF NOT EXISTS tournaments (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, name TEXT, game TEXT, max_players INTEGER, prize TEXT, status TEXT DEFAULT 'registration', channel_id TEXT, message_id TEXT, created_by TEXT, created_at INTEGER, starts_at INTEGER, winner_id TEXT, rules TEXT);
CREATE TABLE IF NOT EXISTS tournament_participants (tournament_id INTEGER, user_id TEXT, seed INTEGER, joined_at INTEGER, PRIMARY KEY (tournament_id, user_id));
CREATE TABLE IF NOT EXISTS tournament_matches (id INTEGER PRIMARY KEY AUTOINCREMENT, tournament_id INTEGER, round INTEGER, position INTEGER, p1 TEXT, p2 TEXT, score1 INTEGER, score2 INTEGER, winner TEXT, status TEXT DEFAULT 'pending');

CREATE TABLE IF NOT EXISTS matches (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, game TEXT, type TEXT, p1 TEXT, p2 TEXT, score1 INTEGER, score2 INTEGER, winner TEXT, ref_id INTEGER, status TEXT DEFAULT 'confirmed', created_by TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_matches ON matches (guild_id, p1, p2);

CREATE TABLE IF NOT EXISTS lfg_posts (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, channel_id TEXT, message_id TEXT, author_id TEXT, game TEXT, mode TEXT, rank TEXT, slots INTEGER, members TEXT, note TEXT, mic INTEGER, start_at INTEGER, status TEXT DEFAULT 'open', voice_channel_id TEXT, created_at INTEGER, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS availability (guild_id TEXT, user_id TEXT, game TEXT, mode TEXT, rank TEXT, from_hour INTEGER, to_hour INTEGER, note TEXT, updated_at INTEGER, PRIMARY KEY (guild_id, user_id, game));

CREATE TABLE IF NOT EXISTS custom_challenges (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, game TEXT, period TEXT, title TEXT, kind TEXT, target INTEGER, reward INTEGER, active INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS challenge_progress (guild_id TEXT, user_id TEXT, period_key TEXT, challenge_key TEXT, progress INTEGER DEFAULT 0, status TEXT DEFAULT 'active', proof TEXT, updated_at INTEGER, PRIMARY KEY (guild_id, user_id, period_key, challenge_key));

CREATE TABLE IF NOT EXISTS potw (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, week_key TEXT, status TEXT DEFAULT 'open', candidates TEXT, channel_id TEXT, message_id TEXT, ends_at INTEGER, winner_id TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS potw_votes (potw_id INTEGER, voter_id TEXT, candidate_id TEXT, PRIMARY KEY (potw_id, voter_id));
CREATE TABLE IF NOT EXISTS potw_nominations (guild_id TEXT, week_key TEXT, nominee_id TEXT, nominator_id TEXT, reason TEXT, PRIMARY KEY (guild_id, week_key, nominator_id));

CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, reporter_id TEXT, target_id TEXT, reason TEXT, evidence TEXT, status TEXT DEFAULT 'pending', handled_by TEXT, channel_id TEXT, message_id TEXT, created_at INTEGER, handled_at INTEGER);

CREATE TABLE IF NOT EXISTS giveaways (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, channel_id TEXT, message_id TEXT, prize TEXT, winners INTEGER, ends_at INTEGER, host_id TEXT, required_role TEXT, min_level INTEGER, ended INTEGER DEFAULT 0, winner_ids TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS giveaway_entries (giveaway_id INTEGER, user_id TEXT, PRIMARY KEY (giveaway_id, user_id));

CREATE TABLE IF NOT EXISTS polls (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, channel_id TEXT, message_id TEXT, question TEXT, options TEXT, multiple INTEGER DEFAULT 0, anonymous INTEGER DEFAULT 0, role_id TEXT, ends_at INTEGER, ended INTEGER DEFAULT 0, author_id TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS poll_votes (poll_id INTEGER, user_id TEXT, option_idx INTEGER, PRIMARY KEY (poll_id, user_id, option_idx));

CREATE TABLE IF NOT EXISTS autopin_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, channel_id TEXT, type TEXT, value TEXT, created_by TEXT, created_at INTEGER);

CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, name TEXT, game TEXT, description TEXT, channel_id TEXT, message_id TEXT, starts_at INTEGER, ends_at INTEGER, status TEXT DEFAULT 'scheduled', created_by TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS event_participants (event_id INTEGER, user_id TEXT, PRIMARY KEY (event_id, user_id));

CREATE TABLE IF NOT EXISTS temp_voice (channel_id TEXT PRIMARY KEY, guild_id TEXT, owner_id TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS news_seen (source_key TEXT, item_id TEXT, seen_at INTEGER, PRIMARY KEY (source_key, item_id));
CREATE TABLE IF NOT EXISTS command_stats (guild_id TEXT, command TEXT, uses INTEGER DEFAULT 0, PRIMARY KEY (guild_id, command));
CREATE TABLE IF NOT EXISTS game_activity (guild_id TEXT, game TEXT, kind TEXT, day TEXT, count INTEGER DEFAULT 0, PRIMARY KEY (guild_id, game, kind, day));
CREATE TABLE IF NOT EXISTS activity_daily (guild_id TEXT, user_id TEXT, day TEXT, messages INTEGER DEFAULT 0, voice_minutes INTEGER DEFAULT 0, PRIMARY KEY (guild_id, user_id, day));
CREATE TABLE IF NOT EXISTS backups (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, file TEXT, created_by TEXT, created_at INTEGER);
`,
};

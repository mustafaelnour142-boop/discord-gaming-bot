'use strict';
// Ori-parity features: verification requests, invite tracking, achievements.
module.exports={version:17,name:'ori parity features',up:`
CREATE TABLE IF NOT EXISTS verification_requests(id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,user_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',handled_by TEXT,created_at INTEGER NOT NULL,handled_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_verify_pending ON verification_requests(guild_id,user_id,status);
CREATE TABLE IF NOT EXISTS invite_joins(id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,user_id TEXT NOT NULL,inviter_id TEXT,invite_code TEXT,joined_at INTEGER NOT NULL,left_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_invite_joins ON invite_joins(guild_id,inviter_id);
CREATE TABLE IF NOT EXISTS member_achievements(guild_id TEXT NOT NULL,user_id TEXT NOT NULL,achievement_id TEXT NOT NULL,unlocked_at INTEGER NOT NULL,PRIMARY KEY(guild_id,user_id,achievement_id));`};

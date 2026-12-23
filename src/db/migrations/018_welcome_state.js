'use strict';
// Welcome-card state: returning-member detection + first-message reaction.
module.exports = { version: 18, name: 'welcome state', up: `
CREATE TABLE IF NOT EXISTS welcome_state(guild_id TEXT NOT NULL,user_id TEXT NOT NULL,joins INTEGER NOT NULL DEFAULT 0,pending_first_msg INTEGER NOT NULL DEFAULT 0,first_join_at INTEGER,last_join_at INTEGER,PRIMARY KEY(guild_id,user_id));` };

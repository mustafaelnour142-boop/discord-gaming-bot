'use strict';
// Fortnite voting panel candidates. Additive only: one new table.
//  - fortnite_players: staff-managed candidate overrides on top of the Fortnite game role.
//    mode 'include' = always a candidate, 'exclude' = never a candidate (even with the game role).
module.exports = {
  version: 10,
  name: 'fortnite_players (voting panel candidates)',
  up: `CREATE TABLE IF NOT EXISTS fortnite_players (
         guild_id TEXT NOT NULL, user_id TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('include','exclude')),
         added_by TEXT, added_at INTEGER NOT NULL,
         PRIMARY KEY (guild_id, user_id));`,
};

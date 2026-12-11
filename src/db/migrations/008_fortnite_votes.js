'use strict';
// Fortnite server voting (/fnvote). Additive only: one new table.
//  - fortnite_votes: one vote per voter per category ('aim' | 'edit'); re-voting overwrites the previous target.
module.exports = {
  version: 8,
  name: 'fortnite_votes (/fnvote)',
  up: `CREATE TABLE IF NOT EXISTS fortnite_votes (
         guild_id TEXT NOT NULL, voter_id TEXT NOT NULL, category TEXT NOT NULL CHECK (category IN ('aim','edit')),
         target_id TEXT NOT NULL, updated_at INTEGER NOT NULL,
         PRIMARY KEY (guild_id, voter_id, category));
       CREATE INDEX IF NOT EXISTS idx_fortnite_votes_target ON fortnite_votes (guild_id, category, target_id);`,
};

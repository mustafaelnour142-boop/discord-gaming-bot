'use strict';
const { one, all, run, now } = require('./_base');
module.exports = {
  // directory
  upsertListing: (g, f) => run(`INSERT INTO server_directory (guild_id,name,description,category,language,invite,icon,members,listed,updated_at)
    VALUES (?,?,?,?,?,?,?,?,1,?) ON CONFLICT(guild_id) DO UPDATE SET name=excluded.name,description=excluded.description,
    category=excluded.category,language=excluded.language,invite=excluded.invite,icon=excluded.icon,members=excluded.members,listed=1,updated_at=excluded.updated_at`,
    g, f.name, f.description || null, f.category || null, f.language || null, f.invite || null, f.icon || null, f.members || 0, now()),
  unlist: (g) => run('UPDATE server_directory SET listed=0 WHERE guild_id=?', g).changes,
  listing: (g) => one('SELECT * FROM server_directory WHERE guild_id=?', g),
  listings: (limit = 100) => all('SELECT * FROM server_directory WHERE listed=1 ORDER BY bump_last DESC, votes DESC LIMIT ?', limit),
  bump: (g, ts) => run('UPDATE server_directory SET bumps=bumps+1, bump_last=? WHERE guild_id=?', ts, g).changes,
  vote: (g, u, ts) => {
    const r = run('INSERT OR IGNORE INTO directory_votes (guild_id,user_id,voted_at) VALUES (?,?,?)', g, u, ts);
    if (r.changes) run('UPDATE server_directory SET votes=votes+1 WHERE guild_id=?', g);
    return r.changes === 1;
  },
  lastVote: (g, u) => one('SELECT voted_at FROM directory_votes WHERE guild_id=? AND user_id=?', g, u)?.voted_at || null,
  setVoteTime: (g, u, ts) => run('UPDATE directory_votes SET voted_at=? WHERE guild_id=? AND user_id=?', ts, g, u),
  // reputation
  repOf: (g, u) => one('SELECT rep FROM reputation WHERE guild_id=? AND user_id=?', g, u)?.rep || 0,
  giveRep: (g, from, to, day) => {
    const r = run('INSERT OR IGNORE INTO rep_gives (guild_id,from_id,to_id,day) VALUES (?,?,?,?)', g, from, to, day);
    if (r.changes) run('INSERT INTO reputation (guild_id,user_id,rep) VALUES (?,?,1) ON CONFLICT(guild_id,user_id) DO UPDATE SET rep=rep+1', g, to);
    return r.changes === 1;
  },
  repGivenToday: (g, from, day) => one('SELECT COUNT(*) AS n FROM rep_gives WHERE guild_id=? AND from_id=? AND day=?', g, from, day).n,
  repTop: (g, limit = 10) => all('SELECT * FROM reputation WHERE guild_id=? AND rep>0 ORDER BY rep DESC LIMIT ?', g, limit),
  // battles
  addCard: (g, u, card) => run('INSERT INTO battle_cards (guild_id,user_id,card_id,copies) VALUES (?,?,?,1) ON CONFLICT(guild_id,user_id,card_id) DO UPDATE SET copies=copies+1', g, u, card),
  cards: (g, u) => all('SELECT * FROM battle_cards WHERE guild_id=? AND user_id=?', g, u),
  battleProfile: (g, u) => {
    run('INSERT OR IGNORE INTO battle_profiles (guild_id,user_id) VALUES (?,?)', g, u);
    return one('SELECT * FROM battle_profiles WHERE guild_id=? AND user_id=?', g, u);
  },
  battleUpdate: (g, u, f) => {
    const keys = Object.keys(f);
    run(`UPDATE battle_profiles SET ${keys.map((k) => `${k}=@${k}`).join(',')} WHERE guild_id=@g AND user_id=@u`, { ...f, g, u });
  },
  // backgrounds / codes
  ownBackground: (g, u, bg) => run('INSERT OR IGNORE INTO backgrounds_owned (guild_id,user_id,bg_id) VALUES (?,?,?)', g, u, bg).changes === 1,
  backgrounds: (g, u) => all('SELECT bg_id FROM backgrounds_owned WHERE guild_id=? AND user_id=?', g, u).map((r) => r.bg_id),
  createCode: (g, code, coins, uses, by) => run('INSERT INTO redeem_codes (guild_id,code,coins,uses_left,created_by,created_at) VALUES (?,?,?,?,?,?)', g, code, coins, uses, by, now()),
  code: (g, code) => one('SELECT * FROM redeem_codes WHERE guild_id=? AND code=?', g, code),
  redeem: (g, code, u) => {
    const used = run('INSERT OR IGNORE INTO redeem_uses (guild_id,code,user_id) VALUES (?,?,?)', g, code, u);
    if (!used.changes) return false;
    const dec = run('UPDATE redeem_codes SET uses_left=uses_left-1 WHERE guild_id=? AND code=? AND uses_left>0', g, code);
    if (!dec.changes) { run('DELETE FROM redeem_uses WHERE guild_id=? AND code=? AND user_id=?', g, code, u); return false; }
    return true;
  },
  // tags
  addTag: (g, name, content, category, by) => run('INSERT INTO tags (guild_id,name,content,category,created_by) VALUES (?,?,?,?,?) ON CONFLICT(guild_id,name) DO UPDATE SET content=excluded.content,category=excluded.category', g, name, content, category || null, by),
  tag: (g, name) => one('SELECT * FROM tags WHERE guild_id=? AND name=?', g, name),
  useTag: (g, name) => run('UPDATE tags SET uses=uses+1 WHERE guild_id=? AND name=?', g, name),
  removeTag: (g, name) => run('DELETE FROM tags WHERE guild_id=? AND name=?', g, name).changes,
  tags: (g, q = '') => all('SELECT * FROM tags WHERE guild_id=? AND (name LIKE ? OR category LIKE ?) ORDER BY uses DESC, name LIMIT 50', g, `%${q}%`, `%${q}%`),
  tagCount: (g) => one('SELECT COUNT(*) AS n FROM tags WHERE guild_id=?', g).n,
};

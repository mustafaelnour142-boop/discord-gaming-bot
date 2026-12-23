'use strict';
const {one,all,run,now}=require('./_base');
module.exports={
 verifyPending:(g,u)=>one("SELECT * FROM verification_requests WHERE guild_id=? AND user_id=? AND status='pending' ORDER BY id DESC",g,u),
 verifyCreate:(g,u)=>{const p=one("SELECT * FROM verification_requests WHERE guild_id=? AND user_id=? AND status='pending'",g,u);if(p)return p;const r=run("INSERT INTO verification_requests(guild_id,user_id,created_at) VALUES(?,?,?)",g,u,now());return one('SELECT * FROM verification_requests WHERE id=?',r.lastInsertRowid);},
 verifyGet:(id)=>one('SELECT * FROM verification_requests WHERE id=?',id),
 verifyDecide:(id,status,by)=>run("UPDATE verification_requests SET status=?,handled_by=?,handled_at=? WHERE id=? AND status='pending'",status,by,now(),id).changes,
 inviteJoin:(g,u,inv,code)=>run('INSERT INTO invite_joins(guild_id,user_id,inviter_id,invite_code,joined_at) VALUES(?,?,?,?,?)',g,u,inv,code,now()),
 inviteLeave:(g,u)=>run('UPDATE invite_joins SET left_at=? WHERE id=(SELECT MAX(id) FROM invite_joins WHERE guild_id=? AND user_id=? AND left_at IS NULL)',now(),g,u),
 inviteStats:(g,u)=>one('SELECT COUNT(*) total, SUM(CASE WHEN left_at IS NULL THEN 1 ELSE 0 END) active FROM invite_joins WHERE guild_id=? AND inviter_id=?',g,u),
 inviteTop:(g,n=10)=>all('SELECT inviter_id,COUNT(*) total,SUM(CASE WHEN left_at IS NULL THEN 1 ELSE 0 END) active FROM invite_joins WHERE guild_id=? AND inviter_id IS NOT NULL GROUP BY inviter_id ORDER BY total DESC LIMIT ?',g,n),
 invitedBy:(g,u)=>one('SELECT * FROM invite_joins WHERE guild_id=? AND user_id=? ORDER BY id DESC',g,u),
 achUnlock:(g,u,id)=>run('INSERT OR IGNORE INTO member_achievements(guild_id,user_id,achievement_id,unlocked_at) VALUES(?,?,?,?)',g,u,id,now()).changes,
 achList:(g,u)=>all('SELECT * FROM member_achievements WHERE guild_id=? AND user_id=? ORDER BY unlocked_at',g,u),
};

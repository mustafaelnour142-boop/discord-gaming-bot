'use strict';
// Ticket assistant state («مساعد الإدارة» inside tickets): how many times the
// assistant replied, the highest severity already pinged to staff (so a
// restart never re-pings the same level), whether a human staff member took
// over (assistant stands down), and the last reply time (cooldown bound).
module.exports = { version: 19, name: 'ticket assistant state', up: `
ALTER TABLE tickets ADD COLUMN ai_replies INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN ai_escalated_severity TEXT;
ALTER TABLE tickets ADD COLUMN ai_escalated_at INTEGER;
ALTER TABLE tickets ADD COLUMN ai_staff_joined INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN ai_last_reply_at INTEGER;` };

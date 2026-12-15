'use strict';
/** Usage accounting helpers (daily counters live in ai_usage; this module only computes keys and wraps the repo safely). */
const repo = () => { try { return require('../../db/repositories').ai; } catch { return null; } };

/** Day key in Berlin time (same as the daily caps). */
function day(now = Date.now(), tz = 'Europe/Berlin') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}
function bump(guildId, delta) { try { repo()?.usage.bump(guildId, day(), delta); } catch { /* never break answering */ } }
function searchesToday(guildId) { try { return repo()?.usage.get(guildId, day())?.searches || 0; } catch { return 0; } }
function error(guildId, source, message) { try { repo()?.errors.add(guildId, source, require('./guard').redact(message)); } catch { /* ignore */ } }

module.exports = { day, bump, searchesToday, error };

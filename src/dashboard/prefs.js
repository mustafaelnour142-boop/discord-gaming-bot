'use strict';
/**
 * Personal dashboard preferences (theme, language, …) stored per Discord user. Only whitelisted keys with
 * validated values are kept — anything else is dropped — so the stored JSON stays small and harmless.
 */
const PAGES = ['overview', 'general', 'systems', 'channels', 'messages', 'welcome', 'gameroles', 'tempvoice', 'activities', 'moderation', 'tickets', 'logs', 'leveling', 'economy', 'vip', 'news', 'backups'];
const NAV_GROUPS = ['dashboard', 'setup', 'community', 'moderation', 'engagement', 'content', 'data'];
const SPEC = {
  theme: (v) => ['dark', 'light', 'system'].includes(v),
  accent: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
  lang: (v) => ['ar', 'en', 'de'].includes(v),
  defaultPage: (v) => PAGES.includes(v),
  navClosed: (v) => Array.isArray(v) && v.length <= NAV_GROUPS.length && v.every((x) => NAV_GROUPS.includes(x)),
  updatedAt: (v) => Number.isSafeInteger(v) && v >= 0,
  bio: (v) => typeof v === 'string' && v.length <= 280,
};
for (const k of ['toasts', 'alerts', 'saveGuard', 'rememberServer', 'compact', 'reduceMotion', 'hideIds', 'sync', 'sidebarCollapsed']) SPEC[k] = (v) => typeof v === 'boolean';

/** @returns {object|null} sanitized prefs, or null when the input is not a plain object */
function sanitizePrefs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  for (const [k, ok] of Object.entries(SPEC)) if (Object.prototype.hasOwnProperty.call(input, k) && ok(input[k])) out[k] = Array.isArray(input[k]) ? [...new Set(input[k])] : input[k];
  return out;
}
module.exports = { sanitizePrefs, PREF_KEYS: Object.keys(SPEC) };

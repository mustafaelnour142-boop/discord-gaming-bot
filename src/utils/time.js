'use strict';
const UNITS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
const AR_UNITS = { 'ث': 's', 'د': 'm', 'س': 'h', 'ي': 'd', 'أ': 'w' };

/** Parse "10m", "1h30m", "2d", "45s", "1w". Returns ms or null. */
function parseDuration(input) {
  if (!input) return null;
  const str = String(input).trim().toLowerCase().replace(/[ثدسيأ]/g, (c) => AR_UNITS[c]);
  if (/^\d+$/.test(str)) return Number(str) * UNITS.m;
  const re = /(\d+(?:\.\d+)?)\s*([smhdw])/g;
  let total = 0; let m; let matched = '';
  while ((m = re.exec(str))) { total += parseFloat(m[1]) * UNITS[m[2]]; matched += m[0]; }
  if (!total || matched.replace(/\s/g, '') !== str.replace(/\s/g, '')) return null;
  return Math.round(total);
}

/** Parse "2026-12-01 20:00", "20:00" (today/tomorrow) or a duration from now ("2h"). Returns epoch ms or null. */
function parseDateTime(input, nowTs = Date.now()) {
  if (!input) return null;
  const s = String(input).trim();
  const dur = parseDuration(s);
  if (dur && !/^\d+$/.test(s)) return nowTs + dur;
  let m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const d = new Date(nowTs); d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (d.getTime() <= nowTs) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (m) { const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0)); return isNaN(d) ? null : d.getTime(); }
  return null;
}

function formatDuration(ms) {
  const parts = []; let rest = Math.max(0, Math.floor(ms / 1000));
  for (const [label, sec] of [['ي', 86400], ['س', 3600], ['د', 60], ['ث', 1]]) { const v = Math.floor(rest / sec); if (v) { parts.push(`${v}${label}`); rest -= v * sec; } }
  return parts.join(' ') || '0ث';
}

const ts = (ms, style = 'F') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
const daysAgoKey = (n) => dayKey(new Date(Date.now() - n * 864e5));
/** ISO week key, e.g. 2026-W47 */
function weekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - y) / 864e5 + 1) / 7)).padStart(2, '0')}`;
}

module.exports = { parseDuration, parseDateTime, formatDuration, ts, dayKey, daysAgoKey, weekKey, UNITS };

'use strict';
/**
 * Optional crash/error alerts to a Discord webhook (ERROR_WEBHOOK_URL).
 * Fire-and-forget with a short timeout: alerting must never block shutdown or
 * crash the process. Deduped per kind+message and rate-limited so a crash loop
 * or gateway flap cannot spam the channel. Only the error name + first message
 * line are sent — never stack traces, tokens, or env values.
 */
const logger = require('./logger');

const DEDUPE_MS = 10 * 60_000;
const MIN_INTERVAL_MS = 30_000;
const MAX_PER_HOUR = 20;
const recent = new Map(); // dedupe key -> last sent at
let lastSentAt = 0;
let sentThisHour = [];

function sanitize(text) {
  return String(text || '')
    .replace(/https:\/\/discord(?:app)?\.com\/api\/webhooks\/\S+/gi, '[webhook]')
    .replace(/\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{20,}\b/g, '[token]')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
}

function describe(err) {
  if (!err) return '';
  if (typeof err === 'string') return sanitize(err);
  const name = err.name && err.name !== 'Error' ? `${err.name}: ` : '';
  return sanitize(name + String(err.message || err).split('\n')[0]);
}

/**
 * Send one alert. Returns true if a webhook POST was attempted.
 * opts: { fetchImpl, env, now } — injectable for tests.
 */
async function sendAlert(kind, err, opts = {}) {
  const url = (opts.env || process.env).ERROR_WEBHOOK_URL;
  if (!url) return false;
  const now = opts.now ?? Date.now();
  const detail = describe(err);
  const key = `${kind}|${detail}`;
  if (now - (recent.get(key) || 0) < DEDUPE_MS) return false;
  if (now - lastSentAt < MIN_INTERVAL_MS) return false;
  sentThisHour = sentThisHour.filter((at) => now - at < 3_600_000);
  if (sentThisHour.length >= MAX_PER_HOUR) return false;
  recent.set(key, now);
  lastSentAt = now;
  sentThisHour.push(now);
  const content = `🚨 **Management-Bot alert** \`${sanitize(kind)}\`${detail ? `\n${detail}` : ''}\n<t:${Math.floor(now / 1000)}:f>`;
  try {
    const doFetch = opts.fetchImpl || fetch;
    const res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) logger.warn(`[alerts] webhook answered HTTP ${res.status}`);
    return true;
  } catch (e) {
    logger.warn('[alerts] webhook failed:', e.message);
    return false;
  }
}

function _reset() { recent.clear(); lastSentAt = 0; sentThisHour = []; }

module.exports = { sendAlert, describe, sanitize, _reset };

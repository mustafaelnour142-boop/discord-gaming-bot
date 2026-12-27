'use strict';
/**
 * Fortnite career stats screenshots → rating + server leaderboard (dashboard page "AI Settings" → card "تقييم إحصائيات فورتنايت").
 *
 * Flow: a member posts a Fortnite CAREER screenshot in the AI channel (🤖・اسأل-البوت) or in an optional stats channel
 *  → Gemini vision (same chain as the other media features) decides whether it is a career stats screen and reads the numbers as JSON
 *  → the numbers are validated in code (win rate ≈ wins/matches, wins ≤ top10 ≤ top25 ≤ matches, total elims ≈ avg × matches)
 *  → a TRANSPARENT score /100 is computed in code (never by the AI); the AI only adds a short fun Arabic comment
 *  → reply card (locally rendered PNG + embed): stats, score, tier, strengths/weaknesses, leaderboard position
 *  → leaderboard per member per mode (best or latest approved submission), panel with buttons (mode filter, my rank, refresh).
 * Anti-cheat: name vs linked Fortnite account, inconsistent numbers, duplicate / near-duplicate images, low AI confidence,
 *  too few readable stats → staff review with ✅ / ❌ buttons before it counts. Staff can remove entries. Every flag and decision → ai_audit.
 * Text inside images and messages is untrusted data. Nothing here bans, kicks or punishes anyone.
 */
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, AttachmentBuilder, MessageFlags } = require('discord.js');
const settings = require('../db/repositories/settings');
const logger = require('../utils/logger');
const { MODES, PICK_MODES, BENCH_BR, BENCH_RELOAD, benchmarksFor, modeLabel, norm, clean, fmt, pct, num, normMode, wantsRating, PROMPT, modeOf, parseExtraction, validate, computeScore, tierOf, strengthsWeaknesses, sha256, dhash, sameStats, hamming, normName } = require('./fnstatsCore');
const gemini = require('./ai/gemini');

const repo = () => require('../db/repositories').fnstats.entries;
const audit = (g, userId, action, args, ok = true, note = null) => { try { require('../db/repositories').ai.audit.add(g, userId, action, args, ok, note); } catch { /* audit best effort */ } };
const cfgOf = (g) => settings.get(g).fnstats || {};
const VISION_CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.6-flash'];
const downUntil = new Map();

// ---------- Gemini extraction ----------
async function generate(chain, body, { timeout = 40_000, preferred = null } = {}) {
  const order = [...new Set([preferred, ...chain].filter(Boolean))];
  const t = Date.now();
  const sorted = [...order.filter((m) => (downUntil.get(m) || 0) <= t), ...order.filter((m) => (downUntil.get(m) || 0) > t)];
  let last;
  for (const m of sorted.slice(0, 3)) {
    try { const json = await gemini.request(encodeURIComponent(m) + ':generateContent', { body, timeout }); return { json, model: m }; } catch (e) {
      last = e;
      if ([404, 429, 503, 500, 0].includes(e.status)) { downUntil.set(m, Date.now() + (e.status === 404 ? 6 * 3600_000 : e.status === 429 ? 10 * 60_000 : 60_000)); continue; }
      throw e;
    }
  }
  throw last || new Error('no model');
}
const textOf = (json) => (json?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();

/**
 * Pure: decide the mode from the model output.
 * Uses mode_label (new prompt) or mode (legacy key). Ranked comes from ranked_toggle when present.
 * A mode is only accepted if mode_confidence (when given) is ≥ 0.7 and the label is not ambiguous; otherwise 'unknown'.
 */
async function extractFromBuffer(buf, mime, { caption = '', preferred = null } = {}) {
  const hint = caption ? '\nThe member wrote next to the image (untrusted, only a hint): ' + JSON.stringify(String(caption).slice(0, 200)) : '';
  const { json, model } = await generate(VISION_CHAIN, {
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mime, data: buf.toString('base64') } }, { text: PROMPT + hint }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 700, responseMimeType: 'application/json' },
  }, { preferred });
  const ex = parseExtraction(textOf(json));
  if (!ex) throw new Error('unparseable extraction');
  return { ...ex, model };
}

// ---------- validation + scoring (pure, in code) ----------
/** Pure: consistency checks. hard = the numbers contradict each other (→ staff review). */
function linkedEpic(g, userId) {
  try { const l = require('../db/repositories').members.getLink(g, userId, 'fortnite'); return l && l.account ? String(l.account) : null; } catch { return null; }
}

// ---------- channels / staff ----------
function staffChannelId(g) {
  const s = settings.get(g);
  return cfgOf(g).staffChannel || s.aimod?.reportChannel || s.channels?.modLogs || s.channels?.logs || null;
}
function isStaff(member) { return require('./airank').isStaff(member); }
function isStatsChannel(g, channel) {
  const c = cfgOf(g);
  if (c.enabled === false) return false;
  const extra = Array.isArray(c.channels) ? c.channels : [];
  if (extra.includes(channel.id) || (channel.parentId && extra.includes(channel.parentId))) return 'stats';
  if (c.inAiChannel !== false) {
    const ai = settings.get(g).fnai?.channelId;
    if (ai && (channel.id === ai || channel.parentId === ai)) return 'ai';
  }
  return false;
}

async function download(url, max = 8 * 1024 * 1024) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error('download HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new Error('file too large');
  return buf;
}
async function reply(message, payload) {
  const p = typeof payload === 'string' ? { content: payload } : payload;
  try { return await message.reply({ ...p, allowedMentions: { parse: [], repliedUser: true } }); } catch (e) { logger.warn('[fnstats] reply failed: ' + e.message); return null; }
}
const ephemeral = (interaction, content) => (interaction.deferred || interaction.replied ? interaction.followUp({ content, flags: MessageFlags.Ephemeral }) : interaction.reply({ content, flags: MessageFlags.Ephemeral })).catch(() => {});

// ---------- leaderboard logic ----------
/** Put a counted entry on the board according to the keep policy. Returns true if it became the member's current entry. */
function placeOnBoard(g, entry) {
  const keep = cfgOf(g).keep === 'latest' ? 'latest' : 'best';
  const cur = repo().activeOf(g, entry.user_id, entry.mode);
  if (cur && cur.id === entry.id) return true;
  if (cur && keep === 'best' && Number(cur.score) >= Number(entry.score)) return false;
  if (cur) repo().update(g, cur.id, { active: 0 });
  repo().update(g, entry.id, { status: 'counted', active: 1 });
  return true;
}
function positionOf(g, userId, mode) {
  const board = repo().board(g, mode);
  const i = board.findIndex((e) => e.user_id === userId);
  return { position: i + 1, total: board.length, entry: i >= 0 ? board[i] : null };
}

// ---------- rendering ----------
async function renderCard(e, { position, total, strengths, weaknesses, pending, displayName }) {
  const { createCanvas } = require('@napi-rs/canvas');
  require('./cards'); // registers the Cairo font
  const W = 1000; const H = 600;
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const tier = tierOf(Number(e.score) || 0);
  const accent = '#' + tier.color.toString(16).padStart(6, '0');
  const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0d1b4c'); bg.addColorStop(0.6, '#15307e'); bg.addColorStop(1, '#1d3f9e');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = accent; ctx.lineWidth = 8; ctx.strokeRect(10, 10, W - 20, H - 20);
  const F = (size, w = 'bold') => w + ' ' + size + 'px Cairo, sans-serif';
  const rtl = (x, y, text, size, color = '#fff', w = 'bold') => { ctx.font = F(size, w); ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.fillStyle = color; ctx.fillText(text, x, y); };
  const ltr = (x, y, text, size, color = '#fff', w = 'bold', align = 'left') => { ctx.font = F(size, w); ctx.direction = 'ltr'; ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(text, x, y); };
  const box = (x, y, w, h) => { ctx.fillStyle = 'rgba(6, 14, 45, 0.55)'; ctx.beginPath(); ctx.roundRect(x, y, w, h, 18); ctx.fill(); };

  ltr(40, 70, 'FORTNITE STATS', 36, '#ffffff');
  ltr(42, 100, modeLabel(e.mode).toUpperCase() + (e.level != null ? '  •  LEVEL ' + e.level : ''), 20, '#9fc1ff');
  rtl(W - 40, 70, clean(e.epic_name || displayName || '').slice(0, 24), 34);
  if (displayName && normName(displayName) !== normName(e.epic_name)) rtl(W - 40, 102, 'اللاعب ' + clean(displayName).slice(0, 24), 20, '#9fc1ff', 'normal');

  const tiles = [
    [fmt(e.wins), 'Victory Royales', e.win_rate != null ? pct(e.win_rate) + ' WIN RATE' : ''],
    [fmt(e.top10), 'Top 10', e.matches && e.top10 != null ? pct((e.top10 / e.matches) * 100) : ''],
    [fmt(e.top25), 'Top 25', e.matches && e.top25 != null ? pct((e.top25 / e.matches) * 100) : ''],
    [fmt(e.matches), 'Matches Played', ''],
    [e.avg_elims != null ? Number(e.avg_elims).toFixed(1) : '—', 'Avg Eliminations', ''],
    [fmt(e.total_elims), 'Total Eliminations', ''],
  ];
  tiles.forEach(([v, label, sub], i) => {
    const col = i % 3; const row = Math.floor(i / 3);
    const x = 40 + col * 215; const y = 130 + row * 150;
    box(x, y, 200, 135);
    ltr(x + 100, y + 62, v, 44, '#ffffff', 'bold', 'center');
    ltr(x + 100, y + 95, label, 18, '#c9d8ff', 'normal', 'center');
    if (sub) ltr(x + 100, y + 120, sub, 16, '#8fb0ff', 'normal', 'center');
  });

  const sx = 690; box(sx, 130, 270, 285);
  ltr(sx + 135, 170, 'SCORE', 22, '#c9d8ff', 'normal', 'center');
  ltr(sx + 135, 255, (Math.round((Number(e.score) || 0) * 10) / 10).toFixed(1), 84, accent, 'bold', 'center');
  ltr(sx + 135, 285, '/ 100', 20, '#c9d8ff', 'normal', 'center');
  ctx.font = F(34); ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff'; ctx.fillText(tier.emoji + ' ' + tier.ar, sx + 135, 335);
  const posText = pending ? '⏳ بانتظار مراجعة الإدارة' : position ? '🏅 ترتيبك ' + position + ' من ' + total : 'غير مصنّف في الترتيب';
  ctx.font = F(20); ctx.fillStyle = pending ? '#ffd166' : '#c9d8ff'; ctx.fillText(posText, sx + 135, 385);

  box(40, 440, 920, 130);
  rtl(940, 478, '💪 نقاط القوة: ' + (strengths.length ? strengths.join('، ') : '—'), 22, '#7dffb0');
  rtl(940, 514, '📉 يحتاج تحسين: ' + (weaknesses.length ? weaknesses.join('، ') : '—'), 22, '#ffb3b3');
  if (e.comment) rtl(940, 552, '🤖 ' + clean(e.comment).slice(0, 110), 21, '#ffffff', 'normal');
  return c.toBuffer('image/png');
}

const MAIN_MODES = ['build', 'zero_build', 'reload_build', 'reload_zero_build'];
/** Sections for the panel image: one mode, or the 4 main modes + any other mode that has players. */
function panelSections(g, mode = null) {
  if (mode) return [mode];
  const present = repo().modes(g).map((m) => m.mode);
  return [...MAIN_MODES, ...present.filter((m) => !MAIN_MODES.includes(m) && MODES[m] && m !== 'unknown')];
}

const TIER_HEX = { legend: '#f1c40f', pro: '#e67e22', advanced: '#3498db', good: '#2ecc71', average: '#bdc3c7', rookie: '#95a5a6' };
/**
 * Leaderboard IMAGE (local canvas, no AI), same blue style as the reply card.
 * players: Map userId → { displayName, avatarURL } (optional). Real data only.
 */
async function renderBoard(g, mode, guildName, players = new Map(), opts = {}) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  require('./cards');
  const sections = panelSections(g, mode).map((m) => ({ mode: m, rows: repo().board(g, m).slice(0, Array.isArray(opts.members) ? 25 : 10) }));
  const W = 1100; const rowH = 74; const headH = 56; const emptyH = 58; const top = 150;
  const page = Math.max(0, opts.page | 0);
  const showAll = Array.isArray(opts.members); // per-mode pinned boards list every human member (rest = not rated in this mode)
  const allList = showAll ? allMembersList(g, opts.members, players, mode).filter((x) => !x.rated) : [];
  const pagesAll = showAll ? allMemberPages(allList.length) : 1;
  const laterPage = showAll && page > 0;
  const shownSections = laterPage ? [] : sections;
  let allH = 0;
  if (showAll) {
    const n = allList.slice(Math.min(page, pagesAll - 1) * ALL_PER_PAGE, Math.min(page, pagesAll - 1) * ALL_PER_PAGE + ALL_PER_PAGE).length;
    allH = 56 + Math.max(1, Math.ceil(n / ALL_COLS)) * 50 + 10;
  }
  const H = top + shownSections.reduce((h, s) => h + headH + (s.rows.length ? s.rows.length * rowH : emptyH) + 18, 0) + allH + 70;
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0d1b4c'); bg.addColorStop(0.6, '#15307e'); bg.addColorStop(1, '#1d3f9e');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#f1c40f'; ctx.lineWidth = 8; ctx.strokeRect(10, 10, W - 20, H - 20);
  const F = (size, w = 'bold') => w + ' ' + size + 'px Cairo, sans-serif';
  ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.font = F(44); ctx.fillStyle = '#fff'; ctx.fillText('🏆 أفضل لاعبين فورتنايت', W - 44, 80);
  ctx.font = F(22, 'normal'); ctx.fillStyle = '#9fc1ff';
  const totalPlayers = new Set(repo().board(g, mode || null).map((e) => e.user_id)).size;
  ctx.fillText((guildName ? guildName + ' • ' : '') + (mode ? 'الوضع: ' + modeLabel(mode) : 'كل الأوضاع') + ' • لاعبين في الترتيب: ' + totalPlayers, W - 44, 120);

  let y = top;
  for (const s of shownSections) {
    // section header
    ctx.fillStyle = /reload/.test(s.mode) ? 'rgba(46, 204, 113, 0.22)' : 'rgba(52, 152, 219, 0.25)';
    ctx.beginPath(); ctx.roundRect(40, y, W - 80, headH - 10, 14); ctx.fill();
    ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.font = F(28); ctx.fillStyle = '#fff';
    ctx.fillText((/reload/.test(s.mode) ? '♻️ ' : '🪂 ') + modeLabel(s.mode), 62, y + 33);
    ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.font = F(20, 'normal'); ctx.fillStyle = '#c9d8ff';
    ctx.fillText(s.rows.length ? s.rows.length + ' لاعب' : '', W - 560, y + 32);
    y += headH;
    if (!s.rows.length) {
      ctx.fillStyle = 'rgba(6, 14, 45, 0.35)'; ctx.beginPath(); ctx.roundRect(40, y, W - 80, emptyH - 10, 14); ctx.fill();
      ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.font = F(22, 'normal'); ctx.fillStyle = '#9fb3e6'; ctx.fillText('لا يوجد لاعبين بعد', W / 2, y + 32);
      y += emptyH + 18;
      continue;
    }
    for (let i = 0; i < s.rows.length; i++) {
      const e = s.rows[i];
      const p = players.get(e.user_id) || {};
      ctx.fillStyle = i < 3 ? 'rgba(241,196,15,0.16)' : 'rgba(6, 14, 45, 0.5)'; ctx.beginPath(); ctx.roundRect(40, y, W - 80, rowH - 10, 14); ctx.fill();
      // rank / medal
      ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.font = F(i < 3 ? 36 : 28); ctx.fillStyle = '#fff';
      ctx.fillText(i < 3 ? ['🥇', '🥈', '🥉'][i] : '#' + (i + 1), 90, y + 43);
      // avatar
      const ax = 150; const ay = y + 32; const ar = 24;
      let drew = false;
      if (p.avatarURL) { try { const img = await loadImage(p.avatarURL); ctx.save(); ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(img, ax - ar, ay - ar, ar * 2, ar * 2); ctx.restore(); drew = true; } catch { drew = false; } }
      if (!drew) { ctx.fillStyle = '#2c4aa8'; ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.fill(); }
      // names
      const display = clean(p.displayName || '').slice(0, 22);
      const epic = clean(e.epic_name || '').slice(0, 22);
      ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = F(26);
      ctx.fillText(display || epic || 'لاعب', 190, y + 30);
      ctx.font = F(17, 'normal'); ctx.fillStyle = '#9fc1ff';
      ctx.fillText((epic && epic !== display ? 'Epic: ' + epic + '  •  ' : '') + fmt(e.wins) + ' wins  •  ' + pct(e.win_rate) + '  •  avg ' + (e.avg_elims != null ? Number(e.avg_elims).toFixed(1) : '—') + '  •  ' + fmt(e.matches) + ' matches', 190, y + 55);
      // score + tier
      const tier = tierOf(Number(e.score) || 0);
      ctx.textAlign = 'right'; ctx.font = F(32); ctx.fillStyle = '#ffd166';
      ctx.fillText((Math.round(Number(e.score) * 10) / 10).toFixed(1), W - 150, y + 36);
      ctx.font = F(16, 'normal'); ctx.fillStyle = '#c9d8ff'; ctx.fillText('/ 100', W - 150, y + 56);
      ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.font = F(22); ctx.fillStyle = TIER_HEX[tier.key] || '#fff';
      ctx.fillText(tier.ar, W - 62, y + 42);
      y += rowH;
    }
    y += 18;
  }
  if (Array.isArray(opts.members)) y = await drawAllMembers(ctx, y, W, allList, players, page, F, loadImage, mode);
  ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.font = F(18, 'normal'); ctx.fillStyle = '#9fc1ff';
  ctx.fillText('أرسل صورة CAREER حقك في 🤖・اسأل-البوت عشان تنقيّم • التقييم من 100 بمعادلة ثابتة • يتحدث تلقائياً', W / 2, H - 32);
  return c.toBuffer('image/png');
}

const ALL_COLS = 2; const ALL_ROWS = 12; const ALL_PER_PAGE = ALL_COLS * ALL_ROWS;
/** All human members: rated first (best score across modes, or the score in `mode`), then unrated alphabetically. */
function allMembersList(g, members, players = new Map(), mode = null) {
  const best = new Map();
  for (const e of repo().board(g, mode || null)) { const cur = best.get(e.user_id); if (!cur || Number(e.score) > Number(cur.score)) best.set(e.user_id, e); }
  const coll = new Intl.Collator(['ar', 'en'], { sensitivity: 'base', numeric: true });
  const seen = new Set();
  const list = [];
  for (const m of members || []) {
    if (!m || m.bot || seen.has(m.id)) continue;
    seen.add(m.id);
    const b = best.get(m.id);
    list.push({ id: m.id, name: m.displayName || players.get(m.id)?.displayName || m.username || 'عضو', rated: !!b, score: b ? Number(b.score) || 0 : 0, mode: b ? b.mode : null });
  }
  const rated = list.filter((x) => x.rated).sort((a, b) => b.score - a.score || coll.compare(a.name, b.name));
  const unrated = list.filter((x) => !x.rated).sort((a, b) => coll.compare(a.name, b.name));
  return [...rated, ...unrated];
}
function allMemberPages(n) { return Math.max(1, Math.ceil(n / ALL_PER_PAGE)); }
async function drawAllMembers(ctx, y, W, members, players, page, F, loadImage, mode = null) {
  const list = members;
  const pages = allMemberPages(list.length);
  const pg = Math.min(Math.max(0, page | 0), pages - 1);
  const slice = list.slice(pg * ALL_PER_PAGE, pg * ALL_PER_PAGE + ALL_PER_PAGE);
  const headH = 56;
  ctx.fillStyle = 'rgba(241, 196, 15, 0.18)'; ctx.beginPath(); ctx.roundRect(40, y, W - 80, headH - 10, 14); ctx.fill();
  ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.font = F(28); ctx.fillStyle = '#fff';
  ctx.fillText('👥 باقي الأعضاء (' + list.length + ') — ' + (mode ? 'غير مقيّمين في هذا الوضع' : 'لم يرسلوا معلوماتهم'), W - 62, y + 33);
  ctx.font = F(20, 'normal'); ctx.fillStyle = '#c9d8ff'; ctx.direction = 'rtl'; ctx.textAlign = 'right';
  if (pages > 1) ctx.fillText('صفحة ' + (pg + 1) + ' / ' + pages, 300, y + 32);
  y += headH;
  const cellH = 50; const gapX = 16; const colW = (W - 80 - gapX) / ALL_COLS;
  const rows = Math.max(1, Math.ceil(slice.length / ALL_COLS));
  if (!slice.length) {
    ctx.fillStyle = 'rgba(6, 14, 45, 0.35)'; ctx.beginPath(); ctx.roundRect(40, y, W - 80, 48, 14); ctx.fill();
    ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.font = F(22, 'normal'); ctx.fillStyle = '#9fb3e6'; ctx.fillText('لا يوجد أعضاء', W / 2, y + 31);
    return y + 58;
  }
  for (let i = 0; i < slice.length; i++) {
    const m = slice[i];
    const col = i % ALL_COLS; const row = Math.floor(i / ALL_COLS);
    // RTL columns: first column on the right
    const x = W - 40 - colW - col * (colW + gapX);
    const cy = y + row * cellH;
    ctx.fillStyle = m.rated ? 'rgba(241,196,15,0.14)' : 'rgba(6, 14, 45, 0.42)';
    ctx.beginPath(); ctx.roundRect(x, cy, colW, cellH - 8, 12); ctx.fill();
    const p = players.get(m.id) || {};
    const ax = x + colW - 28; const ay = cy + 21; const ar = 16;
    let drew = false;
    if (p.avatarURL) { try { const img = await loadImage(p.avatarURL); ctx.save(); ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(img, ax - ar, ay - ar, ar * 2, ar * 2); ctx.restore(); drew = true; } catch { drew = false; } }
    if (!drew) { ctx.fillStyle = '#2c4aa8'; ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.fill(); }
    const name = clean(m.name || '').slice(0, 20) || 'عضو';
    const arabic = /[\u0600-\u06FF]/.test(name);
    ctx.fillStyle = m.rated ? '#fff' : '#d5def7'; ctx.font = F(22);
    if (arabic) { ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.fillText(name, x + colW - 52, cy + 28, colW - 230); }
    else { ctx.direction = 'ltr'; ctx.textAlign = 'right'; ctx.fillText(name, x + colW - 52, cy + 28, colW - 230); }
    ctx.direction = 'rtl'; ctx.textAlign = 'left';
    if (m.rated) {
      ctx.font = F(22); ctx.fillStyle = '#ffd166';
      ctx.fillText((Math.round(m.score * 10) / 10).toFixed(1) + ' نقطة', x + 14, cy + 28, 190);
    } else {
      ctx.font = F(18); ctx.fillStyle = '#9fb3e6';
      ctx.fillText('0 نقاط • لم يرسل معلوماته', x + 14, cy + 28, 230);
    }
  }
  return y + rows * cellH + 10;
}

function footerFormula(mode) {
  const B = benchmarksFor(mode);
  return 'معادلة ثابتة: نسبة الفوز 35 (كامل عند ' + B.winRate + '%) • معدل القتلات 30 (كامل عند ' + B.avgElims + ') • توب 10 15 (كامل عند ' + Math.round(B.top10 * 100) + '%) • الخبرة 10 • الفوزات 10' + (/reload/.test(mode || '') ? ' • معايير الريلود' : '');
}

function resultEmbed(e, { position, total, strengths, weaknesses, pending, flagsText, ranked, minMatches }) {
  const tier = tierOf(Number(e.score) || 0);
  const lines = [
    '👤 **الاسم في الصورة:** ' + (e.epic_name ? clean(e.epic_name) : '—') + ' • 🎮 **الوضع:** ' + modeLabel(e.mode) + (e.level != null ? ' • ⭐ لفل ' + e.level : ''),
    '🏆 ' + fmt(e.wins) + ' فوز (' + pct(e.win_rate) + ') • 🔝 Top 10: ' + fmt(e.top10) + ' • Top 25: ' + fmt(e.top25),
    '🎮 ' + fmt(e.matches) + ' ماتش • ☠️ معدل القتلات ' + (e.avg_elims != null ? Number(e.avg_elims).toFixed(1) : '—') + ' • المجموع ' + fmt(e.total_elims),
    '',
    '📊 **التقييم: ' + (Math.round(Number(e.score) * 10) / 10) + '/100** — ' + tier.emoji + ' ' + tier.ar,
    '💪 نقاط القوة: ' + (strengths.length ? strengths.join('، ') : '—'),
    '📉 يحتاج تحسين: ' + (weaknesses.length ? weaknesses.join('، ') : '—'),
  ];
  if (pending) lines.push('⏳ **بانتظار مراجعة الإدارة** قبل ما ينحسب في الترتيب' + (flagsText ? ' (' + flagsText + ')' : '') + '.');
  else if (!ranked) lines.push('ℹ️ أقل من ' + minMatches + ' ماتش — التقييم يطلع بس ما يدخل الترتيب.');
  else lines.push(position ? '🏅 **ترتيبك: #' + position + ' من ' + total + '** في ' + modeLabel(e.mode) : 'ℹ️ ما انحسب في الترتيب (عندك نتيجة أفضل محفوظة).');
  if (e.comment) lines.push('🤖 ' + clean(e.comment));
  return new EmbedBuilder().setColor(tier.color).setTitle('📊 تقييم إحصائيات فورتنايت').setDescription(lines.join('\n')).setFooter({ text: footerFormula(e.mode) });
}

const FLAG_AR = {
  low_confidence: 'القراءة مو مؤكدة', inconsistent: 'الأرقام مو متطابقة', name_mismatch: 'الاسم في الصورة غير اسم حسابك المربوط',
  duplicate_other: 'نفس الصورة انرسلت من عضو ثاني', unreadable: 'بعض الأرقام مو واضحة', review_required: 'المراجعة إلزامية', unknown_mode: 'الوضع مو واضح',
  api_mismatch: 'ما يطابق إحصائيات حسابك في فورتنايت',
};

function staffEmbed(e) {
  const flags = JSON.parse(e.flags || '[]');
  const emb = new EmbedBuilder().setColor(0xf1c40f).setTitle('🔎 مراجعة إحصائيات فورتنايت #' + e.id)
    .setDescription('<@' + e.user_id + '> أرسل صورة إحصائيات.')
    .addFields(
      { name: 'الاسم في الصورة', value: e.epic_name ? clean(e.epic_name) : '—', inline: true },
      { name: 'الحساب المربوط', value: e.linked_name ? clean(e.linked_name) : '—', inline: true },
      { name: 'الوضع', value: modeLabel(e.mode), inline: true },
      { name: 'الأرقام', value: 'فوز ' + fmt(e.wins) + ' (' + pct(e.win_rate) + ') • Top10 ' + fmt(e.top10) + ' • Top25 ' + fmt(e.top25) + '\nماتشات ' + fmt(e.matches) + ' • معدل ' + (e.avg_elims ?? '—') + ' • مجموع ' + fmt(e.total_elims), inline: false },
      { name: 'التقييم', value: (e.score ?? '—') + '/100 • ثقة القراءة ' + Math.round((e.confidence || 0) * 100) + '%', inline: false },
      { name: '⚠️ سبب المراجعة', value: flags.map((f) => FLAG_AR[f] || f).join('، ') || '—', inline: false },
    )
    .setFooter({ text: 'ما ينحسب في الترتيب إلا بعد الموافقة' });
  if (/^https:\/\//.test(e.image_url || '')) emb.setImage(e.image_url);
  if (e.message_id && e.channel_id) emb.setURL('https://discord.com/channels/' + e.guild_id + '/' + e.channel_id + '/' + e.message_id);
  return emb;
}
const staffButtons = (id, done = false) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('fnstats:approve:' + id).setLabel('موافقة').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(done),
  new ButtonBuilder().setCustomId('fnstats:reject:' + id).setLabel('رفض').setEmoji('❌').setStyle(ButtonStyle.Danger).setDisabled(done),
);

// ---------- optional API cross-check ----------
async function apiCrossCheck(linked, s) {
  if (!linked || !process.env.FORTNITE_API_KEY) return null;
  try {
    const api = require('./fortniteApi');
    const t = api.totals(await api.stats(linked, { accountType: 'epic', timeWindow: 'lifetime' }));
    // the screenshot shows ONE mode; overall lifetime totals must be >= a single mode
    if (t.matches > 0 && s.matches != null && s.matches > t.matches * 1.02 + 2) return 'api_mismatch';
    if (t.matches > 0 && s.wins != null && s.wins > t.wins + 1) return 'api_mismatch';
    return 'ok';
  } catch { return null; }
}

// ---------- submission processing ----------
async function processImage(message, image, { where, caption = '', deps = {} } = {}) {
  const g = message.guild.id; const userId = message.author.id; const cfg = cfgOf(g);
  const staff = isStaff(message.member);
  const explicit = where === 'stats' || wantsRating(caption);
  if (!staff && repo().countSince(g, userId, require('./aimod').dayStart()) >= Number(cfg.userDaily ?? 5)) {
    if (explicit) { await reply(message, '⏳ وصلت للحد اليومي لتقييم الإحصائيات (' + (cfg.userDaily ?? 5) + '). جرّب بكرة.'); return { status: 'limit' }; }
    return { status: 'limit-silent' };
  }
  let buf;
  try { buf = await (deps.download || download)(image.url); } catch (e) { logger.warn('[fnstats] download: ' + e.message); return { status: 'error' }; }
  let ex;
  try { ex = await (deps.extract || extractFromBuffer)(buf, image.mime, { caption, preferred: settings.get(g).aimedia?.visionModel || null }); } catch (e) {
    logger.warn('[fnstats] extract failed: ' + e.message);
    if (explicit) { await reply(message, '⚠️ ما قدرت أقرأ الصورة الحين (خدمة الذكاء مشغولة). جرّب بعد شوي.'); return { status: 'error-reported' }; }
    return { status: 'error' };
  }
  if (!ex.isCareer || (ex.game && !/fortnite/.test(ex.game))) {
    if (explicit) { await reply(message, '🤔 ما شفت إن هذي صورة إحصائيات CAREER من فورتنايت. أرسل صورة صفحة CAREER كاملة وواضحة.'); return { status: 'not-stats-reported' }; }
    return { status: 'not-stats', extraction: ex };
  }

  const v = validate(ex);
  const sc = computeScore(ex);
  const flags = [];
  if (ex.confidence < Number(cfg.minConfidence ?? 0.75)) flags.push('low_confidence');
  if (v.hard) flags.push('inconsistent');
  if (v.core < 3) flags.push('unreadable');
  if (ex.mode === 'unknown') flags.push('unknown_mode');
  const linked = linkedEpic(g, userId);
  if (cfg.checkEpicName !== false && linked && ex.epicName && normName(linked) !== normName(ex.epicName)) flags.push('name_mismatch');
  const hash = sha256(buf); const dh = await dhash(buf);
  const same = repo().byHash(g, hash);
  let near = [];
  if (dh) near = repo().withDhash(g).filter((r) => r.image_dhash && hamming(r.image_dhash, dh) <= 6 && !same.some((s) => s.id === r.id));
  const dups = [...same, ...near];
  // Career screens share the same layout, so a near-duplicate perceptual hash only counts when the numbers match too.
  const mineRow = { epic_name: ex.epicName, wins: ex.wins, matches: ex.matches, total_elims: ex.totalElims };
  const exactOther = same.filter((d) => d.user_id !== userId);
  const nearSame = near.filter((d) => sameStats(repo().get(g, d.id), mineRow));
  const dupOthers = [...exactOther, ...nearSame.filter((d) => d.user_id !== userId)];
  const dupOwn = [...same.filter((d) => d.user_id === userId), ...nearSame.filter((d) => d.user_id === userId)];
  if (dupOwn.length) {
    const own = dupOwn[0];
    audit(g, userId, 'fnstats_duplicate_own', { id: own.id });
    await reply(message, 'ℹ️ هذي نفس الصورة اللي أرسلتها قبل (طلب #' + own.id + '). لو عندك إحصائيات أحدث أرسل صورة جديدة.');
    return { status: 'duplicate-own' };
  }
  if (dupOthers.length) flags.push('duplicate_other');
  if ((await apiCrossCheck(linked, ex)) === 'api_mismatch') flags.push('api_mismatch');
  if (cfg.requireReview) flags.push('review_required');

  const status = flags.length ? 'pending' : 'counted';
  const id = repo().add(g, {
    userId, mode: ex.mode, epicName: ex.epicName, linkedName: linked, wins: ex.wins, winRate: ex.winRate ?? (ex.matches && ex.wins != null ? Math.round((ex.wins / ex.matches) * 1000) / 10 : null),
    top10: ex.top10, top25: ex.top25, matches: ex.matches, avgElims: ex.avgElims ?? (ex.matches && ex.totalElims != null ? Math.round((ex.totalElims / ex.matches) * 100) / 100 : null),
    totalElims: ex.totalElims, level: ex.level, score: sc.score, tier: sc.tier.key, confidence: ex.confidence, flags, status, imageHash: hash, imageDhash: dh,
    imageUrl: image.url, comment: ex.comment, model: ex.model, channelId: message.channel.id, messageId: message.id,
  });
  audit(g, userId, 'fnstats_submit', { id, mode: ex.mode, score: sc.score, status, flags }, true, flags.length ? flags.join(',') : null);

  const minMatches = Number(cfg.minMatches ?? 20);
  const enough = (ex.matches || 0) >= minMatches;
  let becameCurrent = false;
  if (status === 'counted' && enough) becameCurrent = placeOnBoard(g, repo().get(g, id));
  const entry = repo().get(g, id);
  const pos = positionOf(g, userId, ex.mode);
  const sw = strengthsWeaknesses(sc.parts);
  const pending = status === 'pending';
  const info = { position: pos.entry ? pos.position : 0, total: pos.total, strengths: sw.strengths, weaknesses: sw.weaknesses, pending, flagsText: flags.map((f) => FLAG_AR[f] || f).join('، '), ranked: enough && (becameCurrent || Boolean(pos.entry)), minMatches };
  const displayName = message.member?.displayName || message.author.username;
  const embed = resultEmbed(entry, info);
  let files = [];
  try { const png = await renderCard(entry, { ...info, displayName }); files = [new AttachmentBuilder(png, { name: 'fn-stats.png' })]; embed.setImage('attachment://fn-stats.png'); } catch (e) { logger.warn('[fnstats] card: ' + e.message); }
  const askMode = ex.mode === 'unknown';
  if (askMode) embed.addFields({ name: '🎮 الوضع مو واضح', value: 'ما قدرت أقرأ اسم الوضع من الصورة (Battle Royale أو Reload؟ Build أو Zero Build؟ Ranked؟). اختر الوضع من الأزرار تحت 👇 البوت ما يفترض وضع من نفسه.' });
  const sent = await reply(message, { embeds: [embed], files, ...(askMode ? { components: modePickRows(id) } : {}) });
  if (sent) repo().update(g, id, { reply_message_id: sent.id });

  if (pending) await postStaffReview(message.guild, repo().get(g, id)); // unknown mode → staff also get a mode menu, so nothing gets stuck if the member never picks
  if (askMode) audit(g, userId, 'fnstats_mode_asked', { id, label: ex.modeRaw, why: ex.modeUnsure });
  else await refreshPanel(message.guild).catch(() => {});
  return { status: pending ? 'pending' : enough ? 'counted' : 'unranked', id, extraction: ex, score: sc, flags, position: info.position, total: pos.total, validation: v };
}

/** Buttons for the member to choose the mode (only the submitter may press them). */
function modePickRows(id) {
  const mk = (m) => new ButtonBuilder().setCustomId('fnstats:pick:' + id + ':' + m).setLabel(modeLabel(m)).setStyle(/reload/.test(m) ? ButtonStyle.Primary : ButtonStyle.Secondary);
  const rows = [];
  for (let i = 0; i < PICK_MODES.length; i += 4) rows.push(new ActionRowBuilder().addComponents(...PICK_MODES.slice(i, i + 4).map(mk)));
  rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('fnstats:pick:' + id + ':staff').setLabel('ما أعرف — خل الإدارة تحدد').setEmoji('🔎').setStyle(ButtonStyle.Secondary)));
  return rows;
}
function staffModeRow(id, current) {
  const opts = PICK_MODES.map((m) => ({ label: modeLabel(m), value: m, default: m === current }));
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('fnstats:staffmode:' + id).setPlaceholder('حدد الوضع (Battle Royale / Reload …)').addOptions(opts));
}
const staffComponents = (e, done = false) => (done ? [staffButtons(e.id, true)] : [...(e.mode === 'unknown' ? [staffModeRow(e.id, null)] : []), staffButtons(e.id)]);

/** Member chose the mode (or asked staff). Returns nothing; replies ephemerally. */
async function handlePick(interaction, id, choice) {
  const g = interaction.guildId;
  const e = repo().get(g, id);
  if (!e) return ephemeral(interaction, 'الطلب مو موجود.');
  if (e.user_id !== interaction.user.id) return ephemeral(interaction, '⛔ هذي الأزرار لصاحب الصورة فقط.');
  if (e.status !== 'pending' || e.mode !== 'unknown') return ephemeral(interaction, 'الوضع انحدد قبل كذا.');
  const flags = JSON.parse(e.flags || '[]');
  if (choice === 'staff') {
    audit(g, interaction.user.id, 'fnstats_mode_to_staff', { id });
    await interaction.update({ components: [] }).catch(() => {});
    if (!e.staff_message_id) await postStaffReview(interaction.guild, repo().get(g, id));
    return interaction.followUp({ content: '🔎 تمام، الإدارة بتحدد الوضع.', flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  if (!PICK_MODES.includes(choice)) return ephemeral(interaction, 'وضع غير صالح.');
  const rest = flags.filter((f) => f !== 'unknown_mode');
  const sc = computeScore({ wins: e.wins, winRate: e.win_rate, top10: e.top10, matches: e.matches, avgElims: e.avg_elims, totalElims: e.total_elims }, choice);
  repo().update(g, id, { mode: choice, flags: JSON.stringify(rest), score: sc.score, tier: sc.tier.key });
  audit(g, interaction.user.id, 'fnstats_mode_picked', { id, mode: choice, score: sc.score });
  let text;
  if (rest.length) {
    if (!e.staff_message_id) await postStaffReview(interaction.guild, repo().get(g, id));
    await syncStaffMessage(interaction.guild, id, '🎮 العضو اختار الوضع: ' + modeLabel(choice));
    text = '🎮 الوضع: **' + modeLabel(choice) + '**. التقييم: ' + sc.score + '/100. ⏳ الصورة فيها ملاحظات ثانية، فراحت للإدارة للمراجعة.';
  } else {
    const enough = (e.matches || 0) >= Number(cfgOf(g).minMatches ?? 20);
    repo().update(g, id, { status: 'counted' });
    const placed = enough ? placeOnBoard(g, repo().get(g, id)) : false;
    const p = positionOf(g, e.user_id, choice);
    text = '🎮 الوضع: **' + modeLabel(choice) + '**. التقييم: ' + sc.score + '/100 ' + sc.tier.emoji + ' ' + sc.tier.ar + '.'
      + (!enough ? ' (أقل من الحد الأدنى للماتشات — ما يدخل الترتيب)' : placed && p.entry ? ' 🏅 ترتيبك #' + p.position + ' من ' + p.total + ' في ' + modeLabel(choice) + '.' : ' (عندك نتيجة أفضل محفوظة)');
    await refreshPanel(interaction.guild).catch(() => {});
    await syncStaffMessage(interaction.guild, id, '🎮 العضو اختار الوضع: ' + modeLabel(choice) + ' — انحسبت بدون مراجعة لأن ما فيها ملاحظات ثانية.');
  }
  return interaction.update({ content: text, components: [] }).catch(() => {});
}

/** Update the staff review message after the mode changed (member pick) or the entry was counted by the member's pick. */
async function syncStaffMessage(guild, id, note) {
  const e = repo().get(guild.id, id);
  if (!e?.staff_channel_id || !e.staff_message_id) return;
  const ch = guild.channels.cache.get(e.staff_channel_id) || await guild.channels.fetch(e.staff_channel_id).catch(() => null);
  const m = ch && await ch.messages.fetch(e.staff_message_id).catch(() => null);
  if (!m) return;
  const done = e.status !== 'pending';
  const embeds = [staffEmbed(e)];
  if (note) embeds.push(new EmbedBuilder().setColor(0x3498db).setDescription(note));
  await m.edit({ embeds, components: staffComponents(e, done) }).catch(() => {});
}

async function postStaffReview(guild, e) {
  const g = guild.id; const chId = staffChannelId(g);
  const ch = chId && (guild.channels.cache.get(chId) || await guild.channels.fetch(chId).catch(() => null));
  if (!ch?.isTextBased?.()) { audit(g, e.user_id, 'fnstats_review_no_channel', { id: e.id }, false); return false; }
  const m = await ch.send({ embeds: [staffEmbed(e)], components: staffComponents(e), allowedMentions: { parse: [] } }).catch((err) => { logger.warn('[fnstats] staff post: ' + err.message); return null; });
  if (m) { repo().update(g, e.id, { staff_channel_id: ch.id, staff_message_id: m.id }); audit(g, e.user_id, 'fnstats_flagged', { id: e.id, flags: JSON.parse(e.flags || '[]') }); }
  return Boolean(m);
}

/** Called from fnai for every human message in the AI channel. Returns a status string if handled, else null (normal AI answer continues). */
async function onAiMessage(message, { images = [], video = null } = {}) {
  try {
    if (!message.guild || message.author?.bot || video || !images.length) return null;
    const g = message.guild.id;
    const where = isStatsChannel(g, message.channel);
    if (!where) return null;
    const caption = String(message.content || '').replace(new RegExp('<@!?' + (message.client.user?.id || '0') + '>', 'g'), ' ').trim();
    // In the AI channel only image-only posts or captions asking for a stats rating are candidates; other image questions keep the normal vision answer.
    if (where === 'ai' && caption && !wantsRating(caption)) return null;
    const r = await processImage(message, images[0], { where, caption });
    if (['not-stats', 'error', 'limit-silent'].includes(r.status)) return null;
    return r.status;
  } catch (e) { logger.warn('[fnstats] onAiMessage: ' + e.message); return null; }
}

/** Called from messageCreate: handles optional dedicated stats channels outside the AI channel. */
async function onMessage(message) {
  try {
    if (!message.guild || message.author?.bot || !message.attachments?.size) return null;
    const g = message.guild.id;
    if (isStatsChannel(g, message.channel) !== 'stats') return null;
    const ai = settings.get(g).fnai?.channelId;
    if (ai && (message.channel.id === ai || message.channel.parentId === ai)) return null; // handled inside fnai
    const att = require('./aimedia').pickAttachments(message.attachments);
    if (!att.images.length) return null;
    const r = await processImage(message, att.images[0], { where: 'stats', caption: message.content || '' });
    return r.status;
  } catch (e) { logger.warn('[fnstats] onMessage: ' + e.message); return null; }
}

// ---------- leaderboard panel ----------
const MEDALS = ['🥇', '🥈', '🥉'];
function boardEmbed(g, mode = null, guildName = '') {
  const board = repo().board(g, mode).slice(0, 10);
  const lines = board.map((e, i) => (MEDALS[i] || '**' + (i + 1) + '.**') + ' <@' + e.user_id + '> — **' + (Math.round(e.score * 10) / 10) + '**/100 ' + tierOf(e.score).emoji
    + '\n  ' + (mode ? '' : modeLabel(e.mode) + ' • ') + fmt(e.wins) + ' فوز • ' + pct(e.win_rate) + ' • ' + fmt(e.matches) + ' ماتش • معدل ' + (e.avg_elims != null ? Number(e.avg_elims).toFixed(1) : '—'));
  return new EmbedBuilder().setColor(0x1d6fe0).setTitle('🏆 ترتيب إحصائيات فورتنايت' + (guildName ? ' — ' + guildName : ''))
    .setDescription('**الوضع:** ' + (mode ? modeLabel(mode) : 'كل الأوضاع') + '\n\n' + (lines.length ? lines.join('\n') : 'ما في إحصائيات معتمدة للحين. أرسل صورة CAREER حقك في قناة الذكاء الاصطناعي!'))
    .setFooter({ text: 'أرسل صورة CAREER في قناة الذكاء • التقييم من 100 بمعادلة ثابتة • الحد الأدنى ' + (cfgOf(g).minMatches ?? 20) + ' ماتش' });
}
function boardComponents(g, mode = null, page = 0, pages = 1) {
  const modes = repo().modes(g).map((m) => m.mode);
  const rows = [];
  if (modes.length) {
    // always offer the main Battle Royale / Reload modes (ranked + unranked) so members can filter even before anyone posted in them
    const MAIN = ['build', 'zero_build', 'reload_build', 'reload_zero_build', 'ranked_build', 'ranked_zero_build', 'ranked_reload_build', 'ranked_reload_zero_build'];
    const list = [...MAIN, ...modes.filter((m) => !MAIN.includes(m) && MODES[m] && m !== 'unknown')].slice(0, 24);
    const opts = [{ label: 'كل الأوضاع', value: 'all', emoji: '🌐' }, ...list.map((m) => ({ label: modeLabel(m) + (modes.includes(m) ? '' : ' (فاضي)'), value: m }))].map((o) => ({ ...o, default: (mode || 'all') === o.value }));
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('fnstats:mode').setPlaceholder('اختر الوضع').addOptions(opts)));
  }
  const mk = mode || 'all';
  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('fnstats:me:' + mk).setLabel('ترتيبي').setEmoji('🏅').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('fnstats:refresh:' + mk).setLabel('تحديث').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
  ));
  if (pages > 1) {
    const pg = Math.min(Math.max(0, page | 0), pages - 1);
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('fnstats:pg:' + mk + ':' + (pg - 1)).setLabel('السابق').setEmoji('◀️').setStyle(ButtonStyle.Secondary).setDisabled(pg <= 0),
      new ButtonBuilder().setCustomId('fnstats:pginfo:' + mk + ':' + pg).setLabel('صفحة ' + (pg + 1) + ' / ' + pages).setStyle(ButtonStyle.Secondary).setDisabled(true),
      new ButtonBuilder().setCustomId('fnstats:pg:' + mk + ':' + (pg + 1)).setLabel('التالي').setEmoji('▶️').setStyle(ButtonStyle.Secondary).setDisabled(pg >= pages - 1),
    ));
  }
  return rows;
}
/** Discord display names + avatars for the board (best effort; falls back to the Epic name). */
async function playersFor(guild) {
  const map = new Map();
  if (!guild?.members) return map;
  const ids = [...new Set(repo().board(guild.id).map((e) => e.user_id))];
  for (const id of ids.slice(0, 60)) {
    const m = guild.members.cache?.get(id) || await guild.members.fetch(id).catch(() => null);
    if (m) map.set(id, { displayName: m.displayName || m.user?.globalName || m.user?.username, avatarURL: m.displayAvatarURL?.({ extension: 'png', size: 64 }) || null });
  }
  return map;
}
function panelInstruction(g) {
  const ai = settings.get(g).fnai?.channelId;
  return '📸 أرسل صورة **CAREER** حقتك من فورتنايت في ' + (ai ? '<#' + ai + '>' : '🤖・اسأل-البوت') + ' عشان الذكاء يقيّمها وتدخل الترتيب. الوضع (Battle Royale / Reload) ينقرأ من الصورة.';
}
/** Human guild members (no bots). REST list works without the members intent; the members intent only fills the cache. */
async function humanMembers(guild) {
  if (!guild?.members) return [];
  const out = [];
  let after;
  try {
    for (let i = 0; i < 10; i++) {
      const col = await guild.members.list({ limit: 1000, ...(after ? { after } : {}) });
      const arr = [...col.values()];
      for (const m of arr) {
        if (m.user?.bot) continue;
        out.push({ id: m.id, bot: false, displayName: m.displayName || m.nickname || m.user?.globalName || m.user?.username || 'عضو', username: m.user?.username, avatarURL: m.displayAvatarURL?.({ extension: 'png', size: 64 }) || null });
      }
      if (arr.length < 1000) break;
      after = arr[arr.length - 1].id;
    }
  } catch (e) {
    logger.warn('[fnstats] member list: ' + e.message);
    for (const m of guild.members.cache?.values?.() || []) {
      if (m.user?.bot) continue;
      out.push({ id: m.id, bot: false, displayName: m.displayName || m.user?.globalName || m.user?.username || 'عضو', username: m.user?.username, avatarURL: m.displayAvatarURL?.({ extension: 'png', size: 64 }) || null });
    }
  }
  return out;
}

/** Panel message: leaderboard IMAGE + instruction + buttons (mode filter, 🏅 ترتيبي, 🔄 تحديث). */
async function panelPayload(g, mode = null, guildName = '', guild = null, page = 0) {
  const members = await humanMembers(guild);
  const players = await playersFor(guild);
  for (const m of members) if (!players.has(m.id)) players.set(m.id, { displayName: m.displayName, avatarURL: m.avatarURL });
  const pages = allMemberPages(allMembersList(g, members, players, mode).filter((x) => !x.rated).length);
  const pg = Math.min(Math.max(0, page | 0), pages - 1);
  const base = { content: panelInstruction(g), embeds: [], components: boardComponents(g, mode, pg, pages), allowedMentions: { parse: [] } };
  try {
    const png = await renderBoard(g, mode, guildName, players, { members, page: pg });
    return { ...base, files: [new AttachmentBuilder(png, { name: 'top-fortnite-players.png' })], attachments: [] };
  } catch (e) {
    logger.warn('[fnstats] board image: ' + e.message);
    return { ...base, embeds: [boardEmbed(g, mode, guildName)] }; // fallback: text embed
  }
}
let panelChain = Promise.resolve();
/** Edit the pinned panel in place (never reposts). Serialized so concurrent updates don't race. */
function refreshPanel(guild, mode = null) {
  const job = panelChain.then(() => refreshPanelNow(guild, mode));
  panelChain = job.catch(() => {});
  return job;
}
/** Saved panel messages: one pinned message per main mode (panelMessages), falling back to the legacy single panelMessageId. */
function panelTargets(c) {
  const pm = c.panelMessages && typeof c.panelMessages === 'object' ? c.panelMessages : {};
  const out = MAIN_MODES.filter((m) => pm[m]).map((m) => ({ mode: m, id: pm[m] }));
  if (!out.length && c.panelMessageId) out.push({ mode: null, id: c.panelMessageId });
  return out;
}
function panelIds(g) { return panelTargets(cfgOf(g)).map((t) => t.id); }
async function refreshPanelNow(guild) {
  const c = cfgOf(guild.id);
  const targets = panelTargets(c);
  if (!c.panelChannelId || !targets.length) return false;
  const ch = guild.channels.cache.get(c.panelChannelId) || await guild.channels.fetch(c.panelChannelId).catch(() => null);
  if (!ch) return false;
  let ok = false;
  for (const t of targets) {
    const msg = await ch.messages.fetch(t.id).catch(() => null);
    if (!msg) continue;
    try { await msg.edit(await panelPayload(guild.id, t.mode, guild.name, guild, 0)); ok = true; } catch (e) { logger.warn('[fnstats] panel edit ' + t.id + ': ' + e.message); }
  }
  return ok;
}

// ---------- components ----------
async function handleComponent(interaction) {
  const [, action, arg, arg2] = String(interaction.customId || '').split(':');
  if (action === 'pick') return handlePick(interaction, Number(arg), arg2);
  const g = interaction.guildId;
  if (action === 'mode' || action === 'refresh' || action === 'pg') {
    const mode = action === 'mode' ? interaction.values?.[0] : arg;
    const m = mode && mode !== 'all' && MODES[mode] ? mode : null;
    const page = action === 'pg' ? Math.max(0, Number(arg2) || 0) : 0;
    const onPinned = panelIds(g).includes(interaction.message?.id);
    // Browsing (mode filter / pages) from the pinned panel is private to the clicker, so the pinned message stays on the default view.
    if (action !== 'refresh' && onPinned) {
      return interaction.reply({ ...(await panelPayload(g, m, interaction.guild?.name, interaction.guild, page)), flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    if (action === 'refresh' && onPinned) {
      const own = panelTargets(cfgOf(g)).find((t) => t.id === interaction.message?.id);
      return interaction.update(await panelPayload(g, own ? own.mode : null, interaction.guild?.name, interaction.guild, 0)).catch(() => {});
    }
    if (action === 'refresh') {
      await refreshPanel(interaction.guild);
      const own = panelTargets(cfgOf(g)).find((t) => t.id === interaction.message?.id);
      return interaction.update(await panelPayload(g, own ? own.mode : m, interaction.guild?.name, interaction.guild, 0)).catch(() => {});
    }
    return interaction.update(await panelPayload(g, m, interaction.guild?.name, interaction.guild, page)).catch(() => {});
  }
  if (action === 'pginfo') return interaction.deferUpdate().catch(() => {});
  if (action === 'me') {
    const m = arg && arg !== 'all' && MODES[arg] ? arg : null;
    const mine = repo().board(g, m).filter((e) => e.user_id === interaction.user.id);
    if (!mine.length) {
      const pend = repo().recent(g, 200).find((e) => e.user_id === interaction.user.id && e.status === 'pending');
      return ephemeral(interaction, pend ? '⏳ صورتك #' + pend.id + ' بانتظار مراجعة الإدارة.' : 'ما عندك إحصائيات في الترتيب للحين. أرسل صورة CAREER حقك في قناة الذكاء الاصطناعي 📊');
    }
    const txt = mine.map((e) => { const p = positionOf(g, interaction.user.id, e.mode); return '🎮 ' + modeLabel(e.mode) + ': **#' + p.position + ' من ' + p.total + '** — ' + e.score + '/100 ' + tierOf(e.score).emoji + ' ' + tierOf(e.score).ar; }).join('\n');
    return ephemeral(interaction, '🏅 **ترتيبك**\n' + txt);
  }
  if (action === 'staffmode') {
    if (!isStaff(interaction.member)) { audit(g, interaction.user.id, 'fnstats_staff_denied', { action, id: arg }, false); return ephemeral(interaction, '⛔ هذي الأزرار للإدارة فقط.'); }
    const id = Number(arg); const e = repo().get(g, id); const choice = interaction.values?.[0];
    if (!e) return ephemeral(interaction, 'الطلب مو موجود.');
    if (e.status !== 'pending') return ephemeral(interaction, 'هذا الطلب انعالج قبل كذا.');
    if (!PICK_MODES.includes(choice)) return ephemeral(interaction, 'وضع غير صالح.');
    const flags = JSON.parse(e.flags || '[]').filter((f) => f !== 'unknown_mode');
    const sc = computeScore({ wins: e.wins, winRate: e.win_rate, top10: e.top10, matches: e.matches, avgElims: e.avg_elims, totalElims: e.total_elims }, choice);
    repo().update(g, id, { mode: choice, flags: JSON.stringify(flags), score: sc.score, tier: sc.tier.key });
    audit(g, interaction.user.id, 'fnstats_mode_set_by_staff', { id, mode: choice, score: sc.score });
    const upd = repo().get(g, id);
    return interaction.update({ embeds: [staffEmbed(upd)], components: staffComponents(upd) }).catch(() => {});
  }
  if (action === 'approve' || action === 'reject' || action === 'remove') {
    if (!isStaff(interaction.member)) { audit(g, interaction.user.id, 'fnstats_staff_denied', { action, id: arg }, false); return ephemeral(interaction, '⛔ هذي الأزرار للإدارة فقط.'); }
    const id = Number(arg); const e = repo().get(g, id);
    if (!e) return ephemeral(interaction, 'الطلب مو موجود.');
    if (action === 'remove') {
      if (e.status !== 'counted') return ephemeral(interaction, 'هذا الإدخال مو في الترتيب.');
      repo().update(g, id, { status: 'removed', active: 0 });
      audit(g, interaction.user.id, 'fnstats_removed', { id, user: e.user_id });
      await refreshPanel(interaction.guild).catch(() => {});
      return interaction.deferred || interaction.replied ? undefined : ephemeral(interaction, '🗑️ انشال الإدخال #' + id + ' من الترتيب.');
    }
    const approve = action === 'approve';
    if (approve && e.mode === 'unknown') return ephemeral(interaction, '🎮 حدد الوضع أول من القائمة، بعدها اضغط موافقة.');
    if (!repo().decide(g, id, 'pending', approve ? 'counted' : 'rejected', interaction.user.id)) return ephemeral(interaction, 'هذا الطلب انعالج قبل كذا.');
    let note = '';
    if (approve) {
      const enough = (e.matches || 0) >= Number(cfgOf(g).minMatches ?? 20);
      const placed = enough ? placeOnBoard(g, { ...e, status: 'counted' }) : false;
      if (!placed) repo().update(g, id, { active: 0 });
      note = !enough ? ' (أقل من الحد الأدنى للماتشات — ما يدخل الترتيب)' : placed ? '' : ' (عنده نتيجة أفضل محفوظة)';
    }
    audit(g, interaction.user.id, approve ? 'fnstats_approved' : 'fnstats_rejected', { id, user: e.user_id });
    const res = new EmbedBuilder().setColor(approve ? 0x2ecc71 : 0xe74c3c).setDescription((approve ? '✅ وافق ' : '❌ رفض ') + '<@' + interaction.user.id + '>' + note);
    const first = interaction.message?.embeds?.[0] ? EmbedBuilder.from(interaction.message.embeds[0]) : staffEmbed(e);
    await interaction.update({ embeds: [first, res], components: [staffButtons(id, true)] }).catch(() => {});
    const p = positionOf(g, e.user_id, e.mode);
    const onBoard = approve && p.entry && repo().get(g, id)?.active === 1;
    const text = approve ? '✅ الإدارة وافقت على إحصائياتك (#' + id + ').' + (onBoard ? ' ترتيبك الحين #' + p.position + ' من ' + p.total + ' في ' + modeLabel(e.mode) + '.' : '') : '❌ الإدارة ما اعتمدت صورة الإحصائيات (#' + id + '). تقدر ترسل صورة أوضح.';
    const ch = e.channel_id && (interaction.guild.channels.cache.get(e.channel_id) || await interaction.guild.channels.fetch(e.channel_id).catch(() => null));
    const orig = ch && e.message_id && await ch.messages.fetch(e.message_id).catch(() => null);
    if (orig) await orig.reply({ content: text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    else { const u = await interaction.client.users.fetch(e.user_id).catch(() => null); await u?.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {}); }
    if (approve) await refreshPanel(interaction.guild).catch(() => {});
    return undefined;
  }
  return undefined;
}

/** Staff removal used by the dashboard. */
function removeEntry(g, id, by) {
  const e = repo().get(g, id);
  if (!e || !['counted', 'pending'].includes(e.status)) return false;
  repo().update(g, id, { status: 'removed', active: 0 });
  audit(g, by || null, 'fnstats_removed', { id, user: e.user_id, via: 'dashboard' });
  try { const guild = require('../index').getClient?.()?.guilds?.cache?.get(g); if (guild) refreshPanel(guild).catch(() => {}); } catch { /* bot not running in this process */ }
  return true;
}

// ---------- weekly top 10 (optional, off by default) ----------
async function tick(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      const c = cfgOf(guild.id);
      if (c.enabled === false || !c.weekly) continue;
      const w = require('./fnweekly').weekInfo(Date.now(), settings.get(guild.id).timezone || 'Europe/Berlin');
      if (w.weekday !== 0 || w.hour < 20 || c.lastWeekly === w.key) continue;
      const chId = c.weeklyChannel || c.panelChannelId || settings.get(guild.id).fnai?.channelId;
      const ch = chId && (guild.channels.cache.get(chId) || await guild.channels.fetch(chId).catch(() => null));
      settings.set(guild.id, 'fnstats.lastWeekly', w.key);
      if (!ch?.isTextBased?.() || !repo().board(guild.id).length) continue;
      if (c.panelMessageId && chId === c.panelChannelId) { await refreshPanel(guild); audit(guild.id, null, 'fnstats_weekly_refresh', { channel: chId, week: w.key }); continue; } // never repost in the panel channel
      const emb = boardEmbed(guild.id, null, guild.name).setTitle('🏆 أفضل 10 إحصائيات فورتنايت هذا الأسبوع — ' + guild.name);
      await ch.send({ embeds: [emb], allowedMentions: { parse: [] } });
      audit(guild.id, null, 'fnstats_weekly_post', { channel: chId, week: w.key });
    } catch (e) { logger.warn('[fnstats] weekly: ' + e.message); }
  }
}

function stats(g) {
  return { counted: repo().board(g).length, pending: repo().pending(g, 200).length, board: repo().board(g).slice(0, 25), pendingList: repo().pending(g, 25), recent: repo().recent(g, 25) };
}
function _reset() { downUntil.clear(); }

module.exports = {
  customIdPrefix: 'fnstats', MODES, modeLabel, norm, num, normMode, wantsRating, parseExtraction, extractFromBuffer, validate, computeScore, tierOf, strengthsWeaknesses,
  sha256, dhash, hamming, sameStats, isStatsChannel, processImage, onAiMessage, onMessage, placeOnBoard, positionOf, renderCard, renderBoard, panelSections, playersFor, panelInstruction, resultEmbed, boardEmbed, boardComponents, panelPayload, refreshPanel,
  handleComponent, removeEntry, onMemberChange, panelTargets, MAIN_MODES, humanMembers, allMembersList, renderBoard, panelPayload, modePickRows, staffComponents, benchmarksFor, modeOf, BENCH_BR, BENCH_RELOAD, PICK_MODES, tick, stats, staffChannelId, FLAG_AR, PROMPT, _reset,
};

const memberTimers = new Map();
/** Debounced in-place refresh of the pinned leaderboard after a member joins or leaves. */
function onMemberChange(guild, delayMs = 15000) {
  if (!guild?.id || !panelIds(guild.id).length) return;
  clearTimeout(memberTimers.get(guild.id));
  const t = setTimeout(() => { memberTimers.delete(guild.id); refreshPanel(guild).catch((e) => logger.warn('[fnstats] member refresh: ' + e.message)); }, delayMs);
  if (t.unref) t.unref();
  memberTimers.set(guild.id, t);
}

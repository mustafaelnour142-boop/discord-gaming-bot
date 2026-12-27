'use strict';
/**
 * Image rendering (welcome card + tournament bracket) with @napi-rs/canvas — prebuilt binaries,
 * no system dependencies, so it installs on Render with `npm ci --omit=dev`.
 * Bundled font: Cairo (SIL OFL 1.1, assets/fonts) — supports Arabic + Latin.
 * Every renderer may throw; callers must fall back to a plain embed.
 */
const path = require('node:path');
const logger = require('../utils/logger');

let canvasLib = null; let fontsReady = false;
function lib() {
  if (!canvasLib) {
    canvasLib = require('@napi-rs/canvas');
    if (!fontsReady) {
      try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', '..', 'assets', 'fonts', 'Cairo.ttf'), 'Cairo'); } catch (e) { logger.warn('[cards] font', e.message); }
      fontsReady = true;
    }
  }
  return canvasLib;
}

const FONT = 'Cairo, sans-serif';

async function fetchImage(url, timeoutMs = 5000) {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return await lib().loadImage(Buffer.from(await res.arrayBuffer()));
  } catch { return null; }
}

/** Shrink text until it fits maxWidth (or hits minSize); returns the font size used. */
function fitText(ctx, text, maxWidth, size, minSize = 14, weight = 'bold') {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${FONT}`; if (ctx.measureText(text).width <= maxWidth) break; s -= 2; } while (s > minSize);
  return s;
}

function ellipsize(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = String(text);
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

/** Pick the paragraph direction from the first strong character so Arabic punctuation lands correctly. */
function dir(ctx, text) { const m = String(text).match(/[A-Za-z\u0590-\u08FF]/); ctx.direction = m && /[\u0590-\u08FF]/.test(m[0]) ? 'rtl' : 'ltr'; ctx.textAlign = 'left'; }

function hex(color, fallback = '#7c4dff') { return typeof color === 'number' ? `#${color.toString(16).padStart(6, '0')}` : (color || fallback); }

/**
 * Welcome card PNG (1200x675) in one of several layout templates, over a
 * real-photo background (preset/custom, passed in as image/buffer) or a
 * colour gradient. Line1/line2 arrive pre-formatted ({user}/{server}/{count}
 * already substituted, mention stripped by the caller).
 * @param {{ avatarURL?: string, displayName: string, username?: string, memberCount: number, serverName: string,
 *           title: string, subtitle: string, line1?: string, line2?: string, template?: string,
 *           accent?: number|string, avatarImage?: any, backgroundImage?: any, backgroundBuffer?: Buffer }} o
 */
async function welcomeCard(o) {
  const { createCanvas, loadImage } = lib();
  const W = 1200; const H = 675;
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const accent = hex(o.accent, '#8b5cf6');
  const template = o.template || 'classic';
  const line1 = o.line1 || o.title || '';
  const line2 = o.line2 || o.subtitle || '';
  const name = o.displayName || o.username || '?';

  let bgImg = o.backgroundImage || null;
  if (!bgImg && o.backgroundBuffer) { try { bgImg = await loadImage(o.backgroundBuffer); } catch { bgImg = null; } }
  const avatar = o.avatarImage || await fetchImage(o.avatarURL);

  const drawCover = (img, x = 0, y = 0, w = W, h = H) => {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale; const dh = img.height * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  };
  const gradientBg = () => {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0b0f1e'); bg.addColorStop(0.55, '#141a33'); bg.addColorStop(1, accent);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  };
  const photoBg = (dark = 0.45) => {
    if (bgImg) { drawCover(bgImg); ctx.fillStyle = `rgba(5,8,20,${dark})`; ctx.fillRect(0, 0, W, H); }
    else gradientBg();
  };
  const avatarCircle = (cx, cy, r, ring = accent, glow = 0) => {
    if (glow) { ctx.save(); ctx.shadowColor = ring; ctx.shadowBlur = glow; ctx.beginPath(); ctx.arc(cx, cy, r + 8, 0, Math.PI * 2); ctx.fillStyle = ring; ctx.fill(); ctx.restore(); }
    ctx.beginPath(); ctx.arc(cx, cy, r + 6, 0, Math.PI * 2); ctx.fillStyle = ring; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r + 2, 0, Math.PI * 2); ctx.fillStyle = '#0b0f1e'; ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
    if (avatar) drawCover(avatar, cx - r, cy - r, r * 2, r * 2);
    else { ctx.fillStyle = accent; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.round(r * 0.9)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(name).charAt(0).toUpperCase(), cx, cy); }
    ctx.restore(); ctx.textBaseline = 'alphabetic';
  };
  const centerText = (text, y, size, color, weight = 'bold', maxW = W - 160, shadow = true) => {
    if (!text) return;
    fitText(ctx, text, maxW, size, 16, weight); dir(ctx, text);
    const w = ctx.measureText(ellipsize(ctx, text, maxW)).width;
    ctx.fillStyle = color;
    if (shadow) { ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 14; }
    ctx.fillText(ellipsize(ctx, text, maxW), (W - w) / 2, y);
    if (shadow) ctx.restore();
  };
  const leftText = (text, x, y, size, color, weight = 'bold', maxW = W - x - 60) => {
    if (!text) return;
    fitText(ctx, text, maxW, size, 16, weight); dir(ctx, text); ctx.fillStyle = color;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 12;
    ctx.fillText(ellipsize(ctx, text, maxW), x, y); ctx.restore();
  };

  if (template === 'minimal') {
    ctx.fillStyle = '#f7f7fa'; ctx.fillRect(0, 0, W, H);
    if (bgImg) { ctx.save(); ctx.globalAlpha = 0.16; drawCover(bgImg); ctx.restore(); }
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W, 14);
    avatarCircle(W / 2, 215, 105, accent);
    centerText(line1, 425, 44, '#1c1e26', '600', W - 200, false);
    centerText(name, 510, 76, '#101218', 'bold', W - 200, false);
    centerText(line2, 580, 36, accent, '600', W - 200, false);
  } else if (template === 'side') {
    photoBg(0.55);
    avatarCircle(250, H / 2, 150, accent, 36);
    leftText(line1, 470, 240, 42, '#cfe8ff', '600');
    leftText(name, 470, 345, 84, '#ffffff');
    leftText(line2, 470, 430, 40, accent === '#8b5cf6' ? '#c4b5fd' : accent, '600');
    leftText(o.serverName || '', 470, 505, 30, 'rgba(255,255,255,0.7)', '600');
  } else if (template === 'neon') {
    photoBg(0.62);
    ctx.save(); ctx.globalAlpha = 0.22;
    for (let i = 0; i < 5; i++) { ctx.fillStyle = i % 2 ? '#00e5ff' : accent; ctx.beginPath(); ctx.moveTo(760 + i * 100, 0); ctx.lineTo(830 + i * 100, 0); ctx.lineTo(600 + i * 100, H); ctx.lineTo(530 + i * 100, H); ctx.closePath(); ctx.fill(); }
    ctx.restore();
    const frame = ctx.createLinearGradient(0, 0, W, 0); frame.addColorStop(0, accent); frame.addColorStop(1, '#00e5ff');
    ctx.strokeStyle = frame; ctx.lineWidth = 8; ctx.strokeRect(16, 16, W - 32, H - 32);
    avatarCircle(W / 2, 225, 115, '#00e5ff', 44);
    centerText(line1, 440, 46, '#00e5ff', '600');
    centerText(name, 540, 88, '#ffffff');
    centerText(line2, 615, 40, '#c4b5fd', '600');
  } else if (template === 'cinematic') {
    photoBg(0.15);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, 84); ctx.fillRect(0, H - 84, W, 84);
    const shade = ctx.createLinearGradient(0, H - 340, 0, H - 84);
    shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.78)');
    ctx.fillStyle = shade; ctx.fillRect(0, H - 340, W, 256);
    avatarCircle(150, H - 210, 82, '#ffffff');
    leftText(line1, 270, H - 255, 38, '#e8e8f0', '600', W - 340);
    leftText(name, 270, H - 180, 72, '#ffffff', 'bold', W - 340);
    leftText(line2, 270, H - 122, 34, '#ffd166', '600', W - 340);
  } else if (template === 'badge') {
    photoBg(0.5);
    ctx.beginPath(); ctx.arc(W / 2, 300, 215, 0, Math.PI * 2); ctx.fillStyle = 'rgba(10,12,26,0.72)'; ctx.fill();
    ctx.lineWidth = 6; ctx.strokeStyle = accent; ctx.stroke();
    ctx.beginPath(); ctx.arc(W / 2, 300, 192, 0, Math.PI * 2); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.stroke();
    avatarCircle(W / 2, 250, 92, accent, 26);
    centerText(name, 440, 52, '#ffffff', 'bold', 380);
    centerText(line1, 580, 44, '#ffffff', '600');
    centerText(line2, 635, 36, '#e5e7ff', '600');
  } else if (template === 'glass') {
    photoBg(0.2);
    ctx.save();
    roundRect(ctx, 170, 78, W - 340, H - 156, 36);
    ctx.fillStyle = 'rgba(16,18,34,0.55)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.stroke();
    ctx.restore();
    avatarCircle(W / 2, 228, 96, '#ffffff', 22);
    centerText(line1, 408, 42, '#e0e7ff', '600', W - 440);
    centerText(name, 498, 78, '#ffffff', 'bold', W - 440);
    centerText(line2, 562, 36, '#c4b5fd', '600', W - 440);
  } else if (template === 'banner') {
    photoBg(0.1);
    const shade = ctx.createLinearGradient(0, H - 300, 0, H);
    shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.85)');
    ctx.fillStyle = shade; ctx.fillRect(0, H - 300, W, 300);
    ctx.fillStyle = accent; ctx.fillRect(0, H - 12, W, 12);
    avatarCircle(165, H - 150, 105, accent, 30);
    leftText(line1, 315, H - 205, 40, '#e8e8f0', '600', W - 390);
    leftText(name, 315, H - 125, 80, '#ffffff', 'bold', W - 390);
    leftText(line2, 315, H - 62, 36, '#ffd166', '600', W - 390);
  } else { // classic — Ori-like: centred avatar, welcome line, big name, member number
    photoBg(0.42);
    avatarCircle(W / 2, 215, 118, accent, 30);
    centerText(line1, 440, 48, '#ffffff', '600');
    centerText(name, 545, 92, '#ffffff');
    centerText(line2, 625, 42, '#e5e7ff', '600');
  }
  return c.toBuffer('image/png');
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}

/**
 * Bracket PNG. matches: [{ id, round, position, p1, p2, score1, score2, winner, status }], name(id) → display name.
 * @param {{ title: string, matches: object[], name: (id:string|null)=>string, roundLabel: (r:number, rounds:number)=>string, champion?: string|null, accent?: number }} o
 */
function bracketImage(o) {
  const { createCanvas } = lib();
  const list = o.matches;
  const rounds = Math.max(...list.map((m) => m.round));
  const first = list.filter((m) => m.round === 1).length;
  const boxW = 230; const boxH = 56; const gapX = 60; const slotH = 84; const top = 90;
  const W = Math.min(4000, 40 + rounds * (boxW + gapX) + (o.champion ? boxW : 0));
  const H = Math.min(6000, top + first * slotH + 30);
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const accent = hex(o.accent, '#f1c40f');
  const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0b0f1e'); bg.addColorStop(1, '#1d1236');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  fitText(ctx, o.title, W - 40, 34, 18); ctx.fillText(ellipsize(ctx, o.title, W - 40), 20, 34);
  const pos = {};
  for (let r = 1; r <= rounds; r++) {
    const x = 20 + (r - 1) * (boxW + gapX);
    ctx.fillStyle = accent; ctx.font = `bold 18px ${FONT}`; ctx.fillText(ellipsize(ctx, o.roundLabel(r, rounds), boxW), x, 70);
    const span = slotH * 2 ** (r - 1);
    for (const m of list.filter((x2) => x2.round === r).sort((a, b) => a.position - b.position)) {
      const y = top + m.position * span + span / 2 - boxH / 2;
      pos[`${r}:${m.position}`] = { x, y };
      ctx.fillStyle = 'rgba(255,255,255,0.07)'; roundRect(ctx, x, y, boxW, boxH, 8); ctx.fill();
      ctx.strokeStyle = m.status === 'done' || m.status === 'bye' ? accent : 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2; roundRect(ctx, x, y, boxW, boxH, 8); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.moveTo(x + 6, y + boxH / 2); ctx.lineTo(x + boxW - 6, y + boxH / 2); ctx.stroke();
      const rows = [[m.p1, m.score1], [m.status === 'bye' ? 'BYE' : m.p2, m.score2]];
      rows.forEach(([pid, score], i) => {
        const ty = y + (i ? boxH * 0.75 : boxH * 0.25);
        const won = m.winner && pid && m.winner === pid;
        ctx.fillStyle = won ? '#ffffff' : 'rgba(255,255,255,0.6)'; ctx.font = `${won ? 'bold' : '500'} 15px ${FONT}`;
        const label = pid === 'BYE' ? 'BYE' : (pid ? o.name(pid) : 'TBD');
        ctx.fillText(ellipsize(ctx, `${won ? '» ' : ''}${label}`, boxW - 50), x + 10, ty);
        if (m.status === 'done' && score !== null && score !== undefined) { ctx.textAlign = 'right'; ctx.fillText(String(score), x + boxW - 10, ty); ctx.textAlign = 'left'; }
      });
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = `500 11px ${FONT}`; ctx.fillText(`#${m.id ?? ''}`, x + boxW - 34, y - 8);
      if (r > 1) {
        for (const childPos of [m.position * 2, m.position * 2 + 1]) {
          const ch = pos[`${r - 1}:${childPos}`]; if (!ch) continue;
          ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 2; ctx.beginPath();
          ctx.moveTo(ch.x + boxW, ch.y + boxH / 2); ctx.lineTo(ch.x + boxW + gapX / 2, ch.y + boxH / 2); ctx.lineTo(ch.x + boxW + gapX / 2, y + boxH / 2); ctx.lineTo(x, y + boxH / 2); ctx.stroke();
        }
      }
    }
  }
  if (o.champion) {
    const fin = pos[`${rounds}:0`]; const x = 20 + rounds * (boxW + gapX) - gapX / 2;
    if (fin) {
      ctx.fillStyle = accent; roundRect(ctx, x, fin.y, boxW - 20, boxH, 10); ctx.fill();
      ctx.fillStyle = '#111'; ctx.font = `bold 18px ${FONT}`; ctx.fillText(ellipsize(ctx, o.name(o.champion), boxW - 40), x + 10, fin.y + boxH / 2);
    }
  }
  return c.toBuffer('image/png');
}


function centerText(ctx, text, x, y, maxW, size, color, weight = 'bold', minSize = 16) {
  fitText(ctx, text, maxW, size, minSize, weight); dir(ctx, text); ctx.textAlign = 'center'; ctx.fillStyle = color;
  ctx.fillText(ellipsize(ctx, String(text), maxW), x, y);
}
function backdrop(ctx, W, H, accent) {
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#0b0a1a'); g.addColorStop(0.55, '#1b1240'); g.addColorStop(1, '#2a0f3d');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.globalAlpha = 0.18; ctx.strokeStyle = accent; ctx.lineWidth = 2;
  for (let i = -H; i < W; i += 46) { ctx.beginPath(); ctx.moveTo(i, H); ctx.lineTo(i + H, 0); ctx.stroke(); }
  ctx.restore();
  const glow = ctx.createRadialGradient(W / 2, H * 0.42, 10, W / 2, H * 0.42, W * 0.6); glow.addColorStop(0, hex(accent) + '55'); glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = accent; ctx.lineWidth = 6; roundRect(ctx, 12, 12, W - 24, H - 24, 28); ctx.stroke();
}

/**
 * Tournament announcement poster PNG (1200x675). Local rendering, no AI quota.
 * @param {{ name: string, game?: string, prize?: string, starts?: string, players?: string, serverName?: string, accent?: number|string, iconURL?: string }} o
 */
async function tournamentPoster(o) {
  const { createCanvas } = lib();
  const W = 1200; const H = 675; const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const accent = hex(o.accent, '#f5b301');
  backdrop(ctx, W, H, accent);
  const icon = await fetchImage(o.iconURL);
  if (icon) { ctx.save(); ctx.beginPath(); ctx.arc(W / 2, 112, 62, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(icon, W / 2 - 62, 50, 124, 124); ctx.restore(); }
  else { ctx.font = '96px ' + FONT; ctx.textAlign = 'center'; ctx.fillText('🏆', W / 2, 150); }
  centerText(ctx, 'TOURNAMENT • بطولة', W / 2, 220, W - 160, 30, '#00e5ff', '600');
  ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 26; centerText(ctx, o.name || 'Tournament', W / 2, 310, W - 140, 78, '#ffffff', 'bold', 30); ctx.restore();
  if (o.game) centerText(ctx, o.game, W / 2, 365, W - 200, 34, accent, '600');
  const boxes = [['🎁', o.prize || '—'], ['👥', o.players || '—'], ['🗓️', o.starts || '—']];
  const bw = 330; const gap = 30; const x0 = (W - (bw * 3 + gap * 2)) / 2;
  boxes.forEach(([ic, v], i) => {
    const x = x0 + i * (bw + gap);
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; roundRect(ctx, x, 420, bw, 120, 22); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 2; roundRect(ctx, x, 420, bw, 120, 22); ctx.stroke();
    ctx.font = '40px ' + FONT; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.direction = 'ltr'; ctx.fillText(ic, x + bw / 2, 470);
    centerText(ctx, String(v), x + bw / 2, 518, bw - 30, 28, '#ffffff', '600', 14);
  });
  centerText(ctx, (o.serverName || '') + ' • سجّل من الأزرار تحت الرسالة', W / 2, 610, W - 160, 26, 'rgba(255,255,255,0.6)', '600');
  return c.toBuffer('image/png');
}

/**
 * Champion card PNG (1200x675) for a finished tournament. Local rendering, no AI quota.
 * @param {{ name: string, avatarURL?: string, tournament: string, prize?: string, runnerUp?: string, game?: string, serverName?: string, accent?: number|string }} o
 */
async function championCard(o) {
  const { createCanvas } = lib();
  const W = 1200; const H = 675; const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const gold = '#f5c542';
  backdrop(ctx, W, H, hex(o.accent, gold));
  centerText(ctx, '👑 CHAMPION • البطل', W / 2, 92, W - 160, 44, gold, 'bold');
  const cx = W / 2; const cy = 255; const r = 120;
  ctx.save(); ctx.shadowColor = gold; ctx.shadowBlur = 40; ctx.beginPath(); ctx.arc(cx, cy, r + 10, 0, Math.PI * 2); ctx.fillStyle = gold; ctx.fill(); ctx.restore();
  const av = await fetchImage(o.avatarURL);
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  if (av) ctx.drawImage(av, cx - r, cy - r, r * 2, r * 2); else { ctx.fillStyle = '#4c1d95'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); ctx.fillStyle = '#fff'; ctx.font = 'bold 110px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(o.name || '?').charAt(0).toUpperCase(), cx, cy); ctx.textBaseline = 'alphabetic'; }
  ctx.restore();
  ctx.save(); ctx.shadowColor = gold; ctx.shadowBlur = 22; centerText(ctx, o.name || '—', W / 2, 455, W - 160, 70, '#ffffff', 'bold', 28); ctx.restore();
  centerText(ctx, '🏆 ' + (o.tournament || '') + (o.game ? ' — ' + o.game : ''), W / 2, 515, W - 160, 34, '#00e5ff', '600');
  const line = [o.prize ? '🎁 ' + o.prize : null, o.runnerUp ? '🥈 ' + o.runnerUp : null].filter(Boolean).join('     ');
  if (line) centerText(ctx, line, W / 2, 570, W - 160, 28, 'rgba(255,255,255,0.85)', '600');
  centerText(ctx, o.serverName || '', W / 2, 628, W - 160, 24, 'rgba(255,255,255,0.5)', '600');
  return c.toBuffer('image/png');
}


/**
 * Premium member profile card PNG (1200x675) — NEXORA neon identity.
 * @param {{ displayName: string, username?: string, avatarURL?: string, serverName: string,
 *   level: number, rank: number, xpCurrent: number, xpNeeded: number, totalXp: number,
 *   coins: number, messages: number, voiceMinutes: number, wins: number, losses: number,
 *   streak: number, vipTier?: string|null, achievements: string[], accent?: number|string }} o
 */
async function profileCard(o) {
  const { createCanvas } = lib();
  const W = 1200; const H = 675;
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const accent = hex(o.accent, '#7c4dff');
  const cyan = '#00e5ff';

  // --- backdrop: deep navy/violet gradient, circuit traces, glow orbs
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070b1d'); bg.addColorStop(0.5, '#101736'); bg.addColorStop(1, '#1d0f38');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const orb = (x, y, r, color) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, color); g.addColorStop(1, 'transparent'); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2); };
  orb(180, 120, 420, 'rgba(124,77,255,0.35)');
  orb(1080, 580, 460, 'rgba(0,229,255,0.22)');
  // circuit traces (deterministic pseudo-random)
  ctx.save(); ctx.strokeStyle = 'rgba(0,229,255,0.14)'; ctx.fillStyle = 'rgba(0,229,255,0.35)'; ctx.lineWidth = 2;
  let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 26; i++) {
    let x = rnd() * W; let y = rnd() * H;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let s = 0; s < 3; s++) { if (rnd() > 0.5) x += (rnd() - 0.5) * 260; else y += (rnd() - 0.5) * 160; ctx.lineTo(x, y); }
    ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // frame
  const frame = ctx.createLinearGradient(0, 0, W, H); frame.addColorStop(0, accent); frame.addColorStop(0.5, cyan); frame.addColorStop(1, accent);
  ctx.strokeStyle = frame; ctx.lineWidth = 5; roundRect(ctx, 14, 14, W - 28, H - 28, 30); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1.5; roundRect(ctx, 26, 26, W - 52, H - 52, 24); ctx.stroke();

  // --- header brand
  ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = `bold 30px ${FONT}`; ctx.fillStyle = '#ffffff';
  ctx.fillText('NEX', 56, 76);
  const nexW = ctx.measureText('NEX').width;
  ctx.fillStyle = cyan; ctx.fillText('ORA', 56 + nexW, 76);
  ctx.font = `600 19px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.55)';
  dir(ctx, o.serverName); ctx.fillText(ellipsize(ctx, o.serverName, 520), 56, 106);
  // rank pill (top right)
  const rankText = `#${o.rank}`;
  ctx.font = `bold 34px ${FONT}`; ctx.direction = 'ltr';
  const rw = ctx.measureText(rankText).width + 56;
  const pillGrad = ctx.createLinearGradient(W - 56 - rw, 0, W - 56, 0); pillGrad.addColorStop(0, accent); pillGrad.addColorStop(1, cyan);
  ctx.fillStyle = pillGrad; roundRect(ctx, W - 56 - rw, 44, rw, 58, 29); ctx.fill();
  ctx.fillStyle = '#0b0f1e'; ctx.textAlign = 'center'; ctx.fillText(rankText, W - 56 - rw / 2, 86);
  ctx.font = `600 17px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillText('RANK • الترتيب', W - 56 - rw / 2, 128);

  // --- avatar with double neon ring + level badge
  const cx = 215; const cy = 300; const r = 128;
  ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 46;
  ctx.beginPath(); ctx.arc(cx, cy, r + 12, 0, Math.PI * 2); ctx.fillStyle = frame; ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r + 5, 0, Math.PI * 2); ctx.fillStyle = '#0b0f1e'; ctx.fill();
  const avatar = o.avatarImage || await fetchImage(o.avatarURL);
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  if (avatar) ctx.drawImage(avatar, cx - r, cy - r, r * 2, r * 2);
  else { ctx.fillStyle = accent; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); ctx.fillStyle = '#fff'; ctx.font = `bold 120px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(o.displayName || '?').charAt(0).toUpperCase(), cx, cy); ctx.textBaseline = 'alphabetic'; }
  ctx.restore();
  // level badge overlapping avatar bottom
  const badgeW = 170; const badgeX = cx - badgeW / 2; const badgeY = cy + r - 30;
  ctx.save(); ctx.shadowColor = cyan; ctx.shadowBlur = 24;
  ctx.fillStyle = '#0d1330'; roundRect(ctx, badgeX, badgeY, badgeW, 56, 28); ctx.fill(); ctx.restore();
  ctx.strokeStyle = cyan; ctx.lineWidth = 2.5; roundRect(ctx, badgeX, badgeY, badgeW, 56, 28); ctx.stroke();
  ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.font = `bold 30px ${FONT}`; ctx.fillStyle = '#ffffff';
  ctx.fillText(`LVL ${o.level}`, cx, badgeY + 40);

  // --- name block
  const left = 400; const maxW = W - left - 56;
  ctx.textAlign = 'left';
  ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 20;
  ctx.fillStyle = '#ffffff'; fitText(ctx, o.displayName, maxW, 66, 28); dir(ctx, o.displayName);
  ctx.fillText(ellipsize(ctx, o.displayName, maxW), left, 238); ctx.restore();
  ctx.direction = 'ltr'; ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = `500 26px ${FONT}`;
  const sub = [o.username ? `@${o.username}` : null, o.vipTier ? `💎 VIP ${String(o.vipTier).toUpperCase()}` : null].filter(Boolean).join('   •   ');
  if (sub) ctx.fillText(ellipsize(ctx, sub, maxW), left, 280);

  // --- XP progress bar
  const ratio = o.xpNeeded > 0 ? Math.min(1, o.xpCurrent / o.xpNeeded) : 0;
  ctx.font = `600 22px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText(`XP  ${Number(o.xpCurrent).toLocaleString('en-US')} / ${Number(o.xpNeeded).toLocaleString('en-US')}`, left, 332);
  ctx.textAlign = 'right'; ctx.fillStyle = cyan; ctx.font = `bold 24px ${FONT}`;
  ctx.fillText(`${Math.round(ratio * 100)}%`, left + maxW, 332); ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(ctx, left, 348, maxW, 26, 13); ctx.fill();
  if (ratio > 0) {
    const barGrad = ctx.createLinearGradient(left, 0, left + maxW, 0); barGrad.addColorStop(0, accent); barGrad.addColorStop(1, cyan);
    ctx.save(); ctx.shadowColor = cyan; ctx.shadowBlur = 16; ctx.fillStyle = barGrad;
    roundRect(ctx, left, 348, Math.max(26, maxW * ratio), 26, 13); ctx.fill(); ctx.restore();
  }

  // --- stat boxes (2 rows x 3)
  const fmt = (n) => Number(n || 0).toLocaleString('en-US');
  const stats = [
    ['🪙', fmt(o.coins), 'نقاط • Coins'],
    ['✨', fmt(o.totalXp), 'مجموع XP'],
    ['💬', fmt(o.messages), 'رسائل'],
    ['🔊', `${fmt(o.voiceMinutes)}د`, 'صوت • Voice'],
    ['🏆', `${fmt(o.wins)}W / ${fmt(o.losses)}L`, 'فوز / خسارة'],
    ['🔥', fmt(o.streak), 'أيام متتالية'],
  ];
  const bw = (maxW - 2 * 18) / 3; const bh = 104;
  stats.forEach(([icon, value, label], i) => {
    const x = left + (i % 3) * (bw + 18); const y = 404 + Math.floor(i / 3) * (bh + 16);
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; roundRect(ctx, x, y, bw, bh, 18); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1.5; roundRect(ctx, x, y, bw, bh, 18); ctx.stroke();
    ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.font = `34px ${FONT}`; ctx.fillStyle = '#fff';
    ctx.fillText(icon, x + 18, y + 46);
    fitText(ctx, value, bw - 84, 34, 18); ctx.fillStyle = '#ffffff';
    ctx.fillText(ellipsize(ctx, value, bw - 84), x + 66, y + 46);
    ctx.font = `600 19px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.55)'; dir(ctx, label);
    ctx.fillText(ellipsize(ctx, label, bw - 36), x + 18, y + 82);
  });

  // --- achievements row (bottom left, under avatar)
  const ach = (o.achievements || []).slice(0, 4);
  if (ach.length) {
    ctx.textAlign = 'center'; ctx.font = `bold 20px ${FONT}`; ctx.fillStyle = cyan; ctx.direction = 'ltr';
    ctx.fillText('ACHIEVEMENTS • الإنجازات', cx, 518);
    ach.forEach((a, i) => {
      ctx.font = `600 21px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.88)'; dir(ctx, a); ctx.textAlign = 'center';
      ctx.fillText(ellipsize(ctx, a, 320), cx, 550 + i * 28);
    });
  }
  return c.toBuffer('image/png');
}

/**
 * Level-up card PNG (1200x675) — same NEXORA neon identity as the profile card.
 * @param {{ displayName: string, username?: string, avatarURL?: string, avatarImage?: any,
 *   serverName: string, oldLevel: number, newLevel: number, xpCurrent: number, xpNeeded: number,
 *   totalXp: number, coins: number, accent?: number|string }} o
 */
async function levelUpCard(o) {
  const { createCanvas } = lib();
  const W = 1200; const H = 675;
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const accent = hex(o.accent, '#7c4dff');
  const cyan = '#00e5ff';
  const gold = '#f5c542';

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070b1d'); bg.addColorStop(0.5, '#101736'); bg.addColorStop(1, '#1d0f38');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const orb = (x, y, r, color) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, color); g.addColorStop(1, 'transparent'); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2); };
  orb(180, 120, 420, 'rgba(124,77,255,0.35)');
  orb(1080, 580, 460, 'rgba(0,229,255,0.22)');
  orb(600, 330, 380, 'rgba(245,197,66,0.14)');
  ctx.save(); ctx.strokeStyle = 'rgba(0,229,255,0.14)'; ctx.fillStyle = 'rgba(0,229,255,0.35)'; ctx.lineWidth = 2;
  let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 26; i++) {
    let x = rnd() * W; let y = rnd() * H;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let s = 0; s < 3; s++) { if (rnd() > 0.5) x += (rnd() - 0.5) * 260; else y += (rnd() - 0.5) * 160; ctx.lineTo(x, y); }
    ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  const frame = ctx.createLinearGradient(0, 0, W, H); frame.addColorStop(0, accent); frame.addColorStop(0.5, cyan); frame.addColorStop(1, accent);
  ctx.strokeStyle = frame; ctx.lineWidth = 5; roundRect(ctx, 14, 14, W - 28, H - 28, 30); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1.5; roundRect(ctx, 26, 26, W - 52, H - 52, 24); ctx.stroke();

  ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = `bold 30px ${FONT}`; ctx.fillStyle = '#ffffff'; ctx.fillText('NEX', 56, 76);
  ctx.fillStyle = cyan; ctx.fillText('ORA', 56 + ctx.measureText('NEX').width, 76);
  ctx.font = `600 19px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.55)';
  dir(ctx, o.serverName); ctx.fillText(ellipsize(ctx, o.serverName, 520), 56, 106);
  ctx.save(); ctx.shadowColor = gold; ctx.shadowBlur = 22;
  centerText(ctx, '⭐ LEVEL UP • ترقية مستوى', W / 2, 96, 620, 44, gold, 'bold', 24); ctx.restore();

  const cx = 215; const cy = 320; const r = 128;
  ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 46;
  ctx.beginPath(); ctx.arc(cx, cy, r + 12, 0, Math.PI * 2); ctx.fillStyle = frame; ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r + 5, 0, Math.PI * 2); ctx.fillStyle = '#0b0f1e'; ctx.fill();
  const avatar = o.avatarImage || await fetchImage(o.avatarURL);
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  if (avatar) ctx.drawImage(avatar, cx - r, cy - r, r * 2, r * 2);
  else { ctx.fillStyle = accent; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); ctx.fillStyle = '#fff'; ctx.font = `bold 120px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(o.displayName || '?').charAt(0).toUpperCase(), cx, cy); ctx.textBaseline = 'alphabetic'; }
  ctx.restore();
  const badgeW = 190; const badgeX = cx - badgeW / 2; const badgeY = cy + r - 30;
  ctx.save(); ctx.shadowColor = gold; ctx.shadowBlur = 24;
  ctx.fillStyle = '#0d1330'; roundRect(ctx, badgeX, badgeY, badgeW, 56, 28); ctx.fill(); ctx.restore();
  ctx.strokeStyle = gold; ctx.lineWidth = 2.5; roundRect(ctx, badgeX, badgeY, badgeW, 56, 28); ctx.stroke();
  ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.font = `bold 30px ${FONT}`; ctx.fillStyle = '#ffffff';
  ctx.fillText(`LVL ${o.newLevel}`, cx, badgeY + 40);

  const left = 400; const maxW = W - left - 56;
  ctx.textAlign = 'left';
  ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 20;
  ctx.fillStyle = '#ffffff'; fitText(ctx, o.displayName, maxW, 64, 28); dir(ctx, o.displayName);
  ctx.fillText(ellipsize(ctx, o.displayName, maxW), left, 238); ctx.restore();
  if (o.username) { ctx.direction = 'ltr'; ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = `500 26px ${FONT}`; ctx.fillText(ellipsize(ctx, `@${o.username}`, maxW), left, 280); }

  // old → new level pills
  ctx.direction = 'ltr'; ctx.textAlign = 'center';
  const pill = (x, w, text, fill, fg) => { ctx.fillStyle = fill; roundRect(ctx, x, 316, w, 64, 32); ctx.fill(); ctx.fillStyle = fg; ctx.font = `bold 34px ${FONT}`; ctx.fillText(text, x + w / 2, 359); };
  pill(left, 210, `LVL ${o.oldLevel}`, 'rgba(255,255,255,0.10)', 'rgba(255,255,255,0.75)');
  ctx.fillStyle = gold; ctx.font = `bold 44px ${FONT}`; ctx.fillText('➜', left + 252, 362);
  ctx.save(); ctx.shadowColor = gold; ctx.shadowBlur = 20;
  const grad = ctx.createLinearGradient(left + 300, 0, left + 540, 0); grad.addColorStop(0, accent); grad.addColorStop(1, cyan);
  pill(left + 300, 240, `LVL ${o.newLevel}`, grad, '#0b0f1e'); ctx.restore();
  ctx.font = `bold 30px ${FONT}`; ctx.fillStyle = gold; ctx.textAlign = 'left';
  ctx.fillText(`+${Number(o.coins || 0).toLocaleString('en-US')} 🪙`, left + 566, 359);

  const ratio = o.xpNeeded > 0 ? Math.min(1, o.xpCurrent / o.xpNeeded) : 0;
  ctx.font = `600 22px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.textAlign = 'left';
  ctx.fillText(`XP  ${Number(o.xpCurrent).toLocaleString('en-US')} / ${Number(o.xpNeeded).toLocaleString('en-US')}   •   ${Number(o.totalXp || 0).toLocaleString('en-US')} XP`, left, 438);
  ctx.textAlign = 'right'; ctx.fillStyle = cyan; ctx.font = `bold 24px ${FONT}`;
  ctx.fillText(`${Math.round(ratio * 100)}%`, left + maxW, 438); ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(ctx, left, 454, maxW, 26, 13); ctx.fill();
  if (ratio > 0) {
    const barGrad = ctx.createLinearGradient(left, 0, left + maxW, 0); barGrad.addColorStop(0, accent); barGrad.addColorStop(1, cyan);
    ctx.save(); ctx.shadowColor = cyan; ctx.shadowBlur = 16; ctx.fillStyle = barGrad;
    roundRect(ctx, left, 454, Math.max(26, maxW * ratio), 26, 13); ctx.fill(); ctx.restore();
  }
  centerText(ctx, '🎉 مبروك! واصل التقدم • Keep going!', left + maxW / 2, 552, maxW, 32, '#ffffff', 'bold', 20);
  centerText(ctx, 'NEXORA • Fortnite • Free Fire • GTA • Roblox', W / 2, 628, W - 160, 22, 'rgba(255,255,255,0.45)', '600');
  return c.toBuffer('image/png');
}

module.exports = { welcomeCard, bracketImage, tournamentPoster, championCard, profileCard, levelUpCard, fetchImage, lib };

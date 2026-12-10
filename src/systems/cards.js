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
 * Welcome card PNG (1024x400).
 * @param {{ avatarURL?: string, displayName: string, username?: string, memberCount: number, serverName: string,
 *           title: string, subtitle: string, accent?: number|string, avatarImage?: any }} o
 */
async function welcomeCard(o) {
  const { createCanvas } = lib();
  const W = 1024; const H = 400;
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const accent = hex(o.accent, '#7c4dff');

  // background: dark gradient + neon diagonal stripes + grid
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0b0f1e'); bg.addColorStop(0.55, '#141a33'); bg.addColorStop(1, '#25103a');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,0.04)'; ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.save(); ctx.globalAlpha = 0.18;
  for (let i = 0; i < 5; i++) { ctx.fillStyle = i % 2 ? '#00e5ff' : accent; ctx.beginPath(); ctx.moveTo(620 + i * 90, 0); ctx.lineTo(680 + i * 90, 0); ctx.lineTo(480 + i * 90, H); ctx.lineTo(420 + i * 90, H); ctx.closePath(); ctx.fill(); }
  ctx.restore();
  // frame
  const frame = ctx.createLinearGradient(0, 0, W, 0); frame.addColorStop(0, accent); frame.addColorStop(1, '#00e5ff');
  ctx.strokeStyle = frame; ctx.lineWidth = 6; ctx.strokeRect(12, 12, W - 24, H - 24);

  // avatar with glowing ring
  const cx = 200; const cy = H / 2; const r = 120;
  ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 40;
  ctx.beginPath(); ctx.arc(cx, cy, r + 10, 0, Math.PI * 2); ctx.fillStyle = frame; ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, Math.PI * 2); ctx.fillStyle = '#0b0f1e'; ctx.fill();
  const avatar = o.avatarImage || await fetchImage(o.avatarURL);
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
  if (avatar) ctx.drawImage(avatar, cx - r, cy - r, r * 2, r * 2);
  else { ctx.fillStyle = accent; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); ctx.fillStyle = '#fff'; ctx.font = `bold 110px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(o.displayName || '?').charAt(0).toUpperCase(), cx, cy); }
  ctx.restore();

  // text block
  const left = 370; const maxW = W - left - 50;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#00e5ff'; fitText(ctx, o.title, maxW, 34, 18, '600'); dir(ctx, o.title); ctx.fillText(ellipsize(ctx, o.title, maxW), left, 130);
  ctx.fillStyle = '#ffffff'; fitText(ctx, o.displayName, maxW, 64, 26); dir(ctx, o.displayName); ctx.save(); ctx.shadowColor = accent; ctx.shadowBlur = 18; ctx.fillText(ellipsize(ctx, o.displayName, maxW), left, 205); ctx.restore();
  if (o.username && o.username !== o.displayName) { ctx.direction = 'ltr'; ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = `500 24px ${FONT}`; ctx.fillText(ellipsize(ctx, `@${o.username}`, maxW), left, 242); }
  // member number pill
  ctx.direction = 'ltr';
  ctx.font = `bold 28px ${FONT}`;
  const pill = `#${o.memberCount}`; const pw = ctx.measureText(pill).width + 40;
  ctx.fillStyle = accent; roundRect(ctx, left, 268, pw, 48, 24); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(pill, left + 20, 302);
  ctx.fillStyle = 'rgba(255,255,255,0.85)'; fitText(ctx, o.subtitle, maxW - pw - 20, 26, 14, '600'); dir(ctx, o.subtitle); ctx.fillText(ellipsize(ctx, o.subtitle, maxW - pw - 20), left + pw + 18, 302);
  ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.font = `600 22px ${FONT}`; dir(ctx, o.serverName); ctx.fillText(ellipsize(ctx, o.serverName, maxW), left, 356);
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

module.exports = { welcomeCard, bracketImage, fetchImage, lib };

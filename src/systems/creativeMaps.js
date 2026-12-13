'use strict';
/** Creative map code library (/map add|search|list|remove): code (1234-5678-9012), name, type (aim, boxfight, 1v1, zonewars ...). */
const repo = require('../db/repositories');
const embeds = require('../utils/embeds');
const { t } = require('../utils/i18n');
const games = require('../config/games');
const kalja = require('./kalja');
const { UserError } = require('../utils/errors');

const TYPES = [
  { value: 'aim', name: '🎯 Aim / Aim Trainer' }, { value: 'boxfight', name: '📦 Box Fight' }, { value: '1v1', name: '⚔️ 1v1' }, { value: 'zonewars', name: '🌀 Zone Wars' },
  { value: 'edit', name: '✏️ Edit Course' }, { value: 'deathrun', name: '💀 Deathrun' }, { value: 'parkour', name: '🏃 Parkour' }, { value: 'fun', name: '🎉 Fun / Party' }, { value: 'other', name: '🗺️ Other' },
];
const TYPE_VALUES = TYPES.map((x) => x.value);
const PAGE = 10; const MAX_PER_USER = 50;
const isStaff = kalja.isAdmin;

/** Pure: "123456789012", "1234 5678 9012", "1234-5678-9012" → "1234-5678-9012". Throws UserError('map.badCode'). */
function normalizeCode(input) {
  const digits = String(input || '').replace(/[\s-]/g, '');
  if (!/^\d{12}$/.test(digits)) throw new UserError('map.badCode');
  return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
}
const cleanText = (s, max) => String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const typeLabel = (v) => TYPES.find((x) => x.value === v)?.name || v;

function add(g, userId, { code, name, type, description }) {
  const c = normalizeCode(code);
  const n = cleanText(name, 60);
  if (!n) throw new UserError('map.badName');
  if (!TYPE_VALUES.includes(type)) throw new UserError('map.badType');
  if (repo.fnpack.maps.countBy(g, userId) >= MAX_PER_USER) throw new UserError('map.limit', { max: MAX_PER_USER });
  if (repo.fnpack.maps.byCode(g, c)) throw new UserError('map.exists', { code: c });
  repo.fnpack.maps.add(g, { code: c, name: n, type, description: cleanText(description, 200) || null, addedBy: userId });
  return repo.fnpack.maps.byCode(g, c);
}

/** Owner or staff only. */
function remove(g, member, codeInput) {
  const c = normalizeCode(codeInput);
  const row = repo.fnpack.maps.byCode(g, c);
  if (!row) throw new UserError('map.notFound', { code: c });
  if (row.added_by !== member.id && !isStaff(member)) throw new UserError('map.cannotRemove');
  repo.fnpack.maps.remove(g, c);
  return row;
}

const line = (g, m) => `🗺️ **${m.name}** — \`${m.code}\` • ${typeLabel(m.type)} • <@${m.added_by}>${m.description ? `\n> ${m.description}` : ''}`;

function listEmbed(g, rows, { title, footer } = {}) {
  const e = embeds.base(g).setColor(games.get('fortnite').color).setTitle(title || t(g, 'map.listTitle'));
  e.setDescription(rows.length ? rows.map((m) => line(g, m)).join('\n') : t(g, 'map.empty'));
  if (footer) e.setFooter({ text: footer });
  return e;
}

function list(g, { type = null, page = 1 } = {}) {
  const total = repo.fnpack.maps.count(g, type); const pages = Math.max(1, Math.ceil(total / PAGE));
  const p = Math.min(Math.max(1, page || 1), pages);
  const rows = repo.fnpack.maps.list(g, { type, limit: PAGE, offset: (p - 1) * PAGE });
  return listEmbed(g, rows, { title: type ? t(g, 'map.listTypeTitle', { type: typeLabel(type) }) : t(g, 'map.listTitle'), footer: t(g, 'map.footer', { page: p, pages, total }) });
}

function search(g, query, { type = null } = {}) {
  const q = String(query || '').trim();
  if (!q && !type) throw new UserError('map.needQuery');
  const rows = q ? repo.fnpack.maps.search(g, q, { type, limit: PAGE }) : repo.fnpack.maps.list(g, { type, limit: PAGE });
  return listEmbed(g, rows, { title: t(g, 'map.searchTitle', { q: q || typeLabel(type) }) });
}

module.exports = { TYPES, TYPE_VALUES, PAGE, MAX_PER_USER, normalizeCode, add, remove, list, search, listEmbed, typeLabel, isStaff };

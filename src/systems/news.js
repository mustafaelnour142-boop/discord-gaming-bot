'use strict';
const Parser = require('rss-parser');
const games = require('../config/games');
const settings = require('../db/repositories/settings');
const { stats } = require('../db/repositories');
const fortniteApi = require('./fortniteApi');
const { t } = require('../utils/i18n');
const embeds = require('../utils/embeds');
const { truncate } = require('../utils/helpers');
const logger = require('../utils/logger');

const parser = new Parser({ timeout: 10_000, headers: { 'User-Agent': 'discord-gaming-bot/1.0' } });
const UPDATE_RE = /(update|patch|version|v\d+\.\d+|تحديث|إصدار|الموسم|season)/i;

/** Fetch normalized news items for a game from its configured source (features 22, 23). */
async function fetchItems(gameId, lang = 'ar') {
  const game = games.get(gameId);
  if (!game?.news) return [];
  const items = [];
  if (game.news.type === 'fortnite-api') items.push(...(await fortniteApi.news(lang).catch((e) => { logger.warn('[news] fortnite-api', e.message); return []; })));
  if (game.news.rss) {
    const feed = await parser.parseURL(game.news.rss).catch((e) => { logger.warn(`[news] rss ${gameId}`, e.message); return null; });
    for (const it of feed?.items?.slice(0, 10) || []) items.push({ id: it.guid || it.link || it.title, title: it.title, body: it.contentSnippet || '', url: it.link, image: it.enclosure?.url || null, date: it.isoDate });
  }
  return items;
}

function itemEmbed(guildId, gameId, item, isUpdate = false) {
  const game = games.get(gameId);
  const e = embeds.base(guildId).setColor(game.color)
    .setAuthor({ name: `${game.emoji} ${game.name[settings.get(guildId).language] || game.name.en} — ${t(guildId, isUpdate ? 'news.updateLabel' : 'news.newsLabel')}` })
    .setTitle(truncate(item.title, 250)).setDescription(truncate(item.body, 1500) || null);
  if (item.url) e.setURL(item.url);
  if (item.image) e.setImage(item.image);
  return e;
}

async function broadcast(client, gameId, item, isUpdate) {
  for (const guild of client.guilds.cache.values()) {
    const s = settings.get(guild.id);
    if (!s.news.enabled || s.news.games?.[gameId] === false) continue;
    const chId = (isUpdate && s.channels.updates) || s.channels.news;
    const ch = chId && guild.channels.cache.get(chId);
    if (!ch?.isTextBased()) continue;
    const ping = [s.news.pingRole && `<@&${s.news.pingRole}>`, isUpdate && s.gameRoles?.[gameId] && `<@&${s.gameRoles[gameId]}>`].filter(Boolean).join(' ');
    await ch.send({ content: ping || undefined, allowedMentions: { roles: [s.news.pingRole, isUpdate && s.gameRoles?.[gameId]].filter(Boolean) }, embeds: [itemEmbed(guild.id, gameId, item, isUpdate)] }).catch((e) => logger.debug('[news] send', e.message));
  }
}

/** Poll all sources; post unseen items. First run seeds silently to avoid flooding. */
async function poll(client) {
  for (const game of games.list()) {
    if (!game.news || game.news.type === 'none') continue;
    const src = `news:${game.id}`;
    const firstRun = !stats.sourceKnown(src);
    const items = await fetchItems(game.id);
    for (const item of items.reverse()) {
      if (!item.id || stats.newsSeen(src, item.id)) continue;
      stats.markNews(src, item.id);
      if (!firstRun) await broadcast(client, game.id, item, UPDATE_RE.test(item.title));
    }
    if (firstRun && !items.length) stats.markNews(src, '__init__');
    // Fortnite build/version update detection
    if (game.news.versionUrl) {
      const b = await fortniteApi.build().catch(() => null);
      const vsrc = `build:${game.id}`;
      if (b && !stats.newsSeen(vsrc, b)) {
        const known = stats.sourceKnown(vsrc);
        stats.markNews(vsrc, b);
        if (known) await broadcast(client, game.id, { id: b, title: t(null, 'news.newVersion', { version: fortniteApi.parseVersion(b) }), body: t(null, 'news.newVersionBody'), url: 'https://www.fortnite.com/news' }, true);
      }
    }
  }
}

module.exports = { fetchItems, itemEmbed, poll, broadcast, UPDATE_RE };

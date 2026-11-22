'use strict';
/**
 * Game registry. To add a new game, add one entry here — roles, LFG, ranks,
 * challenges, news, fun commands and stats all read from this registry.
 *
 * news.type: 'fortnite-api' | 'rss' | 'none'
 * stats.provider: 'fortnite-api' | 'internal'
 */
const games = {
  fortnite: {
    id: 'fortnite',
    name: { ar: 'فورت نايت', en: 'Fortnite' },
    emoji: '🪂',
    color: 0x9d4dbb,
    roleName: 'Fortnite',
    modes: ['Solo', 'Duo', 'Trio', 'Squad', 'Zero Build', 'Ranked', 'Creative', 'Arena'],
    ranks: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Elite', 'Champion', 'Unreal'],
    maxSquad: 4,
    accountLabel: { ar: 'اسم حساب Epic', en: 'Epic account name' },
    news: {
      type: 'fortnite-api',
      newsUrl: 'https://fortnite-api.com/v2/news/br',
      versionUrl: 'https://fortnite-api.com/v2/aes',
      rss: process.env.FORTNITE_RSS_URL || '',
    },
    stats: { provider: 'fortnite-api', url: 'https://fortnite-api.com/v2/stats/br/v2' },
    imagesUrl: 'https://fortnite-api.com/v2/cosmetics/new',
    pois: ['Tilted Towers', 'Pleasant Park', 'Retail Row', 'Salty Springs', 'Lazy Lake', 'Misty Meadows', 'Sweaty Sands', 'Holly Hedges', 'Slurpy Swamp', 'Catty Corner', 'Frenzy Fields', 'Coral Castle'],
  },
  efootball: {
    id: 'efootball',
    name: { ar: 'إي فوتبول', en: 'eFootball' },
    emoji: '⚽',
    color: 0x1e88e5,
    roleName: 'eFootball',
    modes: ['1v1', 'Co-op 2v2', 'Co-op 3v3', 'Event', 'Friend Match', 'Division'],
    ranks: ['Division 10', 'Division 9', 'Division 8', 'Division 7', 'Division 6', 'Division 5', 'Division 4', 'Division 3', 'Division 2', 'Division 1'],
    maxSquad: 3,
    accountLabel: { ar: 'معرّف eFootball (ID)', en: 'eFootball user ID' },
    news: {
      type: 'rss',
      rss: process.env.EFOOTBALL_RSS_URL || 'https://news.google.com/rss/search?q=eFootball&hl=ar&gl=SA&ceid=SA:ar',
    },
    stats: { provider: 'internal' },
    formations: ['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '4-1-2-1-2', '5-2-1-2', '3-4-3', '4-2-2-2'],
    teams: ['Real Madrid', 'FC Barcelona', 'Manchester City', 'Liverpool', 'Bayern München', 'Paris Saint-Germain', 'Inter', 'Juventus', 'Al Hilal', 'Al Nassr', 'Arsenal', 'Bayer Leverkusen'],
  },
};

function list() { return Object.values(games); }
function get(id) { return games[id] || null; }
function choices(lang = 'ar') { return list().map((g) => ({ name: `${g.emoji} ${g.name[lang] || g.name.en}`, value: g.id })); }
function displayName(id, lang = 'ar') { const g = get(id); return g ? `${g.emoji} ${g.name[lang] || g.name.en}` : id; }

module.exports = { games, list, get, choices, displayName };

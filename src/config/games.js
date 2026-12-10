'use strict';
/**
 * Game registry (multi-game: Fortnite, eFootball, EA SPORTS FC, GTA, skate., Free Fire).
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
    info: {
      publisher: 'Epic Games',
      platforms: 'PlayStation • Xbox • PC • Switch • Mobile',
      website: 'https://www.fortnite.com',
      about: { ar: 'باتل رويال من Epic Games: بناء وزيرو بيلد ورانكد وكرييتف.', en: 'Epic Games battle royale: Build, Zero Build, Ranked and Creative.' },
    },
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
    info: {
      publisher: 'KONAMI',
      platforms: 'PlayStation • Xbox • PC • Mobile',
      website: 'https://www.konami.com/efootball',
      about: { ar: 'لعبة كرة القدم المجانية من KONAMI: مباريات أونلاين وأحداث وديفيجنات.', en: 'KONAMI\'s free-to-play football: online matches, events and divisions.' },
    },
    news: {
      type: 'rss',
      rss: process.env.EFOOTBALL_RSS_URL || 'https://news.google.com/rss/search?q=eFootball&hl=ar&gl=SA&ceid=SA:ar',
    },
    stats: { provider: 'internal' },
    formations: ['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '4-1-2-1-2', '5-2-1-2', '3-4-3', '4-2-2-2'],
    teams: ['Real Madrid', 'FC Barcelona', 'Manchester City', 'Liverpool', 'Bayern München', 'Paris Saint-Germain', 'Inter', 'Juventus', 'Al Hilal', 'Al Nassr', 'Arsenal', 'Bayer Leverkusen'],
  },
  fc: {
    id: 'fc',
    name: { ar: 'إي إيه سبورتس إف سي', en: 'EA SPORTS FC' },
    emoji: '🥅',
    color: 0x00c853,
    roleName: 'EA FC',
    modes: ['Ultimate Team', 'Division Rivals', 'FUT Champions', 'Squad Battles', 'Clubs', 'Rush', 'Kick-Off', 'Career Mode'],
    ranks: ['Division 10', 'Division 9', 'Division 8', 'Division 7', 'Division 6', 'Division 5', 'Division 4', 'Division 3', 'Division 2', 'Division 1', 'Elite Division'],
    maxSquad: 4,
    accountLabel: { ar: 'معرّف EA ID', en: 'EA ID' },
    info: {
      publisher: 'EA SPORTS',
      platforms: 'PlayStation • Xbox • PC • Switch',
      website: 'https://www.ea.com/games/ea-sports-fc',
      about: { ar: 'لعبة كرة القدم من EA SPORTS: ألتميت تيم، الرايفلز، كلوبز ووضع المسيرة.', en: 'EA SPORTS football: Ultimate Team, Rivals, Clubs and Career Mode.' },
    },
    news: {
      type: 'rss',
      rss: process.env.FC_RSS_URL || 'https://news.google.com/rss/search?q=EA%20SPORTS%20FC&hl=ar&gl=SA&ceid=SA:ar',
    },
    stats: { provider: 'internal' },
    formations: ['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '4-1-2-1-2', '5-2-1-2', '3-4-2-1', '4-3-2-1', '4-2-2-2', '4-4-1-1'],
    teams: ['Real Madrid', 'FC Barcelona', 'Manchester City', 'Liverpool', 'Arsenal', 'Bayern München', 'Paris Saint-Germain', 'Inter', 'AC Milan', 'Juventus', 'Borussia Dortmund', 'Atlético de Madrid', 'Al Hilal', 'Al Nassr', 'Al Ittihad'],
  },
  gta: {
    id: 'gta',
    name: { ar: 'جي تي إيه 6 / أونلاين', en: 'GTA 6 / GTA Online' },
    emoji: '🚗',
    color: 0xf5a623,
    roleName: 'GTA',
    modes: ['GTA Online Free Roam', 'Heists', 'Races', 'Missions', 'Roleplay (RP)', 'Crew', 'GTA 6 Story'],
    ranks: ['Rank 1-49', 'Rank 50-99', 'Rank 100-199', 'Rank 200-499', 'Rank 500+'],
    maxSquad: 4,
    accountLabel: { ar: 'اسم Rockstar / PSN / Xbox', en: 'Rockstar / PSN / Xbox name' },
    info: {
      publisher: 'Rockstar Games',
      platforms: 'PlayStation • Xbox • PC (GTA Online)',
      website: 'https://www.rockstargames.com/VI',
      about: { ar: 'سلسلة Grand Theft Auto من Rockstar: GTA 6 الجديدة، وGTA Online للهايستات والسباقات والرول بلاي.', en: 'Rockstar\'s Grand Theft Auto: the new GTA 6 plus GTA Online heists, races and roleplay.' },
    },
    news: {
      type: 'rss',
      rss: process.env.GTA_RSS_URL || 'https://news.google.com/rss/search?q=GTA%206&hl=ar&gl=SA&ceid=SA:ar',
    },
    stats: { provider: 'internal' },
    activities: ['Cayo Perico Heist', 'Diamond Casino Heist', 'Doomsday Heist', 'Street Race', 'Stunt Race', 'Contact Missions', 'Business Sell Mission', 'Bounty Hunting', 'Survival', 'Free Roam Car Meet', 'Roleplay Server Night', 'Crew Photo Session'],
  },
  skate: {
    id: 'skate',
    name: { ar: 'سكيت', en: 'skate.' },
    emoji: '🛹',
    color: 0xff3d00,
    roleName: 'Skate',
    modes: ['Free Skate', 'Sessions', 'Challenges', 'Spot Battles', 'Throwdowns', 'Crew'],
    ranks: ['Beginner', 'Amateur', 'Sponsored', 'Pro', 'Legend'],
    maxSquad: 4,
    accountLabel: { ar: 'اسم حساب EA', en: 'EA account name' },
    info: {
      publisher: 'EA (Full Circle)',
      platforms: 'PlayStation • Xbox • PC',
      website: 'https://www.ea.com/games/skate/skate',
      about: { ar: 'لعبة التزلج المجانية skate. من EA: تريكات، سبوتات، سشنات مع الأصدقاء في سان فانستردام.', en: 'EA\'s free-to-play skate.: tricks, spots and sessions with friends in San Vansterdam.' },
    },
    news: {
      type: 'rss',
      rss: process.env.SKATE_RSS_URL || 'https://news.google.com/rss/search?q=%22skate.%22%20EA%20game&hl=en-US&gl=US&ceid=US:en',
    },
    stats: { provider: 'internal' },
    tricks: ['Kickflip', 'Heelflip', 'Tre Flip (360 Flip)', 'Varial Kickflip', 'Hardflip', 'Laser Flip', 'Pop Shove-it', 'Nollie Flip', 'Impossible', '50-50 Grind', '5-0 Grind', 'Crooked Grind', 'Boardslide', 'Nosegrind', 'Manual', 'Darkslide', 'Late Flip', 'Casper Flip'],
  },
  freefire: {
    id: 'freefire',
    name: { ar: 'فري فاير', en: 'Free Fire' },
    emoji: '🔥',
    color: 0xff6f00,
    roleName: 'Free Fire',
    modes: ['Battle Royale', 'Clash Squad', 'Ranked BR', 'Ranked CS', 'Lone Wolf', 'Custom Room'],
    ranks: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Heroic', 'Master', 'Grandmaster'],
    maxSquad: 4,
    accountLabel: { ar: 'معرّف Free Fire (UID)', en: 'Free Fire UID' },
    info: {
      publisher: 'Garena',
      platforms: 'Android • iOS',
      website: 'https://ff.garena.com',
      about: { ar: 'باتل رويال الجوال من Garena: باتل رويال وكلاش سكواد ورانكد.', en: 'Garena\'s mobile battle royale: BR, Clash Squad and Ranked.' },
    },
    news: {
      type: 'rss',
      rss: process.env.FREEFIRE_RSS_URL || 'https://news.google.com/rss/search?q=Free%20Fire%20Garena&hl=ar&gl=SA&ceid=SA:ar',
    },
    stats: { provider: 'internal' },
    pois: ['Clock Tower', 'Peak', 'Bimasakti Strip', 'Pochinok', 'Mill', 'Factory', 'Mars Electric', 'Hangar', 'Rim Nam Village', 'Cape Town', 'Observatory', 'Katulistiwa', 'Shipyard', 'Plantation'],
  },
};

function list() { return Object.values(games); }
function get(id) { return games[id] || null; }
function choices(lang = 'ar') { return list().map((g) => ({ name: `${g.emoji} ${g.name[lang] || g.name.en}`, value: g.id })); }
/** Games that have a given optional data list (e.g. 'pois', 'formations', 'tricks'). */
function withData(key) { return list().filter((g) => Array.isArray(g[key]) && g[key].length); }
function choicesWith(key, lang = 'ar') { return withData(key).map((g) => ({ name: `${g.emoji} ${g.name[lang] || g.name.en}`, value: g.id })); }
function displayName(id, lang = 'ar') { const g = get(id); return g ? `${g.emoji} ${g.name[lang] || g.name.en}` : id; }

module.exports = { games, list, get, choices, choicesWith, withData, displayName };

'use strict';
/**
 * Game registry (Fortnite, GTA, Free Fire, Roblox).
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
  roblox: {
    id: 'roblox',
    name: { ar: 'روبلوكس', en: 'Roblox' },
    emoji: '🧱',
    color: 0xe2231a,
    roleName: 'Roblox',
    modes: ['Blox Fruits', 'Brookhaven RP', 'Adopt Me!', 'DOORS', 'Arsenal', 'Tower of Hell', 'Pet Simulator 99', 'Dress to Impress', 'Blade Ball', 'Private Server'],
    ranks: ['Level 1-99', 'Level 100-499', 'Level 500-999', 'Level 1000-1999', 'Level 2000+ (Max)'],
    maxSquad: 6,
    accountLabel: { ar: 'اسم حساب Roblox', en: 'Roblox username' },
    info: {
      publisher: 'Roblox Corporation',
      platforms: 'PC • Mobile • Xbox • PlayStation • VR',
      website: 'https://www.roblox.com',
      about: { ar: 'منصة ألعاب روبلوكس: Blox Fruits وBrookhaven وAdopt Me وDOORS وآلاف التجارب، وسيرفرات خاصة للعب مع الأصحاب.', en: 'Roblox platform: Blox Fruits, Brookhaven, Adopt Me, DOORS and thousands of experiences, with private servers to play with friends.' },
    },
    news: {
      type: 'rss',
      rss: process.env.ROBLOX_RSS_URL || 'https://news.google.com/rss/search?q=Roblox+Blox+Fruits+update&hl=ar&gl=SA&ceid=SA:ar',
    },
    stats: { provider: 'internal' },
    activities: ['Blox Fruits Raid', 'Blox Fruits Sea Event', 'Brookhaven RP Night', 'DOORS Run', 'Arsenal 1v1', 'Tower of Hell Race', 'Pet Simulator Trading', 'Dress to Impress Contest', 'Private Server Party', 'Obby Challenge'],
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

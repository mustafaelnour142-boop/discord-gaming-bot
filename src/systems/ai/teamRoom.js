'use strict';
/**
 * «غرفة-الفريق» — a private staff-only room where the AI team talks to itself
 * in the open (for staff eyes only): who asked whom, who handed a task to a
 * teammate because it could not do it / it is not its job, and how it ended.
 * Auto-created in every guild (adopted by name if staff made one by hand,
 * never duplicated), dashboard-controlled under aiAdmin.teamRoom.
 * Anti-spam by design: events are coalesced into one message, identical lines
 * are deduped, and a per-hour message cap drops the rest with a summary line.
 * No mentions ever; reasons are sanitized (no keys, no raw provider errors).
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const logger = require('../../utils/logger');

const CHANNEL_NAME = 'غرفة-الفريق';
const CHANNEL_NAMES = ['غرفه-الفريق', 'غرفه-فريق-الذكاء', 'فريق-الذكاء', 'ai-team', 'ai-team-room'];
const FLUSH_MS = 8_000;
const DEDUPE_MS = 10 * 60_000;
const MAX_LINES = 12;

/**
 * Identity per teammate, so staff always know WHO is speaking even though one
 * bot account posts everything: each message goes through a channel webhook
 * with that member's own username + avatar, and a matching embed colour.
 * Avatars are stable generated robots (one seed per member, no uploads).
 */
const IDENTITY = {
  gemini: { emoji: '💎', color: 0x4285f4, seed: 'nexora-gemini' },
  gemini2: { emoji: '🛡️', color: 0x8b5cf6, seed: 'nexora-admin' },
  groq: { emoji: '⚡', color: 0xf55036, seed: 'nexora-groq' },
  ovhcloud: { emoji: '🚀', color: 0x00b3a4, seed: 'nexora-ovhcloud' },
  sambanova: { emoji: '📊', color: 0xff8a00, seed: 'nexora-sambanova' },
  openrouter: { emoji: '✍️', color: 0x2ecc71, seed: 'nexora-openrouter' },
  mistral: { emoji: '🌍', color: 0xff7000, seed: 'nexora-mistral' },
  kilo: { emoji: '🤗', color: 0xffd21e, seed: 'nexora-kilo' },
  system: { emoji: '🧠', color: 0x5865f2, seed: 'nexora-team' },
};
const identityOf = (id) => IDENTITY[id] || IDENTITY.system;
const avatarOf = (id) => 'https://api.dicebear.com/9.x/bottts-neutral/png?seed=' + identityOf(id).seed;
/** Display name in the room: emoji + name + job, e.g. «⚡ Groq السريع — تصنيف الشتائم». */
function displayName(id) {
  const { MEMBERS, TASKS } = require('./team');
  const m = MEMBERS[id];
  if (!m) return identityOf(id).emoji + ' فريق الذكاء';
  const job = TASKS[m.primary]?.label || m.role;
  return `${identityOf(id).emoji} ${m.name} — ${job}`.slice(0, 80);
}

const norm = (s) => String(s || '').toLowerCase()
  .replace(/[ً-ٰٟ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const canonical = (name) => norm(name).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
const isTeamRoomName = (name) => CHANNEL_NAMES.includes(canonical(name));
const isText = (c) => Boolean(c) && (c.type === ChannelType.GuildText || c.type === undefined);

function cfgOf(settingsObj) {
  const t = settingsObj?.aiAdmin?.teamRoom || {};
  return {
    enabled: t.enabled !== false,
    channelId: t.channelId || null,
    verbosity: t.verbosity === 'all' ? 'all' : 'handoffs',
    maxPerHour: Math.min(120, Math.max(1, Number(t.maxPerHour) || 20)),
    staffCanChat: t.staffCanChat !== false, // default ON: staff ask in the room; a called member answers alone, no call = whole team
  };
}

/** Pure: overwrites — @everyone blind, staff roles watch (chat only if allowed), bot talks. */
function channelOverwrites(guild, botId, settingsObj) {
  const cfg = cfgOf(settingsObj);
  // ManageRoles/ManageChannels included: a co-owner whose role only carries
  // those (no Administrator/ManageGuild) is still staff and must SEE the room.
  const staffPerms = [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.BanMembers, PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels];
  const configured = new Set([...(settingsObj?.roles?.admin || []), ...(settingsObj?.roles?.mod || [])].map(String));
  const overwrites = [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] }];
  if (botId) overwrites.push({ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageMessages] });
  for (const role of guild.roles.cache.values()) {
    if (role.id === guild.roles.everyone.id || role.managed) continue;
    const hasStaffPerm = role.permissions?.any ? role.permissions.any(staffPerms)
      : role.permissions?.has ? staffPerms.some((f) => role.permissions.has(f)) : false;
    if (configured.has(String(role.id)) || hasStaffPerm) {
      overwrites.push({ id: role.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory,
          ...(cfg.staffCanChat ? [PermissionFlagsBits.SendMessages] : [])],
        ...(cfg.staffCanChat ? {} : { deny: [PermissionFlagsBits.SendMessages] }) });
    }
  }
  return overwrites;
}

function introText() {
  const { MEMBERS, IDS } = require('./team');
  return [
    '🧠 **غرفة فريق الذكاء** — قناة خاصة بالإدارة فقط، تشوفون فيها فريق الـAI وهو يشتغل مع بعض.',
    'كل واحد فينا له شغله، ولو واحد ما قدر يعمل شيء أو الشغل مش شغله، بيطلب من زميله اللي يقدر هنا:',
    ...IDS.map((id) => `• **${MEMBERS[id].name}**: ${MEMBERS[id].desc}`),
    'كل واحد فينا بيظهر باسمه ودوره وأيقونته ولونه، فتعرفون مين سأل مين ومين رد. وتقدرون تسألونا هنا: اكتبوا بدون نداء وكل واحد فينا بيرد باسمه ومن تخصصه، أو نادوا واحدًا باسمه (يا برق مثلًا) فيرد هو بس، وسؤال موجه للي يخصه بالمعنى يرد عليه صاحبه بس والباقي يسكت.' + '\n' + ' الرسائل مجمّعة ومحدودة العدد عشان ما تزعجكم، وتقدرون تتحكمون فيها من الداشبورد (مساعد الإدارة ← غرفة فريق الذكاء).',
    '🎙️ وكل واحد فينا له اسم عربي وصوت وشخصية ويقدر ييجي الروم الصوتي: ادخلوا روم صوتي ونادوا هنا «يا برق تعال الروم عايزك في موضوع…» فييجي على طول بصوته. الأسماء: نُور، حازم، برق، سهم، بصير، بيان، ترجمان، حزّورة. أو بالأمر /voice-ai summon.',
  ].join('\n');
}

const registry = new Map(); // guildId -> guild (set by ensureChannel; report() has only the id)
const queues = new Map(); // guildId -> { lines: [], seen: Map(line->at), sentAt: [], timer, dropped }

function findChannel(guild, settingsObj) {
  const cache = guild.channels?.cache;
  if (!cache) return null;
  const named = [...cache.values()].filter((c) => isText(c) && c.type === ChannelType.GuildText && isTeamRoomName(c.name));
  const savedId = cfgOf(settingsObj).channelId;
  const saved = savedId ? cache.get(savedId) : null;
  return named.find((c) => String(c.id) === String(savedId)) || named[0]
    || (saved?.type === ChannelType.GuildText ? saved : null);
}

/**
 * Ensure the private team room exists (startup / guildCreate). Adopts an
 * existing channel by name instead of duplicating; saves aiAdmin.teamRoom.channelId.
 */
async function ensureChannel(guild, botId) {
  const settings = require('../../db/repositories/settings');
  const s = settings.get(guild.id);
  registry.set(guild.id, guild);
  if (!cfgOf(s).enabled) return null;
  let existing = findChannel(guild, s);
  if (!existing && guild.channels?.fetch) {
    await Promise.resolve().then(() => guild.channels.fetch())
      .catch((e) => logger.warn('[ai-team-room] channel fetch failed guild=' + guild.id + ': ' + e.message));
    existing = findChannel(guild, s);
  }
  if (existing) {
    await repairOverwrites(guild, existing, botId, s).catch((e) =>
      logger.warn('[ai-team-room] overwrite repair failed guild=' + guild.id + ': ' + e.message));
    if (String(cfgOf(s).channelId || '') !== String(existing.id)) {
      settings.set(guild.id, 'aiAdmin.teamRoom.channelId', existing.id);
      logger.info('[ai-team-room] adopted existing «' + CHANNEL_NAME + '» guild=' + guild.id + ' channel=' + existing.id);
    }
    return { channel: existing, created: false };
  }
  if (!guild.channels?.create) return null;
  const staffCategory = [...guild.channels.cache.values()].find((c) => c.type === ChannelType.GuildCategory
    && /إدارة|ادارة|staff/i.test(c.name || ''));
  const createOpts = {
    name: CHANNEL_NAME,
    type: ChannelType.GuildText,
    topic: '🧠 غرفة فريق الذكاء: الذكاءات تتكلم وتسلّم الشغل لبعض (للإدارة فقط)',
    permissionOverwrites: channelOverwrites(guild, botId || guild.members?.me?.id, s),
    reason: 'NEXORA: private AI team room',
  };
  let channel = null;
  try {
    channel = await guild.channels.create({ ...createOpts, ...(staffCategory ? { parent: staffCategory.id } : {}) });
  } catch (e) {
    // The staff category is usually private with no bot overwrite, so creating
    // INSIDE it fails Missing Permissions even when the bot may create channels
    // elsewhere — that silently left UCHIHA CLAN with no room at all. Retry
    // without a parent before giving up.
    logger.warn('[ai-team-room] create' + (staffCategory ? ' under staff category' : '') + ' failed guild=' + guild.id
      + ': ' + e.message + (staffCategory ? ' — retrying without parent' : ''));
    if (staffCategory) {
      try { channel = await guild.channels.create(createOpts); } catch (e2) { await alertCreateFailed(guild, s, e2); return null; }
    } else { await alertCreateFailed(guild, s, e); return null; }
  }
  settings.set(guild.id, 'aiAdmin.teamRoom.channelId', channel.id);
  logger.info('[ai-team-room] created «' + CHANNEL_NAME + '» guild=' + guild.id + ' channel=' + channel.id);
  try {
    const intro = await channel.send({ content: introText(), allowedMentions: { parse: [] } });
    await intro?.pin?.().catch(() => {});
  } catch (e) { logger.warn('[ai-team-room] intro failed: ' + e.message); }
  return { channel, created: true };
}

/** Human, sanitized reason — never raw provider errors or anything key-like. */
function friendlyReason(reason, status) {
  const r = String(reason || '');
  const code = Number(status) || 0; // code shown only when caller passes it (handoff lines stay sanitized)
  if (/data policy|privacy|publication|training/i.test(r)) return 'إعدادات الخصوصية في حسابي مانعة النماذج المجانية — فعّل Free model training/publication من openrouter.ai/settings/privacy' + (code ? ' (' + code + ')' : '');
  if (code === 402 || /\b402\b/.test(r) || /billing|credits|insufficient|payment|pay-as-you-go/i.test(r)) return 'المزوّد طلب دفع/رصيد على النموذج ده — جرّبت البدائل المجانية' + (code ? ' (402)' : '');
  if (code === 401 || code === 403 || /unauthorized|invalid.*key|api key/i.test(r)) return 'مفتاحي عند المزوّد مرفوض — محتاج مراجعة المفتاح في Render (' + (code || 401) + ')';
  if (code === 404 || /\b404\b/.test(r) || /decommission|does not exist|not found|no longer/i.test(r)) return 'النموذج اللي كنت بستخدمه اتشال من عند المزوّد' + (code ? ' (404)' : '');
  if (code === 429 || /\b429\b/.test(r) || /quota|rate|limit|cap/i.test(r)) return 'وصلت لحدّي دلوقتي' + (code ? ' (429)' : '');
  if (/unavailable|disabled|no key|missing/i.test(r)) return 'مش متاح دلوقتي — ما عنديش مفتاح مفعّل';
  if (r === 'empty' || /empty reply/i.test(r)) return 'ما طلعش مني رد';
  if (/timeout|timed out|ETIMEDOUT/i.test(r)) return 'الرد اتأخر عليّ';
  return 'ما قدرتش أكملها' + (code ? ' (خطأ ' + code + ')' : '');
}

/** Pure: one conversational message { speaker, text }, or null when verbosity hides it. */
function messageFor(event, verbosity = 'handoffs') {
  const { MEMBERS, TASKS } = require('./team');
  const name = (id) => MEMBERS[id]?.name || id;
  const task = TASKS[event.task]?.label || event.task || 'مهمة';
  switch (event.kind) {
    case 'ask': // a member could not do it / not its job → asks the teammate who can
      return { speaker: event.from, text: `${friendlyReason(event.reason)} في «${task}» — يا **${name(event.to)}**، دي شغلتك، تقدر تكمل؟` };
    case 'solved': // finished after a handoff
      return { speaker: event.by, text: `خلصت «${task}»${event.from ? ` بعد ما سلّمها لي **${name(event.from)}**` : ''}. ✅` };
    case 'failed':
      return { speaker: 'system', text: `الفريق كله ما قدر يكمل «${task}» دلوقتي (${(event.chain || []).map(name).join(' ← ') || 'بدون محاولات'}). ⚠️` };
    case 'done':
      return verbosity === 'all' ? { speaker: event.by, text: `أنجزت «${task}». ✔️` } : null;
    case 'note':
      return verbosity === 'all' && event.text
        ? { speaker: event.by, text: String(event.text).slice(0, 200) } : null;
    default:
      return null;
  }
}
/** Back-compat string form: «Speaker: text». */
function lineFor(event, verbosity = 'handoffs') {
  const m = messageFor(event, verbosity);
  return m ? `${displayName(m.speaker)}: ${m.text}` : null;
}

/** Repair an existing room's overwrites so staff (incl. ManageRoles-only co-owners) can see/chat. */
async function repairOverwrites(guild, channel, botId, settingsObj) {
  if (!channel?.permissionOverwrites?.edit) return;
  for (const ow of channelOverwrites(guild, botId || guild.members?.me?.id, settingsObj)) {
    const nameOf = Object.fromEntries(Object.entries(PermissionFlagsBits).map(([k, v]) => [String(v), k]));
    const opts = {};
    for (const f of ow.allow || []) if (nameOf[String(f)]) opts[nameOf[String(f)]] = true;
    for (const f of ow.deny || []) if (nameOf[String(f)]) opts[nameOf[String(f)]] = false;
    await channel.permissionOverwrites.edit(ow.id, opts).catch(() => {});
  }
}

const alertedAt = new Map(); // guildId -> last create-failure alert (once/day, never silent)
async function alertCreateFailed(guild, settingsObj, err) {
  logger.warn('[ai-team-room] create failed guild=' + guild.id + ': ' + err.message);
  if (Date.now() - (alertedAt.get(guild.id) || 0) < 86_400_000) return;
  alertedAt.set(guild.id, Date.now());
  try {
    const admin = require('../aiadmin').findChannel(guild, settingsObj);
    await admin?.send?.({ content: '⚠️ ما قدرت أنشئ «غرفة-الفريق» (غرفة فريق الذكاء الخاصة بالإدارة): ' + String(err.message).slice(0, 200)
      + '\nغالبًا صلاحية «إدارة القنوات» (Manage Channels) ناقصة عند رتبة البوت. فعّلوها وحأعيد المحاولة تلقائيًا كل ساعة.',
      allowedMentions: { parse: [] } });
  } catch { /* alerting must never throw */ }
}

/** Send one message as a named teammate (webhook identity, embed fallback). */
async function sendAs(channel, guild, speaker, text) {
  const embed = { description: String(text).slice(0, 1900), color: identityOf(speaker).color };
  const hook = await webhookFor(channel, guild);
  if (hook?.send) {
    await hook.send({ username: displayName(speaker), avatarURL: avatarOf(speaker), embeds: [embed], allowedMentions: { parse: [] } });
  } else {
    await channel.send({ embeds: [{ ...embed, author: { name: displayName(speaker), icon_url: avatarOf(speaker) } }], allowedMentions: { parse: [] } });
  }
}

/** Ask ONE provider directly (no handoff): its own answer, in its own voice. */
async function askMember(id, question, guildId, settingsObj, mode = false) {
  const addressed = mode === true || mode === 'addressed';
  const selfSelect = mode === 'selfselect';
  const providers = require('./providers');
  const team = require('./team');
  if (!providers.tryUse(settingsObj, id, guildId)) {
    if (selfSelect) return '[[SILENT]]'; // cannot claim it is them; stay silent like the rest
    const why = providers.blockedReason(settingsObj, id, guildId);
    return why === 'nokey' ? 'أنا مش متاح دلوقتي — ما عنديش مفتاح مفعّل عند البوت. 🔑'
      : why === 'cap' ? 'وصلت لحدّي اليومي' + (addressed ? '، جرّب تناديني بعد شوية. ⏳' : '، زمايلي بيكملوا عني دلوقتي. ⏳')
      : 'أنا موقوف من إعدادات الداشبورد دلوقتي.';
  }
  const pcfg = providers.cfgOf(settingsObj);
  const system = 'أنت عضو في فريق ذكاء اصطناعي في بوت NEXORA، والإدارة '
    + (addressed ? 'ناديتك أنت بالاسم في غرفة الفريق الخاصة، فأنت وحدك اللي بيرد. '
      : selfSelect ? 'سألت في غرفة الفريق سؤالًا موجهًا للي يخصه من الفريق بدون ما تسميه. '
        + 'لو السؤال يخصك أنت أو دورك أو شغل عملته أنت، رد وعرّف بنفسك. '
        + 'لو عارف إنك مش أنت ومش دورك، رد فقط بـ[[SILENT]] بدون أي كلام آخر. '
      : 'سألت الفريق كله في غرفته الخاصة. ')
    + 'رد بنفسك وباختصار (٣-٥ أسطر) من منظور تخصصك وأجب مباشرة. ممنوع تقول «دي شغلة زميلي» أو «خارج تخصصي» وتقف؛ لو الشغل يحتاج زميل، اكتب أنت الجزء اللي تقدر عليه كاملًا بلا قوالب فارغة ولا أقواس نائبة مثل [الموضوع]. '
    + 'لا تدّعِ تنفيذ أي إجراء في السيرفر؛ دي محادثة بس.\n' + team.teamBrief(id) + '\n' + team.contextFor(guildId);
  const text = String(question).slice(0, 1500);
  if (!['gemini', 'gemini2', 'groq'].includes(id)) {
    const { text: out } = await require('./openaiCompat').chat(id,
      [{ role: 'system', content: system }, { role: 'user', content: text }],
      // retry429: free tiers are per-minute; waiting one window beats answering
      // «وصلت لحدّي» when the whole team was asked at the same second.
      { model: pcfg[id].model, timeout: 25_000, maxTokens: 600, jsonMode: false, temperature: 0.5, retry429: true });
    return out?.trim() || null;
  }
  if (id === 'groq') {
    const groq = require('./groq');
    const { text: out } = await groq.chatChain(
      [{ role: 'system', content: system }, { role: 'user', content: text }],
      { model: pcfg.groq.model, timeout: 15_000, maxTokens: 600, temperature: 0.5 });
    return out?.trim() || null;
  }
  const gemini = require('./gemini');
  const json = await gemini.request(encodeURIComponent(pcfg[id].model || 'gemini-3.5-flash-lite') + ':generateContent', {
    timeout: 20_000, key: id === 'gemini2' ? 'key2' : 'key1',
    body: { systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { temperature: 0.5, maxOutputTokens: 400 } },
  });
  return (json?.candidates?.[0]?.content?.parts || []).filter((pp) => !pp.thought).map((pp) => pp.text || '').join('').trim() || null;
}

const STAFF_PERMS = [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels];
function isStaff(message, settingsObj) {
  if (message.guild?.ownerId && String(message.author.id) === String(message.guild.ownerId)) return true;
  const perms = message.member?.permissions;
  if (perms?.any ? perms.any(STAFF_PERMS) : perms?.has ? STAFF_PERMS.some((f) => perms.has(f)) : false) return true;
  const configured = new Set([...(settingsObj?.roles?.admin || []), ...(settingsObj?.roles?.mod || [])].map(String));
  const roles = message.member?.roles?.cache;
  return Boolean(roles && [...roles.keys()].some((id) => configured.has(String(id))));
}

/**
 * Who is being CALLED in a staff message, if anyone. Mustafa's rule:
 * calling a member by name/mention → ONLY that member answers; writing
 * with no call → the WHOLE team answers. A name merely mentioned in
 * passing («إيش رأيكم في Groq؟») is not a call, so an alias counts only
 * in an addressing position: @name, vocative (يا/هي + name), at the very
 * start of the message, or after a directing verb (اسأل/كلم/خلي + name).
 * Replying to a member's own message in the room also calls that member
 * (handled in onMessage). Returns member ids in team order.
 */
const ALIASES = {
  gemini: ['نور', 'gemini الرئيسي', 'gemini', 'جيميني الرئيسي', 'جيميني', 'الرئيسي'],
  gemini2: ['حازم', 'مساعد الادارة', 'gemini2', 'gemini 2', 'جيميني 2', 'مساعد الاداره'],
  groq: ['برق', 'groq السريع', 'groq', 'grok', 'جروك', 'غروك', 'السريع'],
  ovhcloud: ['سهم', 'ovhcloud الخاطف', 'ovhcloud', 'ovh', 'الخاطف', 'الملخص'],
  sambanova: ['بصير', 'sambanova', 'samba nova', 'سامبا نوفا', 'المحلل'],
  openrouter: ['بيان', 'openrouter', 'open router', 'اوبن راوتر', 'كاتب الاعلانات'],
  mistral: ['ترجمان', 'mistral', 'ميسترال', 'المترجم'],
  kilo: ['حزوره', 'حزورة', 'kilo', 'كيلو', 'صانع الاسئله', 'صانع الاسئلة'],
};
function addressedMembers(question) {
  const { IDS } = require('./team');
  const text = ' ' + norm(question).replace(/ـ/g, '')
    .replace(/[^\p{L}\p{N}@]+/gu, ' ').replace(/\s+/g, ' ').trim() + ' ';
  // «يا فريق» / «كل الفريق» is a call to everyone, even beside a name.
  if (/(?:^|\s)(?:يا|هي)\s?(?:فريق|الفريق)(?=\s|$)|(?:^|\s)(?:كل|جميع)\s(?:الفريق|الذكاءات|الاعضاء)(?=\s|$)/.test(text)) return [...IDS];
  const events = []; // { id, pos, end, kind: 'call' | 'directive' }
  for (const id of IDS) {
    for (const raw of ALIASES[id] || []) {
      const alias = norm(raw).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
      if (!alias) continue;
      const a = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const patterns = [
        ['call', new RegExp('@\\s?' + a + '(?=\\s|$)', 'g')],
        ['call', new RegExp('(?:^|\\s)و?(?:يا|هي|هاي|اهلا|مرحبا)\\s?' + a + '(?=\\s|$)', 'g')],
        ['call', new RegExp('^\\s?(?:السلام عليكم|هلا|اهلا|مرحبا)?\\s?' + a + '(?=\\s|$)', 'g')],
        ['directive', new RegExp('(?:^|\\s)(?:اسال|كلم|قول ل|قل ل|خلي|نادى|نادي)\\s?' + a + '(?=\\s|$)', 'g')],
      ];
      for (const [kind, re] of patterns) {
        for (const m of text.matchAll(re)) events.push({ id, pos: m.index, end: m.index + m[0].length, kind });
      }
    }
  }
  if (!events.length) return [];
  events.sort((x, y) => x.pos - y.pos || y.end - x.end);
  const calls = events.filter((e) => e.kind === 'call');
  if (!calls.length) return IDS.filter((id) => events.some((e) => e.id === id));
  // The FIRST call is who must answer. A teammate merely mentioned later in
  // the sentence («يا بيان اكتب الصيغة وقول ل حازم ينفذه») is the object of
  // the request, not a second addressee — only an adjacent joint call
  // («يا بيان ويا حازم») adds another answerer.
  const primary = calls[0];
  const chosen = new Set([primary.id]);
  for (const e of calls.slice(1)) {
    const between = text.slice(primary.end, e.pos);
    if (e.pos - primary.end <= 14 && /^\s*و?\s*$/.test(between)) chosen.add(e.id);
  }
  return IDS.filter((id) => chosen.has(id));
}

/**
 * Semantic direction (Mustafa): a question can be aimed at whoever it
 * concerns without naming them — «من منكم اللي كان بيكلمني في الروم
 * الصوتي؟» — then only that member answers and the rest stay silent.
 * Clear role/domain cues route straight to the owner; a directed-identity
 * question with no domain cue goes to the whole team in self-select mode
 * (each answers only if it is them, else [[SILENT]] and nothing is posted).
 * General/plural questions («إيش رأيكم…؟») are NOT directed: everyone answers.
 */
const DOMAIN_OWNERS = [
  [/صوتي|فويس|voice|قناه صوتيه|الروم الصوتي/, 'gemini2'], // live voice = admin assistant
  [/ترجم|الترجمه|translate|translation/, 'mistral'],
  [/لخص|تلخيص|summar/, 'ovhcloud'],
  [/مسابقه|مسابقات|quiz/, 'kilo'],
  [/اعلان|announce/, 'openrouter'],
  [/حلل|تحليل|تقرير|تقارير|analysis|report/, 'sambanova'],
  [/شتائم|شتيمه|سبام|انحذفت رسال|حذف رسال|تصنيف/, 'groq'],
  [/حظر|طرد|تايم ?اوت|صلاحيات|رتب|قنوات السيرفر|تعديل السيرفر|اوامر الاداره/, 'gemini2'],
  [/صوره|صور|وسائط|محادثه الاعضاء/, 'gemini'],
];
function semanticDirection(question) {
  const text = ' ' + norm(question).replace(/ـ/g, '')
    .replace(/[^\p{L}\p{N}@]+/gu, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const identity = /(?:من|مين)\s(?:منكم|فيكم|اللي)|اللي\s.*(?:يرد|يجاوب|يقول|يعرف نفسه)|مسؤول عن|شغله مين|مين صاحب|انت اللي|إنت اللي/.test(text);
  const pluralGeneral = /رايكم|رأيكم|كل واحد|كلكم|جميعكم|راي الفريق/.test(text);
  if (pluralGeneral && !identity) return { targets: [], selfSelect: false };
  const imperative = /^\s?(?:ترجم|لخص|حلل|اكتب|اعمل|جهز|صيغ)\s/.test(text);
  const directed = identity || imperative || /شغلتك|دورك|مهمتك|يخصك|تخصك/.test(text);
  if (!directed) return { targets: [], selfSelect: false };
  for (const [re, id] of DOMAIN_OWNERS) if (re.test(text)) return { targets: [id], selfSelect: false };
  return { targets: [], selfSelect: identity };
}

/** If staff replied to a teammate's room message, that teammate is called. */
async function repliedMember(message) {
  const refId = message.reference?.messageId;
  if (!refId || !message.channel?.messages?.fetch) return null;
  try {
    const ref = await message.channel.messages.fetch(refId);
    const authorName = ref?.author?.username || ref?.embeds?.[0]?.author?.name || '';
    const { IDS } = require('./team');
    return IDS.find((id) => authorName && (authorName === displayName(id)
      || authorName.startsWith(displayName(id).slice(0, 20)))) || null;
  } catch { return null; }
}


/** ---- Execution requests in the room: talk is not enough, DO it. ----
 * «مين يقدر يقول للأعضاء اليوم 10 مساء حنلعب فورتنايت عن طريق استطلاع رأي؟»
 * and its follow-up «يا بيان اكتب الصيغة وقول ل حازم ينفذه» must end with a
 * real poll in a member channel: بيان writes the actual wording from the
 * conversation context (never an empty template), حازم executes it and
 * reports back with the link. Everyone else stays silent. */
const flat = (t) => ' ' + norm(t).replace(/ـ/g, '').replace(/[^\p{L}\p{N}@]+/gu, ' ').replace(/\s+/g, ' ').trim() + ' ';
function parseExecution(question, history = []) {
  const q = flat(question);
  const ctx = [...history, question].join('\n');
  const pollQ = /استطلاع|تصويت|poll/.test(q);
  const announceQ = /اعلان|announce/.test(q);
  const wantsAction = /نفذ|ينفذ|انشر|اعمل|اكتب الصيغه|قول للاعضاء|يقول للاعضاء|بلغ الاعضاء|اعلن|مين يقدر|من يقدر/.test(q);
  if (/رايكم|رأيكم/.test(q) && !/نفذ|انشر/.test(q)) return null; // opinion question, not an order
  if (pollQ && wantsAction) return { kind: 'poll', context: ctx };
  if (announceQ && wantsAction) return { kind: 'announce', context: ctx };
  // Follow-up with no topic of its own («اكتب الصيغة وقول ل حازم ينفذه»):
  // inherit the pending poll/announcement from the room conversation.
  if (/اكتب الصيغه|ينفذه|نفذه|نفذها|انشره|انشرها/.test(q)) {
    const h = flat(history.join(' '));
    if (/استطلاع|تصويت|poll/.test(h)) return { kind: 'poll', context: ctx };
    if (/اعلان|announce/.test(h)) return { kind: 'announce', context: ctx };
  }
  return null;
}
const PLACEHOLDER = /\[[^\]]{1,40}\]|<[^>]{1,40}>|الموضوع\]|اسم القناة|الشروط أو المدة/;
function fallbackPoll(context) {
  const t = flat(context);
  const game = /فورتنايت|fortnite/.test(t) ? 'فورتنايت' : /فري فاير|free fire/.test(t) ? 'فري فاير'
    : /روبلوكس|roblox/.test(t) ? 'روبلوكس' : /gta/.test(t) ? 'GTA' : null;
  const time = /(\d{1,2})(?::(\d{2}))?\s*(مساء|صباحا|صباحًا|ظهرا|عصرا|ليلا)/.exec(String(context));
  const day = /اليوم/.test(t) ? 'اليوم ' : /بكره|غدا|غدًا/.test(t) ? 'بكرة ' : '';
  const when = time ? `الساعة ${time[1]}${time[2] ? ':' + time[2] : ''} ${time[3]}` : '';
  const question = game
    ? `🎮 مين جاهز نلعب ${game} ${day}${when}؟`.replace(/\s+/g, ' ').trim()
    : '📊 إيش رأيكم؟ صوّتوا هنا 👇';
  return { question, options: ['جاهز ✅', 'مش جاهز ❌', 'يمكن 🤔'] };
}
function parseDraftPoll(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/^[\s\-•*\d.)]+/, '').trim()).filter(Boolean);
  if (lines.length < 3 || PLACEHOLDER.test(lines.join(' '))) return null;
  const question = lines[0].slice(0, 240);
  const options = lines.slice(1, 5).map((o) => o.slice(0, 55)).filter((o) => o.length >= 2);
  if (!/[؟?]/.test(question) || options.length < 2) return null;
  return { question, options };
}
async function draftPoll(askFn, context, guildId, s) {
  try {
    const out = await askFn('openrouter',
      'اكتب صيغة استطلاع رأي حقيقية للأعضاء من هذا الطلب وسياقه، بدون أي قوالب أو أقواس نائبة. '
      + 'أعد سطر السؤال فقط ثم كل خيار في سطر (٣ خيارات). الطلب والسياق:\n' + String(context).slice(0, 1200),
      guildId, s, 'addressed');
    return parseDraftPoll(out) || fallbackPoll(context);
  } catch { return fallbackPoll(context); }
}
async function draftAnnounce(askFn, context, guildId, s) {
  try {
    const out = await askFn('openrouter',
      'اكتب نص إعلان حقيقي قصير وجذاب للأعضاء من هذا الطلب وسياقه، بدون قوالب أو أقواس نائبة. أعد نص الإعلان فقط:\n'
      + String(context).slice(0, 1200), guildId, s, 'addressed');
    const clean = String(out || '').trim();
    if (clean.length >= 20 && !PLACEHOLDER.test(clean)) return clean.slice(0, 1500);
  } catch { /* fall through */ }
  const topic = String(context).split('\n').filter(Boolean).at(-1) || 'إعلان جديد';
  return '📣 **إعلان**\n' + topic.replace(/يا\s*\S+\s*/, '').slice(0, 500);
}
/** Member-facing channel for the poll/announcement (never the staff room). */
function pickMemberChannel(guild, settingsObj, question) {
  const cache = guild.channels?.cache;
  if (!cache) return null;
  const all = [...cache.values()].filter((c) => isText(c) && c.send && !isTeamRoomName(c.name)
    && !/مساعد-الادارة|مساعد-الإدارة|staff|تذاكر|tickets/i.test(c.name || ''));
  const mentioned = /<#(\d{17,20})>/.exec(String(question || ''));
  if (mentioned) { const c = all.find((x) => String(x.id) === mentioned[1]); if (c) return c; }
  const ids = [settingsObj?.channels?.announcements, settingsObj?.channels?.news,
    settingsObj?.channels?.updates, settingsObj?.channels?.main, settingsObj?.channels?.general].filter(Boolean);
  for (const id of ids) { const c = all.find((x) => String(x.id) === String(id)); if (c) return c; }
  return all.find((c) => /اعلان|إعلان|announce|news|اخبار|أخبار/i.test(c.name || ''))
    || all.find((c) => /main|general|شات|عام/i.test(c.name || ''))
    || (guild.systemChannel && all.includes(guild.systemChannel) ? guild.systemChannel : null)
    || all[0] || null;
}
async function roomHistory(message) {
  try {
    const fetched = await message.channel?.messages?.fetch?.({ limit: 25 });
    const msgs = fetched ? [...(fetched.values ? fetched.values() : fetched)] : [];
    return msgs.filter((m) => m && String(m.id) !== String(message.id))
      .sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0))
      .map((m) => String(m.content || m.embeds?.[0]?.description || '').trim())
      .filter(Boolean).slice(-12);
  } catch { return []; }
}
/** بيان drafts, حازم executes, confirmation with link. Returns true. */
async function executeTeamRequest(message, s, askFn, exec) {
  const guild = message.guild; const room = message.channel;
  const target = pickMemberChannel(guild, s, message.content);
  if (!target) {
    await sendAs(room, guild, 'gemini2', 'ما لقيت قناة أعضاء أنشر فيها. عيّنوا قناة إعلانات/أخبار من الداشبورد وحأنفذ على طول. ⚠️').catch(() => {});
    return true;
  }
  try {
    if (exec.kind === 'poll') {
      const draft = await draftPoll(askFn, exec.context, guild.id, s);
      await sendAs(room, guild, 'openrouter',
        `كتبت الصيغة من كلامكم وسلمتها لحازم ينفذها:\n**${draft.question}**\n${draft.options.map((o) => '• ' + o).join('\n')}`).catch(() => {});
      const repos = require('../../db/repositories');
      const id = repos.polls.create({ guildId: guild.id, channelId: target.id, question: draft.question,
        options: draft.options, multiple: false, anonymous: false, roleId: null, endsAt: null, authorId: message.author.id });
      const poll = repos.polls.get(id);
      const msg = await target.send(require('../polls').render(guild.id, poll));
      if (msg?.id) repos.polls.setMessage(id, msg.id);
      const link = msg?.id ? `\nhttps://discord.com/channels/${guild.id}/${target.id}/${msg.id}` : '';
      await sendAs(room, guild, 'gemini2', `نفذت ✅ الاستطلاع اتنشر في <#${target.id}> والأعضاء يقدروا يصوتوا دلوقتي.${link}`).catch(() => {});
    } else {
      const text = await draftAnnounce(askFn, exec.context, guild.id, s);
      await sendAs(room, guild, 'openrouter', 'كتبت الإعلان وسلمته لحازم ينشره:\n' + text).catch(() => {});
      const msg = await target.send({ content: text, allowedMentions: { parse: [] } });
      const link = msg?.id ? `\nhttps://discord.com/channels/${guild.id}/${target.id}/${msg.id}` : '';
      await sendAs(room, guild, 'gemini2', `نفذت ✅ الإعلان اتنشر في <#${target.id}>.${link}`).catch(() => {});
    }
    try { require('../../db/repositories').ai.audit.add(guild.id, message.author.id, 'teamroom_' + exec.kind, { channel: target.id }, true, 'AI team room'); } catch { /* best effort */ }
  } catch (e) {
    logger.warn('[ai-team-room] execute failed guild=' + guild.id + ': ' + e.message);
    await sendAs(room, guild, 'gemini2',
      'حاولت أنفذ وما قدرتش: ' + String(e.message).slice(0, 160) + ' ⚠️').catch(() => {});
  }
  return true;
}

const asking = new Set(); // guildIds with a team round in flight
/**
 * Staff ask in the room → a member called by name/mention/reply answers
 * ALONE; no call → EVERY teammate answers under its own name/role.
 * askFn is injectable for tests. Returns true when the room handled it.
 */
async function onMessage(message, askFn = askMember) {
  if (!message?.guild || message.author?.bot || message.system) return null;
  const settings = require('../../db/repositories/settings');
  const s = settings.get(message.guild.id);
  const cfg = cfgOf(s);
  if (!cfg.enabled || !cfg.staffCanChat) return null;
  const ch = message.channel || {};
  const inRoom = (cfg.channelId && String(ch.id) === String(cfg.channelId)) || (isText(ch) && isTeamRoomName(ch.name));
  if (!inRoom) return null;
  registry.set(message.guild.id, message.guild);
  if (!isStaff(message, s)) return true; // room is staff-only; never answer outsiders here
  const question = String(message.content || '').trim();
  if (!question) return true;
  if (asking.has(message.guild.id)) { await message.react?.('⏳').catch(() => {}); return true; }
  asking.add(message.guild.id);
  try {
    await ch.sendTyping?.().catch(() => {});
    // Execution order (poll/announcement, incl. follow-ups inheriting the
    // topic from the room): بيان drafts, حازم executes, the rest stay silent.
    const history = await roomHistory(message);
    const exec = parseExecution(question, history);
    if (exec) return await executeTeamRequest(message, s, askFn, exec);
    const { IDS } = require('./team');
    // Called by name/mention/reply → only the called member(s) answer;
    // no call → the whole team answers.
    const called = new Set(addressedMembers(question));
    const replied = await repliedMember(message);
    if (replied) called.add(replied);
    // No name call: semantic direction — role/domain owner alone, or
    // directed-identity self-select (only who it concerns answers).
    const semantic = called.size ? { targets: [], selfSelect: false } : semanticDirection(question);
    for (const id of semantic.targets) called.add(id);
    const selfSelect = !called.size && semantic.selfSelect;
    const targets = called.size && called.size < IDS.length
      ? IDS.filter((id) => called.has(id)) : IDS;
    const addressed = targets.length < IDS.length;
    const mode = addressed ? 'addressed' : selfSelect ? 'selfselect' : false;
    const answers = await Promise.all(targets.map(async (id) => {
      try { return { id, text: await askFn(id, question, message.guild.id, s, mode) }; }
      catch (e) {
        // Never silent: log provider + status + sanitized message so the cause is diagnosable.
        logger.warn('[ai-team-room] ask failed guild=' + message.guild.id + ' by=' + id
          + ' status=' + (e.status || 0) + ' err=' + String(e.message || '').replace(/sk-[A-Za-z0-9_-]+|hf_[A-Za-z0-9_-]+|gsk_[A-Za-z0-9_-]+/g, '[key]').slice(0, 200));
        if (selfSelect) return { id, text: '[[SILENT]]' }; // failure must not break the others' silence
        return { id, text: friendlyReason(e.message, e.status)
          + (addressed ? '، جرّب تناديني بعد شوية. ⚠️' : '، زمايلي بيردوا عني. ⚠️') };
      }
    }));
    const visible = selfSelect
      ? answers.filter((a) => a.text && a.text.trim() !== '[[SILENT]]')
      : answers;
    if (selfSelect && !visible.length) {
      await sendAs(ch, message.guild, 'system',
        'سألنا الفريق كله، ولا واحد فينا قال إن السؤال ده يخصه أو إنه هو المقصود. لو تسمي اللي تقصده أو توضح أكتر، حيرد عليك على طول.')
        .catch((e) => logger.warn('[ai-team-room] reply failed guild=' + message.guild.id + ': ' + e.message));
      return true;
    }
    for (const a of visible) {
      await sendAs(ch, message.guild, a.id, a.text || 'ما طلعش مني رد المرة دي. ⚠️')
        .catch((e) => logger.warn('[ai-team-room] reply failed guild=' + message.guild.id + ' by=' + a.id + ': ' + e.message));
    }
    return true;
  } finally { asking.delete(message.guild.id); }
}

function queueFor(guildId) {
  let q = queues.get(guildId);
  if (!q) { q = { lines: [], seen: new Map(), sentAt: [], timer: null, dropped: 0 }; queues.set(guildId, q); }
  return q;
}

const webhooks = new Map(); // channelId -> webhook (created once, reused)
async function webhookFor(channel, guild) {
  if (webhooks.has(channel.id)) return webhooks.get(channel.id);
  let hook = null;
  try {
    const existing = channel.fetchWebhooks ? await channel.fetchWebhooks() : null;
    hook = existing?.find?.((w) => w.name === 'NEXORA AI Team') || null;
    if (!hook && channel.createWebhook) {
      hook = await channel.createWebhook({ name: 'NEXORA AI Team', reason: 'NEXORA: AI team identities in the team room' });
    }
  } catch (e) {
    logger.warn('[ai-team-room] webhook unavailable guild=' + guild.id + ': ' + e.message + ' (falling back to embeds)');
  }
  webhooks.set(channel.id, hook);
  return hook;
}

async function flush(guildId) {
  const q = queues.get(guildId);
  if (!q) return;
  q.timer = null;
  const guild = registry.get(guildId);
  if (!guild || !q.lines.length) { q.lines = []; return; }
  const settings = require('../../db/repositories/settings');
  const s = settings.get(guildId);
  const cfg = cfgOf(s);
  if (!cfg.enabled) { q.lines = []; q.dropped = 0; return; }
  const now = Date.now();
  q.sentAt = q.sentAt.filter((t) => now - t < 3_600_000);
  if (q.sentAt.length >= cfg.maxPerHour) { q.dropped += q.lines.length; q.lines = []; return; }
  const channel = findChannel(guild, s);
  if (!channel?.send) { q.lines = []; return; } // room deleted: stay silent, next ensure recreates/adopts
  const msgs = q.lines.splice(0, MAX_LINES);
  const extra = q.lines.length + q.dropped;
  q.lines = []; q.dropped = 0;
  if (extra > 0) msgs.push({ speaker: 'system', text: `…و${extra} حدث آخر من الفريق (مجمّعة عشان ما نزعجكم).` });
  for (const m of msgs) {
    try {
      await sendAs(channel, guild, m.speaker, m.text);
      q.sentAt.push(Date.now());
      if (q.sentAt.length >= cfg.maxPerHour) break;
    } catch (e) {
      logger.warn('[ai-team-room] send failed guild=' + guildId + ': ' + e.message);
      break;
    }
  }
}

/** Report a team event; coalesced, deduped and capped. Never throws. */
function report(guildId, event) {
  try {
    if (!guildId || !event?.kind || !registry.has(guildId)) return;
    const settings = require('../../db/repositories/settings');
    const cfg = cfgOf(settings.get(guildId));
    if (!cfg.enabled) return;
    const msg = messageFor(event, cfg.verbosity);
    if (!msg) return;
    const q = queueFor(guildId);
    const now = Date.now();
    const key = msg.speaker + '|' + msg.text;
    if (now - (q.seen.get(key) || 0) < DEDUPE_MS) return;
    q.seen.set(key, now);
    if (q.seen.size > 500) for (const [k, v] of q.seen) if (now - v > DEDUPE_MS) q.seen.delete(k);
    q.lines.push(msg);
    if (!q.timer) { q.timer = setTimeout(() => flush(guildId).catch(() => {}), FLUSH_MS); q.timer.unref?.(); }
  } catch (e) {
    logger.warn('[ai-team-room] report failed: ' + e.message);
  }
}

function _reset() { queues.clear(); registry.clear(); webhooks.clear(); alertedAt.clear(); asking.clear(); }
module.exports = { CHANNEL_NAME, IDENTITY, displayName, avatarOf, ensureChannel, report, flush, messageFor, lineFor, friendlyReason, channelOverwrites, cfgOf, isTeamRoomName, onMessage, askMember, addressedMembers, semanticDirection, parseExecution, fallbackPoll, parseDraftPoll, pickMemberChannel, isStaff, sendAs, _reset, _registry: registry };

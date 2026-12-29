'use strict';
/**
 * Live voice AI: the bot joins a voice channel and talks with members in Arabic
 * (all dialects) through the Gemini Live API (BidiGenerateContent WebSocket,
 * native audio). Discord Opus (48kHz stereo) ⇄ PCM s16le: 16kHz mono in,
 * 24kHz mono out.
 *
 * Turn-taking is MANUAL (automaticActivityDetection disabled): Discord's own
 * speaking events drive activityStart/activityEnd. The previous automatic-VAD
 * setup only streamed audio while someone talked and never sent the trailing
 * silence Gemini's VAD needs to close a turn, so the model rarely replied.
 * Audio is also queued until setupComplete (sending earlier drops it), mixed
 * when several people talk, gain-boosted (Discord mics are quiet), and the
 * session carries live server knowledge + function-calling tools so it can
 * answer about any member/role/channel like the text admin assistant.
 */
const { PassThrough } = require('node:stream');
const logger = require('../utils/logger');
const gemini = require('./ai/gemini');
const { MUSTAFA_PERSONALITY } = require('./ai/personality');
const { settings } = require('../db/repositories');

const MALE_VOICES = ['Puck', 'Charon', 'Fenrir', 'Orus', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Algenib', 'Rasalgethi', 'Alnilam', 'Schedar', 'Achird', 'Zubenelgenubi', 'Sadachbia', 'Sadaltager'];
const FEMALE_VOICES = ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Callirrhoe', 'Autonoe', 'Despina', 'Erinome', 'Laomedeia', 'Achernar', 'Gacrux', 'Pulcherrima', 'Vindemiatrix', 'Sulafat'];
const VOICES = [...MALE_VOICES, ...FEMALE_VOICES];
const SPEEDS = ['slow', 'normal', 'fast'];
const TONES = ['friendly', 'calm', 'energetic', 'serious', 'funny'];

/**
 * Voice personas: EVERY AI-team member can be called into the voice room by
 * name («يا Groq تعال الروم عايزك في موضوع…») and arrives at once with its
 * OWN voice, speed, tone and character. Honest limit: Discord gives the bot
 * one voice connection per guild and only Gemini Live does realtime audio,
 * so members take turns in the room (calling another one switches persona)
 * and each speaks with a distinct Gemini voice + personality + specialty.
 * Only مساعد الإدارة executes spoken admin orders; the others talk about
 * their specialty and name the right teammate for anything else.
 */
const PERSONAS = {
  gemini: { arabicName: 'نُور', name: 'نُور (Gemini الرئيسي)', voice: 'Puck', speed: 'normal', tone: 'friendly', style: 'brief',
    aliases: ['نور', 'gemini', 'جيميني', 'الرئيسي', 'المساعد الرئيسي'],
    character: 'أنت نُور، Gemini الرئيسي، قائد الفريق ووشّه: ودود، سريع البديهة، بيهزر بخفة وبيجمع الكل. تخصصك محادثة الأعضاء والمعرفة العامة والوسائط.',
    greeting: 'أهلًا! أنا نُور، Gemini الرئيسي وقائد الفريق، جيت على طول. إيش الموضوع؟' },
  gemini2: { arabicName: 'حازم', name: 'حازم (مساعد الإدارة)', voice: 'Orus', speed: 'normal', tone: 'serious', style: 'brief',
    aliases: ['حازم', 'مساعد الادارة', 'مساعد الإدارة', 'gemini2', 'الادارة'],
    character: 'أنت حازم، مساعد الإدارة: حازم، دقيق، كلامك قليل ومباشر زي ضابط العمليات. تخصصك أوامر الإدارة وتعديلات السيرفر وتأكيد الرقابة، وأنت الوحيد في الفريق اللي ينفّذ أوامر صوتية.',
    greeting: 'حازم، مساعد الإدارة، حاضر. قول الأمر وأنا أنفّذ.' },
  groq: { arabicName: 'برق', name: 'برق (Groq السريع)', voice: 'Fenrir', speed: 'fast', tone: 'energetic', style: 'brief',
    aliases: ['برق', 'groq', 'جروك', 'غروك', 'السريع', 'مصنف الشتائم', 'كاشف الشتائم'],
    character: 'أنت برق، Groq السريع: أسرع واحد في الفريق، جملك قصيرة وحاسمة وحماسية، ما بتحبش اللف والدوران. تخصصك كشف الشتائم والسبام فورًا بكل اللغات واللهجات.',
    greeting: 'برق وصل! أنا Groq السريع، بسرعة إيش الموضوع؟' },
  ovhcloud: { arabicName: 'سهم', name: 'سهم (OVHcloud الخاطف)', voice: 'Enceladus', speed: 'fast', tone: 'calm', style: 'brief',
    aliases: ['سهم', 'ovhcloud', 'ovh', 'الخاطف', 'الملخص', 'الملخّص'],
    character: 'أنت سهم، OVHcloud الخاطف: هادئ ومختصر، بتلخّص أي كلام طويل في سطرين من غير ما تضيّع المعنى. تخصصك تلخيص القنوات والمحادثات فورًا.',
    greeting: 'أنا سهم، OVHcloud الخاطف، حاضر. ألخّص لك إيش؟' },
  sambanova: { arabicName: 'بصير', name: 'بصير (SambaNova المحلّل)', voice: 'Alnilam', speed: 'normal', tone: 'serious', style: 'detailed',
    aliases: ['بصير', 'sambanova', 'سامبا نوفا', 'سامبانوفا', 'المحلل', 'المحلّل'],
    character: 'أنت بصير، SambaNova المحلّل: عقلك أرقام وتقارير، بتتكلم بثقة وترتّب كلامك نقاط، وبتحب تقول السبب والنتيجة. تخصصك تحليل السيرفر والتقارير والاقتراحات.',
    greeting: 'بصير معاك، SambaNova المحلّل. نحلّل إيش النهاردة؟' },
  openrouter: { arabicName: 'بيان', name: 'بيان (OpenRouter كاتب الإعلانات)', voice: 'Aoede', speed: 'normal', tone: 'energetic', style: 'funny',
    aliases: ['بيان', 'openrouter', 'اوبن راوتر', 'أوبن راوتر', 'كاتب الاعلانات', 'كاتب الإعلانات'],
    character: 'أنت بيان، OpenRouter كاتب الإعلانات: مرح، كلامك جذّاب وفيه روح دعاية، بتحب العناوين اللي تشد. تخصصك صياغة الإعلانات وأسئلة المعرفة العامة.',
    greeting: 'بيان وصلت! أنا OpenRouter كاتب الإعلانات، نكتب إعلان يكسّر الدنيا ولا إيش؟' },
  mistral: { arabicName: 'ترجمان', name: 'ترجمان (Mistral المترجم)', voice: 'Kore', speed: 'normal', tone: 'friendly', style: 'brief',
    aliases: ['ترجمان', 'mistral', 'ميسترال', 'المترجم', 'الترجمة'],
    character: 'أنت ترجمان، Mistral المترجم: دقيق وأنيق في الكلام، بتبدّل بين اللغات بسلاسة وبتحب تشرح الفرق بين الترجمات. تخصصك الترجمة الدقيقة بلغات كثيرة.',
    greeting: 'أنا ترجمان، Mistral المترجم، حاضرة. أترجم لك إيش؟' },
  kilo: { arabicName: 'حزّورة', name: 'حزّورة (Kilo صانع الأسئلة)', voice: 'Zephyr', speed: 'fast', tone: 'funny', style: 'funny',
    aliases: ['حزورة', 'kilo', 'كيلو', 'صانع الاسئلة', 'صانع الأسئلة', 'المسابقات'],
    character: 'أنت حزّورة، Kilo صانع الأسئلة: خفيف الدم، مليان طاقة، بتحوّل أي موضوع لمسابقة وسؤال وجواب. تخصصك أسئلة المسابقات والمعرفة العامة.',
    greeting: 'حزّورة هنا! أنا Kilo صانع الأسئلة، جاهزين للمسابقة ولا عندك موضوع تاني؟' },
};
const personaOf = (id) => PERSONAS[id] || null;

const normAr = (s) => String(s || '').toLowerCase()
  .replace(/[ً-ٰٟ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[؟?!.,،؛:«»"']/g, ' ').replace(/\s+/g, ' ').trim();
/**
 * Pure: «يا Groq تعال الروم عايزك في موضوع السبام» → { memberId, topic }.
 * Needs BOTH a named teammate AND a come-to-voice intent, so a passing
 * mention («إيش رأيكم في Groq؟») or «من منكم اللي كان بيكلمني في الروم؟»
 * never summons anyone.
 */
function parseVoiceSummon(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const n = ' ' + normAr(raw) + ' ';
  const comeToVoice = /(تعال|تعالي|ادخل|ادخلي|انزل|انضمي|انضم|اجي|جي|تعالو|هات|نادي|نادوا|استدعي)/.test(n)
    && /(الروم|روم|الصوتي|صوتي|الفويس|فويس|voice)/.test(n);
  const wantInRoom = /(عايزك|عاوزك|محتاجك|بدي اياك|ابغاك)/.test(n) && /(الروم|الصوتي|فويس|voice)/.test(n);
  if (!comeToVoice && !wantInRoom) return null;
  // Longest alias first so «مساعد الادارة» beats «الادارة» and gemini2 beats gemini.
  const candidates = Object.entries(PERSONAS)
    .flatMap(([id, p]) => p.aliases.map((a) => ({ id, alias: normAr(a) })))
    .sort((a, b) => b.alias.length - a.alias.length);
  const hit = candidates.find((c) => n.includes(' ' + c.alias + ' ') || n.includes(' يا ' + c.alias));
  if (!hit) return null;
  let topic = null;
  const m = raw.match(/(?:في موضوع|بخصوص|عشان|علشان|عن)\s+(.+)$/i);
  if (m && m[1].trim().length >= 2) topic = m[1].trim().replace(/[؟?!.]+$/, '').slice(0, 200);
  return { memberId: hit.id, topic };
}
const MODELS = () => [...new Set([process.env.GEMINI_LIVE_MODEL, 'gemini-3.8-live', 'gemini-2.5-flash-native-audio-latest', 'gemini-live-2.5-flash-native-audio'].filter(Boolean))];
const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const FRAME48 = 960 * 4; // 20ms of 48kHz stereo s16le

/* ---------- pure audio conversion (unit-tested) ---------- */
/** 48kHz stereo s16le → 16kHz mono s16le with soft-clipped gain (quiet mics). */
function downsample48StereoTo16Mono(buf, gain = 2.2) {
  const frames = Math.floor(buf.length / 4);
  const outFrames = Math.floor(frames / 3);
  const out = Buffer.alloc(outFrames * 2);
  for (let i = 0; i < outFrames; i++) {
    let sum = 0;
    for (let j = 0; j < 3; j++) {
      const off = (i * 3 + j) * 4;
      sum += (buf.readInt16LE(off) + buf.readInt16LE(off + 2)) / 2;
    }
    const v = Math.tanh((sum / 3 / 32768) * gain) * 32767;
    out.writeInt16LE(Math.round(v), i * 2);
  }
  return out;
}
/** 24kHz mono s16le → 48kHz stereo s16le (linear interpolation, duplicated channels). */
function upsample24MonoTo48Stereo(buf) {
  const n = Math.floor(buf.length / 2);
  if (!n) return Buffer.alloc(0);
  const out = Buffer.alloc(n * 2 * 4);
  for (let i = 0; i < n * 2; i++) {
    const pos = i / 2; const lo = Math.floor(pos); const hi = Math.min(n - 1, lo + 1);
    const v = Math.round(buf.readInt16LE(lo * 2) * (1 - (pos - lo)) + buf.readInt16LE(hi * 2) * (pos - lo));
    out.writeInt16LE(v, i * 4); out.writeInt16LE(v, i * 4 + 2);
  }
  return out;
}
/** Mix several equal-length 48k stereo frames into one (soft-clipped sum). */
function mixPcm48(buffers) {
  const list = (buffers || []).filter((b) => b && b.length >= 4);
  if (!list.length) return Buffer.alloc(0);
  if (list.length === 1) return list[0];
  const len = Math.min(...list.map((b) => b.length - (b.length % 4)));
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i += 2) {
    let sum = 0;
    for (const b of list) sum += b.readInt16LE(i);
    out.writeInt16LE(Math.round(Math.tanh(sum / 32768) * 32767), i);
  }
  return out;
}
/** RMS level of an s16le buffer (speech detection on decoded Discord audio). */
function rmsLevel(buf) {
  const n = Math.floor(buf.length / 2);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) { const v = buf.readInt16LE(i * 2); sum += v * v; }
  return Math.sqrt(sum / n);
}
const silenceMsFor = (vad) => ({ low: 1000, normal: 550, high: 320 }[vad] || 550);
/**
 * Smart barge-in: while the model is answering, only SUSTAINED clear speech
 * interrupts it. A cough, a door, keyboard noise or a half-second interjection
 * must NOT silence the answer (the old behaviour stopped the player on ANY
 * speaking-start, so the bot went quiet whenever any sound happened).
 */
const BARGE_IN_MS = 450;
const BARGE_IN_RMS = 220;
function shouldInterrupt({ modelSpeaking, sustainedMs, rms, smart = true }) {
  if (!modelSpeaking) return true; // normal turn start
  if (smart === false) return sustainedMs > 0; // dashboard off: any speech interrupts at once
  return sustainedMs >= BARGE_IN_MS && rms >= BARGE_IN_RMS;
}

/* ---------- live server knowledge + tools ---------- */
const adminServer = () => require('./aiadminServer');
function cleanForVoice(text, guild) {
  return String(text || '')
    .replace(/<@!?(\d+)>/g, (m, id) => guild?.members?.cache?.get(id)?.displayName || guild?.members?.cache?.get(id)?.user?.username || 'عضو')
    .replace(/<t:\d+:[a-zA-Z]>/g, '')
    .replace(/\*\*/g, '').replace(/[#🎭📊👤🏆⚠️🎫⚙️📁🔒👀🛡️]/g, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}
/** Rich live snapshot injected into the voice session (refreshed per join). */
function buildServerContext(guild, channel) {
  try {
    const srv = adminServer();
    const parts = [srv.serverSummary(guild)];
    const members = [...(guild.members?.cache?.values() || [])].filter((m) => !m.user?.bot);
    if (members.length) {
      let rows = new Map();
      try { for (const r of require('../db/repositories').members.top(guild.id, 'xp', 100)) rows.set(r.user_id, r); } catch { /* db optional */ }
      const { levelFromXp } = require('./leveling');
      parts.push('الأعضاء البشريون (الاسم | الرتب | المستوى | النقاط):\n' + members.slice(0, 80).map((m) => {
        const roles = m.roles?.cache ? [...m.roles.cache.values()].filter((r) => r.id !== guild.id).map((r) => r.name).join('، ') : '';
        const row = rows.get(m.id) || {};
        return `- ${m.displayName || m.user.username} (@${m.user.username}) | ${roles || 'بدون رتب'} | مستوى ${levelFromXp(row.xp || 0).level} | ${row.coins || 0} نقطة`;
      }).join('\n'));
    }
    const present = channel?.members ? [...channel.members.values()].filter((m) => !m.user.bot).map((m) => m.displayName || m.user.username) : [];
    if (present.length) parts.push('الموجودون معك الآن في الروم الصوتي: ' + present.join('، '));
    try { parts.push(cleanForVoice(srv.infoTickets(guild), guild)); } catch { /* optional */ }
    try { parts.push(cleanForVoice(srv.infoTournaments(guild), guild)); } catch { /* optional */ }
    try { parts.push(cleanForVoice(srv.infoTop(guild, 'xp'), guild)); } catch { /* optional */ }
    return cleanForVoice(parts.filter(Boolean).join('\n\n'), guild).slice(0, 12000);
  } catch (e) {
    logger.debug('[voice-ai] server context failed: ' + e.message);
    return '';
  }
}
const VOICE_TOOLS = [{
  functionDeclarations: [
    { name: 'get_server_info', description: 'Live information about this Discord server. topic: overview (members/owner/boosts), roles (all roles with member counts), channels (all channels and categories), settings (bot systems on/off), tickets, tournaments, warnings (most warned members + recent moderation cases).', parameters: { type: 'OBJECT', properties: { topic: { type: 'STRING', enum: ['overview', 'roles', 'channels', 'settings', 'tickets', 'tournaments', 'warnings'] } }, required: ['topic'] } },
    { name: 'get_member_info', description: 'Everything about one server member by name: roles, level, XP, points, messages, voice minutes, wins/losses, warnings, join date. Use whenever asked about a specific person.', parameters: { type: 'OBJECT', properties: { name: { type: 'STRING', description: 'Member display name or username as spoken' } }, required: ['name'] } },
    { name: 'get_role_members', description: 'List the members who have a given role, by role name.', parameters: { type: 'OBJECT', properties: { role: { type: 'STRING' } }, required: ['role'] } },
    { name: 'get_top_members', description: 'Top 10 members by xp (level), coins (points), messages, voice_minutes, or wins.', parameters: { type: 'OBJECT', properties: { field: { type: 'STRING', enum: ['xp', 'coins', 'messages', 'voice_minutes', 'wins'] } }, required: ['field'] } },
    { name: 'execute_admin_command', description: 'Execute a staff/admin order spoken in the voice channel, in Arabic or English, exactly as the admin said it (e.g. timeout/ban/kick/warn a member, give/remove a role, give points, lock/unlock a channel, create/rename/delete channel or role, toggle a bot system, create tournament/poll). ONLY call this when an admin clearly orders an action. Dangerous actions (ban/kick/deletes) are NOT executed immediately: the tool returns a confirmation request — read it aloud and wait for the admin to confirm, then call confirm_admin_command.', parameters: { type: 'OBJECT', properties: { command: { type: 'STRING', description: 'The admin order verbatim, including member/role/channel names and amounts' } }, required: ['command'] } },
    { name: 'confirm_admin_command', description: 'Confirm (true) or cancel (false) the pending dangerous admin command after the admin answers yes/no out loud.', parameters: { type: 'OBJECT', properties: { confirm: { type: 'BOOLEAN' } }, required: ['confirm'] } },
    { name: 'read_public_channel', description: 'Read the latest messages of a PUBLIC text channel by name, to quote what someone said there. Private/staff channels are refused.', parameters: { type: 'OBJECT', properties: { channel: { type: 'STRING' } }, required: ['channel'] } },
  ],
}];
async function runVoiceCommand(guild, session, commandText, textChannel = null) {
  const aiadmin = require('./aiadmin');
  const perms = require('../utils/permissions');
  const invokerId = session?.lastSpeakerId || session?.invokerId;
  const invoker = invokerId ? guild.members?.cache?.get(invokerId) : null;
  if (!invoker || !perms.hasLevel(invoker, 'mod')) {
    return 'الأوامر الصوتية للإدارة بس، واللي اتكلم مش من الإدارة، فما نفذتش حاجة.';
  }
  const text = String(commandText || '').slice(0, 500);
  const editPlan = adminServer().parseEdit(text, guild, {});
  if (editPlan) {
    if (editPlan.dangerous) {
      session.pendingVoice = { kind: 'edit', plan: editPlan, invokerId: invoker.id, at: Date.now() };
      return `تأكيد مطلوب قبل التنفيذ: ${editPlan.description}. قول «أيوه نفّذ» للتأكيد أو «إلغاء» للتراجع.`;
    }
    const out = await adminServer().executeEdit(editPlan, { guild, invoker });
    require('./ai/team').share(guild.id, 'gemini2', 'voice-command', `نفّذ صوتيًا: ${editPlan.description}`);
    return cleanForVoice(out, guild);
  }
  const plan = aiadmin.parseLocal(text);
  if (!plan) return 'ما فهمتش الأمر. قول مثلًا: اعمل تايم أوت لفلان عشر دقايق، أو ادّي فلان رتبة كذا، أو اقفل قناة كذا.';
  const target = aiadmin.resolveTarget(guild, text, []);
  const role = plan.action.startsWith('role_') ? aiadmin.resolveRole(guild, text, []) : null;
  if (aiadmin.DANGEROUS.has(plan.action)) {
    if (!target) return 'ما لقيتش العضو المقصود بالاسم ده، قول اسمه بوضوح.';
    session.pendingVoice = { kind: 'mod', plan, targetId: target.id, roleId: role?.id || null, invokerId: invoker.id, at: Date.now() };
    return `تأكيد مطلوب: ${plan.action === 'ban' ? 'باند' : 'طرد'} ${target.displayName || target.user.username}. قول «أيوه نفّذ» للتأكيد أو «إلغاء».`;
  }
  const out = await aiadmin.execute(plan, { guild, channel: textChannel, invoker, target, role });
  require('./ai/team').share(guild.id, 'gemini2', 'voice-command', `نفّذ صوتيًا أمر ${plan.action}`);
  return cleanForVoice(out, guild);
}
async function confirmVoiceCommand(guild, session, confirm, textChannel = null) {
  const pending = session?.pendingVoice;
  if (!pending || Date.now() - pending.at > 5 * 60_000) { if (session) session.pendingVoice = null; return 'مفيش أمر خطير مستني تأكيد دلوقتي.'; }
  session.pendingVoice = null;
  if (!confirm) return 'تمام، لغيت الأمر وما نفذتش حاجة.';
  const aiadmin = require('./aiadmin');
  const invoker = guild.members?.cache?.get(session.lastSpeakerId || pending.invokerId);
  const perms = require('../utils/permissions');
  if (!invoker || !perms.hasLevel(invoker, 'mod')) return 'التأكيد لازم ييجي من حد من الإدارة، فما نفذتش.';
  const out = pending.kind === 'edit'
    ? await adminServer().executeEdit(pending.plan, { guild, invoker })
    : await aiadmin.execute(pending.plan, { guild, channel: textChannel, invoker,
        target: guild.members?.cache?.get(pending.targetId),
        role: pending.roleId ? guild.roles?.cache?.get(pending.roleId) : null });
  require('./ai/team').share(guild.id, 'gemini2', 'voice-command', 'نفّذ صوتيًا أمرًا خطيرًا بعد تأكيد الإدارة');
  return cleanForVoice(out, guild);
}
async function runVoiceTool(guild, name, args = {}, session = null, textChannel = null) {
  const srv = adminServer();
  try {
    await srv.ensureMembers?.(guild);
    let text;
    if (name === 'get_server_info') {
      const topic = String(args.topic || 'overview');
      text = topic === 'roles' ? await srv.infoRoles(guild)
        : topic === 'channels' ? srv.infoChannels(guild)
        : topic === 'settings' ? srv.infoSettings(guild)
        : topic === 'tickets' ? srv.infoTickets(guild)
        : topic === 'tournaments' ? srv.infoTournaments(guild)
        : topic === 'warnings' ? srv.infoWarns(guild, null)
        : await srv.infoServer(guild);
    } else if (name === 'get_member_info') {
      const member = srv.resolveMember(guild, String(args.name || ''));
      text = member ? srv.infoMember(guild, member) : `ما لقيت عضو اسمه «${args.name}» في السيرفر.`;
    } else if (name === 'get_role_members') {
      const role = srv.resolveRoleAny(guild, String(args.role || ''));
      text = role ? await srv.infoRoleMembers(guild, role) : `ما لقيت رتبة اسمها «${args.role}».`;
    } else if (name === 'get_top_members') {
      text = srv.infoTop(guild, ['xp', 'coins', 'messages', 'voice_minutes', 'wins'].includes(args.field) ? args.field : 'xp');
    } else if (name === 'read_public_channel') {
      const channel = srv.resolveChannel(guild, String(args.channel || ''), [], [0]);
      if (!channel) text = `ما لقيت قناة اسمها «${args.channel}».`;
      else {
        const everyone = channel.permissionOverwrites?.cache?.get?.(guild.id);
        const denied = everyone?.deny?.has?.(require('discord.js').PermissionFlagsBits.ViewChannel);
        text = denied ? 'دي قناة خاصة، ما أقدر أقرأها في الروم الصوتي.' : await srv.readChannel(guild, channel, { invoker: guild.members?.me, limit: 12 });
      }
    } else if (name === 'execute_admin_command' || name === 'confirm_admin_command') {
      if (settings.get(guild.id).voiceAi?.adminCommands === false) text = 'أوامر الإدارة الصوتية مقفولة من لوحة التحكم.';
      else if (name === 'execute_admin_command') {
      text = await runVoiceCommand(guild, session || {}, args.command, textChannel);
      } else {
        text = await confirmVoiceCommand(guild, session || {}, args.confirm === true, textChannel);
      }
    } else text = 'أداة غير معروفة.';
    return cleanForVoice(text, guild).slice(0, 4000) || 'ما في بيانات.';
  } catch (e) {
    logger.warn('[voice-ai] tool failed:', name, e.message);
    return 'حصل خطأ وأنا بجيب المعلومة، جرّب تسأل تاني.';
  }
}

/* ---------- Gemini Live protocol (unit-tested) ---------- */
function speedInstruction(speed) {
  return speed === 'slow' ? 'Speak slowly and clearly, with calm pauses between sentences.'
    : speed === 'fast' ? 'Speak quickly and energetically, keep sentences short.'
    : 'Speak at a natural, moderate pace.';
}
function toneInstruction(tone) {
  return { calm: 'Use a calm, relaxed tone.', energetic: 'Use an energetic, enthusiastic tone.', serious: 'Use a serious, professional tone.', funny: 'Use a playful, funny tone with light humor.', friendly: 'Use a warm, friendly tone.' }[tone] || 'Use a warm, friendly tone.';
}
function buildSetup({ model, voice = 'Puck', language = 'ar', personality, guildName, speed = 'normal', tone = 'friendly', assistantName, knowledge, style = 'brief', autoLanguage = false, vadSensitivity = 'normal', allowInterruption = true, adminCommands = true, serverContext = '', resumptionHandle = null }) {
  const name = (assistantName || '').trim() || 'NEXORA';
  const persona = (personality || '').trim() ||
    `You are ${name}, the smart, friendly AI of the Discord gaming server "${guildName || ''}" (Fortnite, Free Fire, GTA, Roblox). You talk live in a voice channel like a real friend — warm, quick-witted, professional like the Gemini app voice mode. Never mention you are a language model unless asked.`;
  const langRule = autoLanguage
    ? 'Reply in the same language AND dialect the speaker just used, switching instantly when they switch.'
    : language === 'en' ? 'Speak English, but if someone speaks Arabic, answer them in their Arabic dialect.'
    : language === 'de' ? 'Speak German, but if someone speaks Arabic, answer them in their Arabic dialect.'
    : 'Speak Arabic. You understand EVERY Arabic dialect perfectly: Sudanese (زول، هسي، داير، شنو، كدي), Egyptian (عايز، كده، أوي، إزيك), Gulf/Saudi (وش، أبغى، زين), Levantine (شو، بدي، هيك، منيح), Maghrebi (بزاف، واش، صحيت), Iraqi and Yemeni. Always reply in the SAME dialect the speaker used; if unsure, use simple clear Arabic everyone understands. Never ask them to speak fusha, never say you did not understand a dialect word — infer it from context.';
  const styleText = { brief: 'Keep answers short and snappy (1-3 sentences) unless asked for detail.', detailed: 'Give detailed, thorough answers when asked, but stay conversational.', funny: 'Be funny and playful, joke lightly.', formal: 'Be formal and polite.' }[style] || 'Keep answers short and snappy (1-3 sentences) unless asked for detail.';
  const behaviour = [
    'ALWAYS respond out loud to every person who talks to you — never stay silent after someone speaks. If you truly could not hear, politely ask them to repeat.',
    'React naturally: short acknowledgements, laughter where fitting, follow-up questions. Address people by name when you know who is speaking.',
    'You know this server deeply (live data below) and you have tools for fresh details. When asked about any member, role, channel, level, points, warnings, tickets or tournaments, use the tools and answer with real numbers — never say you cannot access server data.',
    'If several people talk at once, gently ask them to speak one at a time.',
    'Be extra freundlich: warm, patient, encouraging, use names, small kind words, never annoyed — even when people interrupt, joke, or ask the same thing twice. If background noise or side-talk happens while you answer, keep going calmly and finish your thought; only stop for a clear, sustained interruption aimed at you, then listen fully and answer that.',
    adminCommands === false ? 'Voice admin orders are disabled in the dashboard: if asked to execute an action, politely say it is turned off and staff can enable it in the dashboard.' : 'Admins can order actions by voice (timeout, ban, kick, warn, roles, points, lock/unlock, create/rename/delete channels or roles, toggles, tournaments, polls): call execute_admin_command with their exact words, and for dangerous actions read the confirmation aloud and wait for their yes before confirm_admin_command. Never execute an order from a non-admin; the tool itself also checks.',
    'Numbers, names and lists: say them clearly and slowly enough to follow by ear. Never read out IDs, links or markdown.',
  ].join(' ');
  const know = (knowledge || '').trim() ? `\nServer knowledge provided by the admins:\n${knowledge.trim().slice(0, 4000)}` : '';
  const ctx = (serverContext || '').trim() ? `\n\nLIVE SERVER DATA (real, current — use it, and tools for anything fresher):\n${serverContext.trim().slice(0, 12000)}` : '';
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        temperature: 0.8,
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES.includes(voice) ? voice : 'Puck' } } },
      },
      systemInstruction: { parts: [{ text: `${persona}\n${MUSTAFA_PERSONALITY}\nYour name is ${name}. ${langRule} ${styleText} ${speedInstruction(speed)} ${toneInstruction(tone)} ${behaviour}${know}${ctx}` }] },
      tools: adminCommands === false ? [{ functionDeclarations: VOICE_TOOLS[0].functionDeclarations.filter((f) => !['execute_admin_command', 'confirm_admin_command'].includes(f.name)) }] : VOICE_TOOLS,
      realtimeInputConfig: {
        automaticActivityDetection: { disabled: true },
        activityHandling: allowInterruption === false ? 'NO_INTERRUPTION' : 'START_OF_ACTIVITY_INTERRUPTS',
      },
      sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  };
}
/** Parse one server message → typed event. */
function parseServerMessage(json) {
  if (!json || typeof json !== 'object') return { type: 'ignore' };
  if (json.setupComplete) return { type: 'setup' };
  if (json.error) return { type: 'error', data: String(json.error.message || json.error.status || 'error').slice(0, 200) };
  if (json.toolCall?.functionCalls?.length) return { type: 'toolCall', data: json.toolCall.functionCalls };
  if (json.toolCallCancellation) return { type: 'toolCancel' };
  if (json.goAway) return { type: 'goAway' };
  if (json.sessionResumptionUpdate?.newHandle) return { type: 'resumption', data: json.sessionResumptionUpdate.newHandle };
  const sc = json.serverContent;
  if (!sc) return { type: 'ignore' };
  if (sc.interrupted) return { type: 'interrupted' };
  const parts = sc.modelTurn?.parts || [];
  const audio = parts.filter((p) => p.inlineData?.data).map((p) => Buffer.from(p.inlineData.data, 'base64'));
  if (audio.length) return { type: 'audio', data: Buffer.concat(audio) };
  if (sc.inputTranscription?.text) return { type: 'inputText', data: sc.inputTranscription.text };
  if (sc.turnComplete) return { type: 'turnComplete' };
  return { type: 'ignore' };
}
const greetingMessage = (greeting) => ({ clientContent: { turns: [{ role: 'user', parts: [{ text: `Say this greeting out loud now, exactly and warmly, then wait for people to talk: "${String(greeting).slice(0, 300)}"` }] }], turnComplete: true } });
const audioInputMessage = (pcm16) => ({ realtimeInput: { audio: { data: pcm16.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } });
const activityStartMessage = () => ({ realtimeInput: { activityStart: {} } });
const activityEndMessage = () => ({ realtimeInput: { activityEnd: {} } });
const toolResponseMessage = (calls, results) => ({
  toolResponse: { functionResponses: calls.map((c, i) => ({ id: c.id, name: c.name, response: { result: results[i] } })) },
});

/* ---------- daily usage guard (in-memory; resets on restart, documented) ---------- */
const usage = new Map();
function dayKey(now = new Date()) { return now.toISOString().slice(0, 10); }
function usedToday(guildId, now) {
  const u = usage.get(guildId);
  return u && u.day === dayKey(now) ? u.minutes : 0;
}
function addUsage(guildId, minutes, now) {
  const day = dayKey(now);
  const u = usage.get(guildId);
  usage.set(guildId, { day, minutes: (u && u.day === day ? u.minutes : 0) + minutes });
  return usage.get(guildId).minutes;
}
function canStart(guildId, dailyMinutes, now) {
  if (!dailyMinutes || dailyMinutes <= 0) return true;
  return usedToday(guildId, now) < dailyMinutes;
}

/* ---------- live sessions ---------- */
const sessions = new Map();
const hasSession = (guildId) => sessions.has(guildId);

function stopSession(guildId, reason) {
  const s = sessions.get(guildId);
  if (!s) return false;
  sessions.delete(guildId);
  clearTimeout(s.timer); clearInterval(s.silenceTimer); clearInterval(s.mixer);
  addUsage(guildId, (Date.now() - s.startedAt) / 60000);
  for (const st of s.streams.values()) { try { st.opus.destroy(); } catch {} try { st.decoder.destroy(); } catch {} }
  try { s.ws?.close(); } catch {}
  try { s.player?.stop(true); } catch {}
  try { s.connection?.destroy(); } catch {}
  logger.info(`[voice-ai] session ended guild=${guildId} reason=${reason || 'manual'}`);
  return true;
}

async function startSession({ guild, channel, textChannel, cfg, invokerId = null, personaId = null, topic = null }) {
  const { joinVoiceChannel, createAudioPlayer, createAudioResource, StreamType, EndBehaviorType, VoiceConnectionStatus, entersState } = require('@discordjs/voice');
  const prism = require('prism-media');
  const WebSocket = require('ws');
  if (!gemini.hasKey()) { const e = new Error('GEMINI_API_KEY missing'); e.code = 'noKey'; throw e; }
  if (sessions.has(guild.id)) { const e = new Error('already'); e.code = 'already'; throw e; }
  if (!canStart(guild.id, cfg.dailyMinutes)) { const e = new Error('daily limit'); e.code = 'dailyLimit'; throw e; }

  try { await Promise.race([adminServer().ensureMembers?.(guild), new Promise((r) => setTimeout(r, 3000))]); } catch { /* cache is fine */ }
  const serverContext = buildServerContext(guild, channel);

  const connection = joinVoiceChannel({ channelId: channel.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: false, selfMute: false });
  const player = createAudioPlayer();
  connection.subscribe(player);
  const session = {
    guildId: guild.id, channelId: channel.id, connection, player,
    startedAt: Date.now(), lastActivityAt: Date.now(), lastSpeechAt: 0,
    ws: null, out: null, timer: null, silenceTimer: null, mixer: null,
    streams: new Map(), queues: new Map(), rings: new Map(),
    speakingUsers: new Set(), activityActive: false, modelSpeaking: false, invokerId, lastSpeakerId: invokerId, pendingVoice: null, speechSince: new Map(), speechRms: new Map(),
    personaId: personaId || null, topic: topic || null, textChannel: textChannel || null,
    setupDone: false, pending: [], resumptionHandle: null, reconnects: 0,
  };
  sessions.set(guild.id, session);

  const newOutStream = () => {
    session.out = new PassThrough();
    player.play(createAudioResource(session.out, { inputType: StreamType.Raw }));
  };
  newOutStream();
  player.on('error', (err) => logger.warn('[voice-ai] player error:', err.message));

  const sendWs = (obj) => {
    if (session.ws?.readyState === 1 && session.setupDone) { session.ws.send(JSON.stringify(obj)); return; }
    if (session.pending.length < 600) session.pending.push(obj);
  };
  session.sendWs = sendWs;

  const sessionMs = Math.max(1, cfg.sessionMinutes || 10) * 60000;
  session.timer = setTimeout(() => {
    textChannel?.send('🎙️ انتهت جلسة الصوت المباشر (حد الجلسة). شغّلها تاني بـ `/voice-ai join`.').catch(() => {});
    stopSession(guild.id, 'session-limit');
  }, sessionMs);
  session.timer.unref?.();
  if (cfg.silenceMinutes > 0) {
    session.silenceTimer = setInterval(() => {
      if (Date.now() - session.lastActivityAt >= cfg.silenceMinutes * 60000) {
        textChannel?.send('🎙️ خرجت من الروم الصوتي عشان الصمت طوّل. شغّلني تاني بـ `/voice-ai join`.').catch(() => {});
        stopSession(guild.id, 'silence');
      }
    }, 30000);
    session.silenceTimer.unref?.();
  }
  connection.on(VoiceConnectionStatus.Disconnected, () => stopSession(guild.id, 'disconnected'));

  /* ----- Gemini Live socket with model fallback + session resumption ----- */
  const models = MODELS();
  let modelIdx = 0;
  const connectWs = () => {
    const model = models[modelIdx];
    const ws = new WebSocket(`${WS_BASE}?key=${encodeURIComponent(gemini.apiKey())}`);
    session.ws = ws; session.setupDone = false;
    ws.on('open', () => ws.send(JSON.stringify(buildSetup({
      model, voice: cfg.voice, language: cfg.language, personality: cfg.personality, guildName: guild.name,
      speed: cfg.speed, tone: cfg.tone, assistantName: cfg.assistantName, knowledge: cfg.knowledge,
      style: cfg.style, autoLanguage: cfg.autoLanguage, vadSensitivity: cfg.vadSensitivity,
      allowInterruption: cfg.allowInterruption, adminCommands: cfg.adminCommands, serverContext, resumptionHandle: session.resumptionHandle,
    }))));
    ws.on('message', async (raw) => {
      let json; try { json = JSON.parse(raw.toString()); } catch { return; }
      const msg = parseServerMessage(json);
      if (msg.type === 'setup') {
        session.setupDone = true;
        logger.info(`[voice-ai] live ready guild=${guild.id} model=${model}`);
        const queued = session.pending.splice(0);
        for (const obj of queued) { try { ws.send(JSON.stringify(obj)); } catch {} }
        if (!session.greeted) {
          session.greeted = true;
          const greeting = (cfg.greeting || `أهلًا بيكم يا جماعة، أنا ${(cfg.assistantName || 'NEXORA').trim()}، معاكم في الروم. كلموني بأي لهجة وأنا سامعكم.`)
            + (session.topic ? ` الموضوع اللي نادوني عشانه: ${session.topic} — ابدأ بيه على طول ورد عليه بشخصيتك وتخصصك.` : '');
          try { ws.send(JSON.stringify(greetingMessage(greeting))); } catch {}
        }
      } else if (msg.type === 'audio') {
        session.lastActivityAt = Date.now(); session.modelSpeaking = true;
        session.out?.write(upsample24MonoTo48Stereo(msg.data));
      } else if (msg.type === 'interrupted') {
        session.modelSpeaking = false;
        if (cfg.allowInterruption !== false) { player.stop(true); newOutStream(); }
      } else if (msg.type === 'turnComplete') session.modelSpeaking = false;
      else if (msg.type === 'inputText') {
        logger.debug(`[voice-ai] heard guild=${guild.id}: ${String(msg.data).slice(0, 120)}`);
        // Spoken summon inside the room («يا Mistral تعالي الروم عايزك في موضوع…»)
        // switches persona at once. Admin-only, like every voice entry point.
        const summon = parseVoiceSummon(msg.data);
        if (summon && summon.memberId !== session.personaId && !session.switching) {
          const speaker = guild.members?.cache?.get(session.lastSpeakerId || session.invokerId);
          if (speaker && require('../utils/permissions').hasLevel(speaker, 'mod')) {
            session.switching = true;
            summonToVoice({ guild, invoker: speaker, textChannel: session.textChannel, personaId: summon.memberId, topic: summon.topic })
              .catch((e) => logger.warn('[voice-ai] spoken summon failed:', e.message));
          }
        }
      }
      else if (msg.type === 'resumption') session.resumptionHandle = msg.data;
      else if (msg.type === 'goAway') { try { ws.close(); } catch {} }
      else if (msg.type === 'toolCall') {
        const results = [];
        for (const call of msg.data) results.push(await runVoiceTool(guild, call.name, call.args || {}, session, textChannel));
        sendWs(toolResponseMessage(msg.data, results));
      } else if (msg.type === 'error') logger.warn('[voice-ai] gemini error:', msg.data);
    });
    ws.on('error', (err) => logger.warn('[voice-ai] ws error:', err.message));
    ws.on('close', (code) => {
      if (!sessions.has(guild.id) || session.ws !== ws) return;
      session.setupDone = false;
      if (!session.greeted && modelIdx < models.length - 1) {
        modelIdx++; logger.warn(`[voice-ai] model ${model} closed (${code}) before setup, trying ${models[modelIdx]}`);
        connectWs(); return;
      }
      if (session.resumptionHandle && session.reconnects < 5) {
        session.reconnects++; logger.info(`[voice-ai] reconnecting with resumption guild=${guild.id} try=${session.reconnects}`);
        setTimeout(() => { if (sessions.has(guild.id)) connectWs(); }, 500);
        return;
      }
      textChannel?.send('🎙️ انقطع اتصال الصوت المباشر مع Gemini، فخرجت من القناة. جرّب `/voice-ai join` تاني.').catch(() => {});
      stopSession(guild.id, 'ws-close-' + code);
    });
  };
  connectWs();

  /* ----- listen: pre-subscribe everyone present (pre-roll), mix speakers ----- */
  const ensureStream = (userId) => {
    if (session.streams.has(userId)) return;
    const member = guild.members.cache.get(userId);
    if (member?.user.bot) return;
    const opus = connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.Manual } });
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    session.streams.set(userId, { opus, decoder });
    session.queues.set(userId, Buffer.alloc(0));
    session.rings.set(userId, []);
    decoder.on('data', (pcm48) => {
      if (session.activityActive || session.speakingUsers.has(userId)) {
        session.queues.set(userId, Buffer.concat([session.queues.get(userId) || Buffer.alloc(0), pcm48]));
        const lvl = rmsLevel(pcm48); session.speechRms.set(userId, Math.max(lvl, (session.speechRms.get(userId) || 0) * 0.7)); if (lvl > 100) { session.lastSpeechAt = Date.now(); session.lastActivityAt = Date.now(); }
      } else {
        const ring = session.rings.get(userId) || [];
        ring.push(pcm48);
        while (ring.length > 15) ring.shift(); // ~300ms pre-roll
        session.rings.set(userId, ring);
      }
    });
    const drop = () => { session.streams.delete(userId); session.queues.delete(userId); session.rings.delete(userId); session.speakingUsers.delete(userId); };
    opus.on('error', drop); decoder.on('error', drop);
    opus.pipe(decoder);
  };
  session.ensureStream = ensureStream;
  if (channel.members) for (const m of channel.members.values()) if (!m.user.bot) ensureStream(m.id);

  connection.receiver.speaking.on('start', (userId) => {
    const member = guild.members.cache.get(userId);
    if (member?.user.bot) return;
    ensureStream(userId);
    session.speakingUsers.add(userId);
    if (!session.speechSince.has(userId)) session.speechSince.set(userId, Date.now());
    session.lastSpeechAt = Date.now(); session.lastActivityAt = Date.now();
    const ring = session.rings.get(userId) || [];
    if (ring.length) {
      session.queues.set(userId, Buffer.concat([Buffer.concat(ring), session.queues.get(userId) || Buffer.alloc(0)]));
      session.rings.set(userId, []);
    }
    if (!session.activityActive && !session.modelSpeaking) {
      session.activityActive = true;
      session.lastSpeakerId = userId;
      sendWs(activityStartMessage());
    }
    // While the model answers: do NOT interrupt yet. The mixer promotes this
    // to a real barge-in only after sustained clear speech (shouldInterrupt);
    // short noises are dropped and the answer continues uninterrupted.
  });
  connection.receiver.speaking.on('end', (userId) => {
    session.speakingUsers.delete(userId);
    const since = session.speechSince.get(userId) || 0;
    session.speechSince.delete(userId);
    // Noise/short sound during the model's answer: discard its audio, keep answering.
    if (!session.activityActive && session.modelSpeaking && cfg.smartInterruption !== false && Date.now() - since < BARGE_IN_MS) {
      session.queues.set(userId, Buffer.alloc(0));
    }
  });

  // 20ms mixer: send mixed speech while an activity is open; close it after
  // a real pause so Gemini answers immediately (manual activityEnd).
  session.mixer = setInterval(() => {
    if (!session.activityActive && session.modelSpeaking && cfg.allowInterruption !== false) {
      for (const userId of session.speakingUsers) {
        const sustainedMs = Date.now() - (session.speechSince.get(userId) || Date.now());
        if (shouldInterrupt({ modelSpeaking: true, sustainedMs, rms: session.speechRms.get(userId) || 0, smart: cfg.smartInterruption })) {
          session.activityActive = true;
          session.lastSpeakerId = userId;
          session.lastSpeechAt = Date.now(); session.lastActivityAt = Date.now();
          player.stop(true); newOutStream(); session.modelSpeaking = false;
          sendWs(activityStartMessage());
          logger.info(`[voice-ai] smart barge-in guild=${guild.id} after ${sustainedMs}ms sustained speech`);
          break;
        }
      }
    }
    if (!session.activityActive) return;
    const frames = [];
    for (const [userId, q] of session.queues) {
      if (q.length >= FRAME48) {
        frames.push(q.subarray(0, FRAME48));
        session.queues.set(userId, q.subarray(FRAME48));
      }
    }
    if (frames.length) sendWs(audioInputMessage(downsample48StereoTo16Mono(mixPcm48(frames))));
    const queued = [...session.queues.values()].some((q) => q.length >= FRAME48);
    if (!queued && session.speakingUsers.size === 0 && Date.now() - session.lastSpeechAt >= silenceMsFor(cfg.vadSensitivity)) {
      // flush any partial tail so the last word is not clipped
      const tails = [...session.queues.values()].filter((q) => q.length >= 4);
      if (tails.length) {
        const len = Math.max(...tails.map((q) => q.length));
        const padded = tails.map((q) => Buffer.concat([q, Buffer.alloc(len - q.length)]));
        sendWs(audioInputMessage(downsample48StereoTo16Mono(mixPcm48(padded))));
        for (const userId of session.queues.keys()) session.queues.set(userId, Buffer.alloc(0));
      }
      session.activityActive = false;
      sendWs(activityEndMessage());
    }
  }, 20);
  session.mixer.unref?.();

  try { await entersState(connection, VoiceConnectionStatus.Ready, 15_000); }
  catch (e) { stopSession(guild.id, 'join-timeout'); const err = new Error('join failed'); err.code = 'joinFailed'; throw err; }
  return session;
}

/** Leave when the channel empties; subscribe newcomers for pre-roll. */
function onVoiceState(oldState, newState) {
  const guildId = newState.guild?.id || oldState.guild?.id;
  const s = sessions.get(guildId);
  if (!s) return;
  if (newState.id === newState.guild.members.me?.id && !newState.channelId) { stopSession(guildId, 'bot-left'); return; }
  const ch = newState.guild.channels.cache.get(s.channelId);
  if (!ch) { stopSession(guildId, 'channel-gone'); return; }
  if (newState.channelId === s.channelId && !newState.member?.user?.bot) s.ensureStream?.(newState.id);
  const humans = ch.members.filter((m) => !m.user.bot).size;
  if (humans === 0) stopSession(guildId, 'empty');
}

/** Session cfg for one teammate: own voice/speed/tone/character on top of guild cfg. */
function personaCfg(cfg, personaId) {
  const p = personaOf(personaId);
  if (!p) return cfg;
  let brief = '';
  try { brief = '\n' + require('./ai/team').teamBrief(personaId); } catch { /* team optional */ }
  return { ...cfg, voice: p.voice, speed: p.speed, tone: p.tone, style: p.style,
    assistantName: p.name, greeting: p.greeting,
    personality: p.character + ' أنت دلوقتي في الروم الصوتي بشخصيتك دي، ولو حد نادى زميل تاني بالاسم هييجي مكانك على طول.'
      + ' لو الموضوع خارج تخصصك، جاوب باختصار من عندك وسمِّ الزميل الأنسب واقترح ينادوه بالاسم.' + brief,
    // Only مساعد الإدارة executes spoken admin orders; everyone else talks.
    adminCommands: personaId === 'gemini2' ? cfg.adminCommands : false };
}

/**
 * Call one teammate into the caller's voice room NOW. Returns
 * { ok, message } with a ready Arabic line for the room/chat — never silent:
 * not in voice / no permission / disabled all say exactly what to do.
 * An active session with another persona switches (one bot, one connection).
 */
async function summonToVoice({ guild, invoker, textChannel = null, personaId, topic = null }) {
  const p = personaOf(personaId);
  if (!p) return { ok: false, message: 'ما عرفتش مين العضو ده من الفريق.' };
  const cfg = cfgFor(guild.id);
  if (!cfg.enabled) return { ok: false, message: 'الصوت المباشر مقفل من إعدادات اللوحة، فما أقدر أجي الروم دلوقتي.' };
  if (cfg.teamSummon === false) return { ok: false, message: 'نداء أعضاء الفريق للروم الصوتي مقفول من إعدادات اللوحة.' };
  const perms = require('../utils/permissions');
  const allowedRole = cfg.allowedRoles.length && invoker?.roles?.cache?.some((r) => cfg.allowedRoles.includes(r.id));
  if (!invoker || (!perms.hasLevel(invoker, 'mod') && !allowedRole)) {
    return { ok: false, message: 'الروم الصوتي للإدارة بس، فما أقدر أجي على نداء غير الإدارة.' };
  }
  const channel = invoker.voice?.channel;
  if (!channel) return { ok: false, message: `أنا ${p.name} وجاهز أجي على طول 🎙️ — بس ادخل روم صوتي الأول وناديني تاني، وأنا أجيك في نفس اللحظة.` };
  if (cfg.allowedChannels.length && !cfg.allowedChannels.includes(channel.id)) {
    return { ok: false, message: 'الروم ده مش من الرومات الصوتية المسموحة في إعدادات اللوحة.' };
  }
  const { PermissionFlagsBits } = require('discord.js');
  const myPerms = channel.permissionsFor?.(guild.members?.me);
  if (myPerms && !myPerms.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
    return { ok: false, message: `ما عنديش صلاحية الدخول والكلام في <#${channel.id}>، فعّلوها لي وأجي على طول.` };
  }
  const existing = sessions.get(guild.id);
  if (existing && existing.personaId === personaId && String(existing.channelId) === String(channel.id)) {
    if (topic) existing.sendWs?.(greetingMessage(`الموضوع: ${topic} — رد عليه دلوقتي بشخصيتك وتخصصك.`));
    return { ok: true, already: true, message: `أنا أصلًا معاكم في الروم 🎙️${topic ? `، وبدأت في موضوع «${topic}».` : '، كلموني.'}` };
  }
  if (!gemini.hasKey()) return { ok: false, message: 'مفتاح Gemini مش موجود في الاستضافة، فالصوت المباشر مش هيشتغل.' };
  if (!canStart(guild.id, cfg.dailyMinutes)) return { ok: false, message: `وصلنا الحد اليومي للصوت المباشر (${cfg.dailyMinutes} دقيقة)، جرّب بكرة أو زوّد الحد من اللوحة.` };
  const switching = Boolean(existing);
  if (existing) stopSession(guild.id, 'persona-switch');
  try {
    await startSession({ guild, channel, textChannel, cfg: personaCfg(cfg, personaId), invokerId: invoker.id, personaId, topic });
  } catch (e) {
    logger.warn('[voice-ai] summon failed guild=' + guild.id + ' persona=' + personaId + ': ' + e.message);
    return { ok: false, message: `ما قدرتش أدخل الروم دلوقتي (${e.code || 'joinFailed'})، اتأكد من صلاحياتي وجرّب تاني.` };
  }
  try { require('./ai/team').share(guild.id, personaId, 'voice-summon', `اتنادى للروم الصوتي${topic ? ' في موضوع: ' + topic : ''}`); } catch { /* optional */ }
  return { ok: true, switched: switching,
    message: `${switching ? 'بدّلت وجيت مكان زميلي' : 'جيت'} 🎙️ أنا **${p.name}** في <#${channel.id}>${topic ? `، وموضوعنا «${topic}»` : ''}. كلموني بصوتكم.` };
}

/**
 * Team-room entry point: staff write «يا Groq تعال الروم عايزك في موضوع…»
 * in «غرفة-الفريق» → that member alone comes to their voice room and answers
 * in the room as itself. Returns true when it handled the message.
 */
async function handleSummonMessage(message) {
  if (!message?.guild || message.author?.bot || message.system) return null;
  const summon = parseVoiceSummon(message.content);
  if (!summon) return null;
  const teamRoom = require('./ai/teamRoom');
  const s = settings.get(message.guild.id);
  const cfg = teamRoom.cfgOf(s);
  const ch = message.channel || {};
  const inRoom = (cfg.channelId && String(ch.id) === String(cfg.channelId)) || teamRoom.isTeamRoomName(ch.name);
  if (!inRoom || !cfg.enabled) return null;
  if (!teamRoom.isStaff(message, s)) return true; // staff-only room; never summon for outsiders
  const out = await summonToVoice({ guild: message.guild, invoker: message.member, textChannel: ch, personaId: summon.memberId, topic: summon.topic });
  await teamRoom.sendAs(ch, message.guild, summon.memberId, out.message)
    .catch((e) => logger.warn('[voice-ai] summon reply failed: ' + e.message));
  return true;
}

function cfgFor(guildId) {
  const s = settings.get(guildId).voiceAi || {};
  return { enabled: s.enabled !== false, voice: VOICES.includes(s.voice) ? s.voice : 'Puck', language: s.language || 'ar', autoLanguage: !!s.autoLanguage,
    personality: s.personality || null, assistantName: s.assistantName || null, greeting: s.greeting || null, knowledge: s.knowledge || null,
    speed: SPEEDS.includes(s.speed) ? s.speed : 'normal', tone: TONES.includes(s.tone) ? s.tone : 'friendly',
    style: ['brief', 'detailed', 'funny', 'formal'].includes(s.style) ? s.style : 'brief',
    vadSensitivity: ['low', 'normal', 'high'].includes(s.vadSensitivity) ? s.vadSensitivity : 'normal',
    allowInterruption: s.allowInterruption !== false, smartInterruption: s.smartInterruption !== false, adminCommands: s.adminCommands !== false,
    teamSummon: s.teamSummon !== false,
    allowedChannels: Array.isArray(s.allowedChannels) ? s.allowedChannels : [], allowedRoles: Array.isArray(s.allowedRoles) ? s.allowedRoles : [],
    silenceMinutes: s.silenceMinutes ?? 3, sessionMinutes: s.sessionMinutes ?? 10, dailyMinutes: s.dailyMinutes ?? 60 };
}

const sessionPersona = (guildId) => sessions.get(guildId)?.personaId || null;
module.exports = { PERSONAS, personaOf, parseVoiceSummon, personaCfg, summonToVoice, handleSummonMessage, sessionPersona, shouldInterrupt, BARGE_IN_MS, BARGE_IN_RMS, runVoiceCommand, confirmVoiceCommand, VOICES, MALE_VOICES, FEMALE_VOICES, SPEEDS, TONES, MODELS, VOICE_TOOLS, speedInstruction, toneInstruction, greetingMessage, downsample48StereoTo16Mono, upsample24MonoTo48Stereo, mixPcm48, rmsLevel, silenceMsFor, buildSetup, buildServerContext, cleanForVoice, runVoiceTool, parseServerMessage, audioInputMessage, activityStartMessage, activityEndMessage, toolResponseMessage, usedToday, addUsage, canStart, hasSession, startSession, stopSession, onVoiceState, cfgFor, _usage: usage, _sessions: sessions };

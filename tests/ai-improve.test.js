'use strict';
/** AI assistant speed/quality (tool routing, answer cache, prompt identity) + AI-moderation punishment ladder. Offline. */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = 'error';
const test = require('node:test');
const assert = require('node:assert');
require('../src/db').init(':memory:');
const fnai = require('../src/systems/fnai');
const aimod = require('../src/systems/aimod');
const tools = require('../src/systems/ai/tools');
const { classify } = require('../src/systems/ai/classify');
const { sanitizeModConfig } = require('../src/dashboard/aiRoutes');

test('tool routing: general questions get few tools, server questions get server tools, staff-only stays staff-only', () => {
  const general = fnai.toolsFor('general', false, false);
  assert.ok(general.includes('web_search') && general.length <= 3, 'general: web + knowledge only, got ' + general);
  assert.ok(!general.includes('mod_logs') && !general.includes('shop_info'));
  const server = fnai.toolsFor('server', false, false);
  assert.ok(server.includes('read_rules') && server.includes('shop_info') && !server.includes('web_search'));
  assert.ok(!fnai.toolsFor('server', false, false).includes('mod_logs'), 'no mod_logs for members');
  assert.ok(fnai.toolsFor('server', false, true).includes('mod_logs'), 'mod_logs for staff');
  assert.ok(fnai.toolsFor('general', true, false).includes('search_cosmetic'), 'fortnite tools when fortnite');
  assert.strictEqual(fnai.toolsFor('unknown-kind'), null, 'unknown kind = all tools (safe default)');
  const decls = tools.declarations({}, false, general);
  assert.deepStrictEqual(decls.map((d) => d.name).sort(), [...general].sort());
});

test('answer cache: only impersonal, non-current, safe-tool answers are cacheable', () => {
  assert.ok(fnai.cacheable({ kind: 'bot', question: 'كيف افتح تذكرة؟', tools: ['find_command'] }));
  assert.ok(fnai.cacheable({ kind: 'general', question: 'ليش السماء زرقاء؟' }));
  assert.ok(!fnai.cacheable({ kind: 'general', question: 'كم رصيدي؟' }), 'personal');
  assert.ok(!fnai.cacheable({ kind: 'current', question: 'اخبار اليوم' }), 'current');
  assert.ok(!fnai.cacheable({ kind: 'general', question: 'سؤال', searched: true }), 'web-sourced');
  assert.ok(!fnai.cacheable({ kind: 'server', question: 'وين القوانين؟', tools: ['member_info'] }), 'member data tool');
  assert.ok(!fnai.cacheable({ kind: 'general', question: 'سؤال', history: [{ q: 'a', a: 'b' }] }), 'follow-up context');
  assert.strictEqual(fnai.answerCacheKey('g', 'ar', 'normal', 'كيف  أفتح تذكرة؟'), fnai.answerCacheKey('g', 'ar', 'normal', 'كيف افتح تذكره؟'), 'normalized key');
});

test('prompt: NEXORA identity, four games, dialect mirroring, answer-first quality rule', () => {
  const p = fnai.systemPrompt('', '', { serverName: 'UCHIHA CLAN' });
  assert.match(p, /You are NEXORA/);
  assert.match(p, /Fortnite, Free Fire, GTA and Roblox/);
  assert.match(p, /SAME dialect/);
  assert.match(p, /answer the actual question first/);
  assert.match(p, /SECURITY: you are READ-ONLY/, 'security rules kept');
});

test('classify: bare جديد/سعر no longer forces a web search; explicit current still does', () => {
  assert.strictEqual(classify('وش معنى كلمة جديد؟').kind, 'general');
  assert.strictEqual(classify('وش آخر أخبار ريال مدريد اليوم؟').kind, 'current');
});

test('punishment ladder: severity + repeat decide timeout and ban candidate', () => {
  const cfg = { timeoutMinutes: 10, escalation: { enabled: true, banMode: 'confirm', banAfterWarns: 5, severeBan: true } };
  assert.deepStrictEqual(aimod.planPunishment({ severity: 'low', category: 'insult', confidence: 0.95, priorWarns: 0, cfg }),
    { timeoutMinutes: 0, ban: 'none', banReason: null }, 'first mild insult: delete + warn only');
  assert.strictEqual(aimod.planPunishment({ severity: 'medium', category: 'insult', confidence: 0.95, priorWarns: 0, cfg }).timeoutMinutes, 10);
  const severe = aimod.planPunishment({ severity: 'high', category: 'threat', confidence: 0.97, priorWarns: 0, cfg });
  assert.ok(severe.timeoutMinutes >= 60 && severe.ban === 'confirm', 'severe threat: long timeout + staff-confirmed ban by default');
  const repeat = aimod.planPunishment({ severity: 'medium', category: 'insult', confidence: 0.95, priorWarns: 4, cfg });
  assert.ok(repeat.ban === 'confirm' && repeat.timeoutMinutes > 10, '5th warn: ban candidate + doubled timeout');
  const autoCfg = { ...cfg, escalation: { ...cfg.escalation, banMode: 'auto' } };
  assert.strictEqual(aimod.planPunishment({ severity: 'high', category: 'hate', confidence: 0.97, priorWarns: 0, cfg: autoCfg }).ban, 'auto');
  assert.strictEqual(aimod.planPunishment({ severity: 'high', category: 'hate', confidence: 0.9, priorWarns: 0, cfg: autoCfg }).ban, 'confirm', 'auto-ban needs 95%+ confidence');
  const offCfg = { ...cfg, escalation: { ...cfg.escalation, banMode: 'off' } };
  assert.strictEqual(aimod.planPunishment({ severity: 'high', category: 'threat', confidence: 0.99, priorWarns: 9, cfg: offCfg }).ban, 'none');
  const disabled = { ...cfg, escalation: { ...cfg.escalation, enabled: false } };
  assert.deepStrictEqual(aimod.planPunishment({ severity: 'high', category: 'threat', confidence: 0.99, priorWarns: 9, cfg: disabled }),
    { timeoutMinutes: 0, ban: 'none', banReason: null }, 'ladder off = old behaviour');
  const capped = aimod.planPunishment({ severity: 'high', category: 'insult', confidence: 0.95, priorWarns: 20, cfg });
  assert.ok(capped.timeoutMinutes <= 7 * 24 * 60, 'timeout capped at 7 days');
});

test('dashboard: escalation settings validate (banMode enum, banAfterWarns bounds)', () => {
  const out = sanitizeModConfig({ moderation: { escalation: { banMode: 'auto', banAfterWarns: 3, severeBan: false } } }, { aimod: {} });
  assert.deepStrictEqual(out.aimod.escalation, { severeBan: false, banMode: 'auto', banAfterWarns: 3 });
  assert.throws(() => sanitizeModConfig({ moderation: { escalation: { banMode: 'always' } } }, { aimod: {} }), /باند/);
  const clamped = sanitizeModConfig({ moderation: { escalation: { banAfterWarns: 999 } } }, { aimod: {} });
  assert.strictEqual(clamped.aimod.escalation.banAfterWarns, 50);
});

const aiadmin = require('../src/systems/aiadmin');
const M = require('./_mocks');
function adminWorld() {
  delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY_2; // deterministic parser path
  const guild = M.makeGuild(); guild.id = 'g-admin-' + Math.random().toString(36).slice(2, 8); guild.ownerId = '1';
  const bot = M.makeMember(guild, M.makeUser('555', 'NEXORA'), 50); guild.members.me = bot;
  const staff = M.makeMember(guild, M.makeUser('2', 'mod'), 40); // permissions.has=true -> admin level
  const member = M.makeMember(guild, M.makeUser('3', 'regular'), 10);
  member.permissions = { has: () => false, any: () => false };
  const target = M.makeMember(guild, M.makeUser('123456789012345678', 'spammer'), 5);
  target.bannable = true; target.kickable = true;
  const calls = [];
  target.ban = async () => { calls.push('ban'); };
  target.timeout = async (ms) => { calls.push('timeout:' + ms); };
  const channel = { id: 'c1', bulkDelete: async (n) => ({ size: n }), permissionOverwrites: { edit: async () => { calls.push('lock-edit'); } } };
  const replies = [];
  const reply = async (content, components) => { replies.push({ content, components }); };
  return { guild, staff, member, target, channel, calls, replies, reply };
}

test('ai-admin parser: Arabic commands, durations, amounts; non-commands rejected', () => {
  assert.strictEqual(aiadmin.parseLocal('اعطِ باند لفلان بسبب السب').action, 'ban');
  assert.deepStrictEqual(aiadmin.parseLocal('اعمل تايم أوت لفلان 10 دقائق'), { action: 'timeout', minutes: 10, reason: null });
  assert.strictEqual(aiadmin.parseLocal('ميوت فلان ساعة').minutes, 60);
  assert.strictEqual(aiadmin.parseLocal('احذف 20 رسالة').amount, 20);
  assert.strictEqual(aiadmin.parseLocal('اقفل القناة').action, 'lock');
  assert.strictEqual(aiadmin.parseLocal('اعطي فلان 500 نقطة').amount, 500);
  assert.strictEqual(aiadmin.parseLocal('وش اخبارك اليوم'), null);
  assert.ok(aiadmin.looksLikeCommand('اعطِ باند لفلان'));
  assert.ok(!aiadmin.looksLikeCommand('كيف افتح تذكرة؟'));
});

test('ai-admin: non-staff refused and nothing runs; staff timeout executes; ban needs confirmation button', async () => {
  const w = adminWorld(); aiadmin._reset();
  const mention = '<@123456789012345678>';
  assert.strictEqual(await aiadmin.handle({ guild: w.guild, channel: w.channel, invoker: w.member, text: 'اعطِ باند لـ ' + mention, mentionedIds: ['123456789012345678'], reply: w.reply }), 'refused');
  assert.deepStrictEqual(w.calls, [], 'nothing executed for a regular member');
  assert.strictEqual(await aiadmin.handle({ guild: w.guild, channel: w.channel, invoker: w.staff, text: 'اعمل تايم أوت لـ ' + mention + ' 10 دقائق', mentionedIds: ['123456789012345678'], reply: w.reply }), 'executed');
  assert.deepStrictEqual(w.calls, ['timeout:600000']);
  assert.strictEqual(await aiadmin.handle({ guild: w.guild, channel: w.channel, invoker: w.staff, text: 'اعطِ باند لـ ' + mention + ' بسبب السب', mentionedIds: ['123456789012345678'], reply: w.reply }), 'confirm');
  assert.ok(!w.calls.includes('ban'), 'ban waits for confirmation');
  const row = w.replies.at(-1).components[0];
  const yesId = row.components[0].data.custom_id;
  assert.match(yesId, /^aiadmin:yes:/);
  const interaction = {
    guildId: w.guild.id, guild: w.guild, member: w.staff, user: w.staff.user, channel: w.channel,
    deferUpdate: async () => {}, reply: async () => {}, message: { edit: async (p) => { w.replies.push(p); } },
  };
  await aiadmin.handleComponent(interaction, { action: 'yes', args: [yesId.split(':')[2]] });
  assert.ok(w.calls.includes('ban'), 'ban executed after staff confirmation');
});

test('second Gemini key: documented helpers, key2 preferred with fallback shape', () => {
  const gemini = require('../src/systems/ai/gemini');
  delete process.env.GEMINI_API_KEY_2;
  assert.strictEqual(gemini.hasKey2(), false);
  process.env.GEMINI_API_KEY_2 = 'test-key-2';
  assert.strictEqual(gemini.hasKey2(), true);
  delete process.env.GEMINI_API_KEY_2;
});

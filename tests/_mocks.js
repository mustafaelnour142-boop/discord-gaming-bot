'use strict';
/** Minimal discord.js-like mocks for offline smoke tests (no network, no token). */
const { Collection, ChannelType } = require('discord.js');

let seq = 1000;
const nextId = () => String(++seq);
const asyncNoop = async () => {};

function makeRole(guild, name = 'Role', position = 1) {
  const role = { id: nextId(), name, position, color: 0, hexColor: '#000000', members: new Collection(), createdTimestamp: Date.now(), guild, delete: asyncNoop, toString() { return `<@&${this.id}>`; } };
  guild.roles.cache.set(role.id, role);
  return role;
}

function makeMessage(channel, content = '') {
  return { id: nextId(), content, channel, guild: channel.guild, author: { id: '1', bot: false, tag: 'u#1' }, embeds: [], attachments: new Collection(), pinned: false,
    edit: async () => {}, delete: async () => {}, pin: async () => {}, reply: async () => makeMessage(channel), url: 'https://discord.com', createdAt: new Date(), createdTimestamp: Date.now() };
}

function makeChannel(guild, name = 'general', type = ChannelType.GuildText) {
  const ch = {
    id: nextId(), name, type, guild, parentId: null, members: new Collection(),
    isTextBased: () => type !== ChannelType.GuildCategory, isVoiceBased: () => type === ChannelType.GuildVoice,
    send: async (p) => makeMessage(ch, p?.content), messages: { fetch: async (q) => (typeof q === 'string' ? makeMessage(ch) : new Collection()) },
    permissionOverwrites: { edit: asyncNoop, create: asyncNoop, delete: asyncNoop }, bulkDelete: async (l) => new Collection(l.map((m) => [m.id, m])),
    setName: asyncNoop, setUserLimit: asyncNoop, delete: asyncNoop, toString() { return `<#${this.id}>`; },
  };
  guild.channels.cache.set(ch.id, ch);
  return ch;
}

function makeUser(id, username = `user${id}`) {
  return { id, username, tag: `${username}#0001`, bot: false, createdTimestamp: Date.now() - 864e6, displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png', send: asyncNoop, toString() { return `<@${id}>`; } };
}

function makeMember(guild, user, position = 10) {
  const roles = new Collection();
  const member = {
    id: user.id, user, guild, displayName: user.username, nickname: null, joinedTimestamp: Date.now() - 864e8, manageable: true, moderatable: true, presence: null,
    roles: { cache: roles, highest: { position }, add: async (r) => { const id = r?.id || r; roles.set(id, guild.roles.cache.get(id) || { id }); }, remove: async (r) => { roles.delete(r?.id || r); } },
    permissions: { has: () => true, any: () => true },
    permissionsIn: () => ({ missing: () => [] }),
    voice: { channel: null, setChannel: asyncNoop, setMute: asyncNoop, disconnect: asyncNoop },
    kick: asyncNoop, timeout: asyncNoop, setNickname: asyncNoop, send: asyncNoop, displayAvatarURL: user.displayAvatarURL,
  };
  guild.members.cache.set(user.id, member);
  return member;
}

function makeGuild() {
  const guild = { id: nextId(), name: 'Test Server', ownerId: '1', memberCount: 3, premiumTier: 0, premiumSubscriptionCount: 0, createdTimestamp: Date.now(), afkChannelId: null, iconURL: () => null };
  guild.roles = { cache: new Collection(), create: async ({ name }) => makeRole(guild, name) };
  guild.roles.everyone = makeRole(guild, '@everyone', 0);
  guild.channels = { cache: new Collection(), create: async ({ name, type }) => makeChannel(guild, name, type), fetch: async (id) => guild.channels.cache.get(id) };
  guild.members = { cache: new Collection(), fetch: async (id) => (id ? guild.members.cache.get(id?.user?.id || id) || null : guild.members.cache), ban: asyncNoop, unban: asyncNoop };
  guild.bans = { fetch: async () => ({ user: makeUser('99') }) };
  guild.voiceStates = { cache: new Collection() };
  return guild;
}

function makeClient(commands) {
  const users = new Collection();
  return {
    user: makeUser('0', 'Bot'), ws: { ping: 42 }, uptime: 1000, commands, guilds: { cache: new Collection() },
    users: { fetch: async (id) => users.get(id) || makeUser(id) },
  };
}

/** Build an options resolver from a flat values object. */
function makeOptions({ sub = null, group = null, values = {}, focused = { name: 'x', value: '' } }) {
  const get = (n) => (values[n] === undefined ? null : values[n]);
  return {
    getSubcommand: () => sub, getSubcommandGroup: () => group,
    getString: get, getInteger: get, getNumber: get, getBoolean: get, getUser: get, getRole: get, getChannel: get, getAttachment: get, getMember: get,
    getFocused: (full) => (full ? focused : focused.value),
  };
}

function makeInteraction({ client, guild, member, channel, commandName, options }) {
  const replies = [];
  const i = {
    id: nextId(), client, guild, guildId: guild.id, member, user: member.user, channel, channelId: channel.id, commandName, options,
    replied: false, deferred: false, replies,
    inGuild: () => true, isRepliable: () => true, isChatInputCommand: () => true, isAutocomplete: () => false, isButton: () => false, isAnySelectMenu: () => false, isModalSubmit: () => false,
    reply: async (p) => { i.replied = true; replies.push(p); return { resource: { message: makeMessage(channel) } }; },
    deferReply: async () => { i.deferred = true; },
    editReply: async (p) => { replies.push(p); return makeMessage(channel); },
    followUp: async (p) => { replies.push(p); return makeMessage(channel); },
    fetchReply: async () => makeMessage(channel),
    showModal: async (m) => { replies.push({ modal: m }); },
    respond: async (choices) => { replies.push({ choices }); },
    update: async (p) => { replies.push(p); },
  };
  return i;
}

module.exports = { makeGuild, makeChannel, makeMember, makeUser, makeRole, makeClient, makeInteraction, makeOptions, makeMessage };

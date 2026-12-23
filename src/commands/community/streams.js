'use strict';
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { streams: repo } = require('../../db/repositories');
const settings = require('../../db/repositories/settings');
const streams = require('../../systems/streams');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

const MAX_CREATORS = 25;
const creatorOpt = (o) => o.setName('creator').setDescription('صانع المحتوى').setRequired(true).setAutocomplete(true);

/** Live-stream & upload alerts for YouTube (RSS) and Twitch (Helix, optional). TikTok: no official API. */
module.exports = {
  data: new SlashCommandBuilder().setName('streams').setDescription('تنبيهات البث المباشر والفيديوهات الجديدة (YouTube / Twitch / Kick / Reddit)')
    .addSubcommand((s) => s.setName('setup').setDescription('قناة الإعلانات ورتبة المنشن الافتراضية')
      .addChannelOption((o) => o.setName('channel').setDescription('قناة الإعلانات').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addRoleOption((o) => o.setName('ping_role').setDescription('رتبة تُمنشن مع كل تنبيه (اختياري)'))
      .addBooleanOption((o) => o.setName('enabled').setDescription('تفعيل التنبيهات')))
    .addSubcommand((s) => s.setName('add').setDescription('متابعة صانع محتوى')
      .addStringOption((o) => o.setName('platform').setDescription('المنصة').setRequired(true).addChoices({ name: '▶️ YouTube', value: 'youtube' }, { name: '🟣 Twitch', value: 'twitch' }, { name: '🟢 Kick', value: 'kick' }, { name: '🟠 Reddit', value: 'reddit' }))
      .addStringOption((o) => o.setName('channel').setDescription('YouTube: رابط القناة أو @handle أو UC… • Twitch/Kick: اسم القناة • Reddit: r/اسم أو u/اسم').setRequired(true).setMaxLength(200))
      .addRoleOption((o) => o.setName('ping_role').setDescription('رتبة منشن خاصة بهذا الصانع (اختياري)'))
      .addChannelOption((o) => o.setName('announce_channel').setDescription('قناة خاصة بهذا الصانع (اختياري)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((s) => s.setName('remove').setDescription('إلغاء متابعة صانع محتوى').addStringOption(creatorOpt))
    .addSubcommand((s) => s.setName('list').setDescription('صناع المحتوى المتابَعون'))
    .addSubcommand((s) => s.setName('test').setDescription('إرسال تنبيه تجريبي لآخر فيديو/بث').addStringOption(creatorOpt))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  permission: 'admin',
  cooldown: 5,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const s = settings.get(g);
    if (sub === 'setup') {
      const ch = interaction.options.getChannel('channel');
      settings.set(g, 'channels.streams', ch.id);
      const role = interaction.options.getRole('ping_role');
      if (role) settings.set(g, 'streams.pingRole', role.id);
      const en = interaction.options.getBoolean('enabled');
      if (en !== null) settings.set(g, 'streams.enabled', en);
      return reply.ok(interaction, 'streams.setupDone', { channel: `<#${ch.id}>`, role: role ? `<@&${role.id}>` : '—', twitch: `${t(g, streams.twitchEnabled() ? 'streams.twitchOn' : 'streams.twitchOff')}\n${t(g, streams.kickEnabled() ? 'streams.kickOn' : 'streams.kickOff')}` }, true);
    }
    if (sub === 'list') {
      const rows = repo.list(g);
      const lines = rows.map((r) => `\`#${r.id}\` ${streams.PLATFORM[r.platform]?.emoji || ''} **${r.name || r.channel_id}**${r.announce_channel ? ` → <#${r.announce_channel}>` : ''}${r.ping_role ? ` • <@&${r.ping_role}>` : ''}${(r.platform === 'twitch' && !streams.twitchEnabled()) || (r.platform === 'kick' && !streams.kickEnabled()) ? ' ⚠️' : ''}`);
      const e = embeds.info(g, lines.join('\n') || t(g, 'streams.none')).setTitle(t(g, 'streams.listTitle', { n: rows.length, max: MAX_CREATORS }))
        .addFields({ name: t(g, 'streams.channelLabel'), value: s.channels.streams ? `<#${s.channels.streams}>` : t(g, 'streams.noChannel'), inline: true },
          { name: 'Twitch', value: t(g, streams.twitchEnabled() ? 'streams.twitchOn' : 'streams.twitchOff'), inline: true },
          { name: 'Kick', value: t(g, streams.kickEnabled() ? 'streams.kickOn' : 'streams.kickOff'), inline: true });
      return reply.embed(interaction, e, true);
    }
    if (sub === 'remove') {
      if (!repo.remove(g, Number(interaction.options.getString('creator')))) throw new UserError('streams.notFound');
      return reply.ok(interaction, 'streams.removed', {}, true);
    }
    if (sub === 'test') {
      const row = repo.get(g, Number(interaction.options.getString('creator')));
      if (!row) throw new UserError('streams.notFound');
      await interaction.deferReply({ flags: reply.Ephemeral });
      let item = null;
      if (row.platform === 'youtube') item = (await streams.fetchYouTube(row.channel_id).catch(() => null))?.items?.[0] || null;
      else if (row.platform === 'reddit') { const feed = await streams.fetchReddit(row.channel_id).catch(() => null); item = feed?.items?.[0] || null; }
      else if (row.platform === 'kick') { if (!streams.kickEnabled()) throw new UserError('streams.kickDisabled'); const ch = await streams.kickChannel(row.channel_id).catch(() => null); if (ch) item = ch.item || { id: 'test', title: ch.name, url: `https://kick.com/${ch.slug}`, author: ch.name }; }
      else if (streams.twitchEnabled()) { const u = await streams.twitchUser(row.channel_id).catch(() => null); if (u) item = { id: 'test', title: u.description || u.display_name, url: `https://www.twitch.tv/${u.login}`, author: u.display_name, image: u.offline_image_url || u.profile_image_url }; }
      else throw new UserError('streams.twitchDisabled');
      if (!item) throw new UserError('streams.fetchFailed');
      return interaction.editReply({ content: t(g, 'streams.testNote'), embeds: [streams.alertEmbed(g, row, item, row.platform === 'youtube' ? 'upload' : row.platform === 'reddit' ? 'post' : 'live')] });
    }
    // add
    const platform = interaction.options.getString('platform');
    const input = interaction.options.getString('channel');
    if (repo.count(g) >= MAX_CREATORS) throw new UserError('streams.limit', { max: MAX_CREATORS });
    await interaction.deferReply({ flags: reply.Ephemeral });
    let channelId; let name;
    if (platform === 'youtube') {
      const parsed = streams.parseYouTubeInput(input);
      if (!parsed) throw new UserError('streams.badYouTube');
      channelId = parsed.channelId || await streams.resolveHandle(parsed.handle).catch(() => null);
      if (!channelId) throw new UserError('streams.handleNotResolved');
      const feed = await streams.fetchYouTube(channelId).catch(() => null);
      if (!feed) throw new UserError('streams.badYouTube');
      name = feed.title;
    } else if (platform === 'reddit') {
      const id = streams.parseRedditInput(input);
      if (!id) throw new UserError('streams.badReddit');
      const feed = await streams.fetchReddit(id).catch(() => null);
      if (!feed) throw new UserError('streams.badReddit');
      channelId = id; name = feed.title;
    } else if (platform === 'kick') {
      if (!streams.kickEnabled()) throw new UserError('streams.kickDisabled');
      const slug = streams.parseKickInput(input);
      if (!slug) throw new UserError('streams.badKick');
      const ch = await streams.kickChannel(slug).catch(() => null);
      if (!ch) throw new UserError('streams.badKick');
      channelId = ch.slug; name = ch.name;
    } else {
      if (!streams.twitchEnabled()) throw new UserError('streams.twitchDisabled');
      const login = streams.parseTwitchInput(input);
      if (!login) throw new UserError('streams.badTwitch');
      const user = await streams.twitchUser(login).catch(() => null);
      if (!user) throw new UserError('streams.badTwitch');
      channelId = user.login; name = user.display_name;
    }
    repo.add(g, { platform, channelId, name, announceChannel: interaction.options.getChannel('announce_channel')?.id, pingRole: interaction.options.getRole('ping_role')?.id, addedBy: interaction.user.id });
    const target = interaction.options.getChannel('announce_channel')?.id || s.channels.streams;
    return interaction.editReply({ embeds: [embeds.success(g, `${t(g, 'streams.added', { name, platform: streams.PLATFORM[platform].label })}${target ? '' : `\n${t(g, 'streams.noChannelWarn')}`}`)] });
  },
  async autocomplete(interaction) {
    const q = interaction.options.getFocused();
    await interaction.respond(repo.search(interaction.guildId, q).map((r) => ({ name: `#${r.id} ${streams.PLATFORM[r.platform]?.label || r.platform} • ${r.name || r.channel_id}`.slice(0, 100), value: String(r.id) })));
  },
};

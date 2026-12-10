'use strict';
const { SlashCommandBuilder } = require('discord.js');
const games = require('../../config/games');
const { members } = require('../../db/repositories');
const config = require('../../config');
const fortniteApi = require('../../systems/fortniteApi');
const gameRoles = require('../../systems/gameRoles');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { UserError } = require('../../utils/errors');

/** Link a game account (any supported game) to Discord (feature 38) + set rank role (feature 16). */
module.exports = {
  data: new SlashCommandBuilder().setName('link').setDescription('ربط حساب لعبتك (فورت نايت، FC، GTA، سكيت، فري فاير…) بحسابك')
    .addSubcommand((s) => s.setName('set').setDescription('ربط حساب')
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addStringOption((o) => o.setName('account').setDescription('اسم الحساب أو الـ ID في اللعبة (Epic، EA ID، Rockstar، UID…)').setRequired(true).setMaxLength(64))
      .addStringOption((o) => o.setName('platform').setDescription('المنصة').addChoices({ name: 'PlayStation', value: 'ps' }, { name: 'Xbox', value: 'xbox' }, { name: 'PC', value: 'pc' }, { name: 'Mobile', value: 'mobile' }, { name: 'Switch', value: 'switch' })))
    .addSubcommand((s) => s.setName('rank').setDescription('حدّد رانكك في اللعبة (يعطيك رتبة)')
      .addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))
      .addStringOption((o) => o.setName('rank').setDescription('الرانك').setRequired(true).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('view').setDescription('عرض الحسابات المربوطة').addUserOption((o) => o.setName('user').setDescription('العضو')))
    .addSubcommand((s) => s.setName('remove').setDescription('إلغاء الربط').addStringOption((o) => o.setName('game').setDescription('اللعبة').setRequired(true).addChoices(...games.choices()))),
  cooldown: 10,
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const game = interaction.options.getString('game');
    if (sub === 'set') {
      const account = interaction.options.getString('account').trim();
      let verified = false;
      if (game === 'fortnite' && config.fortniteApiKey) {
        await interaction.deferReply({ flags: reply.Ephemeral });
        try { await fortniteApi.stats(account); verified = true; } catch (e) { if (e.code === 'NOT_FOUND') throw new UserError('stats.notFound'); }
      }
      members.setLink(g, interaction.user.id, game, account, null, interaction.options.getString('platform'));
      const role = await gameRoles.ensureGameRole(interaction.guild, game).catch(() => null);
      if (role) await interaction.member.roles.add(role).catch(() => {});
      return reply.ok(interaction, 'link.linked', { game: games.displayName(game), account, verified: verified ? '✅' : '' }, true);
    }
    if (sub === 'rank') {
      const role = await gameRoles.setRank(interaction.member, game, interaction.options.getString('rank'));
      return reply.ok(interaction, 'gameroles.rankSet', { role: `<@&${role.id}>` }, true);
    }
    if (sub === 'remove') { if (!members.removeLink(g, interaction.user.id, game)) throw new UserError('link.notLinked'); return reply.ok(interaction, 'link.removed', {}, true); }
    const user = interaction.options.getUser('user') || interaction.user;
    const links = members.getLinks(g, user.id);
    return reply.embed(interaction, embeds.info(g, links.map((l) => `${games.displayName(l.game)}\n> 👤 \`${l.account || '—'}\` ${l.platform ? `• ${l.platform}` : ''} ${l.rank ? `• 🏅 ${l.rank}` : ''}`).join('\n') || t(g, 'link.none')).setTitle(t(g, 'link.title', { user: user.username })));
  },
  autocomplete: require('./lfg').autocomplete,
};

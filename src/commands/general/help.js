'use strict';
const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder, MessageFlags } = require('discord.js');
const { t } = require('../../utils/i18n');
const embeds = require('../../utils/embeds');
const perms = require('../../utils/permissions');
const games = require('../../config/games');
const about = require('../../config/about');
const config = require('../../config');

const CATEGORY_EMOJI = { general: '📌', moderation: '🛡️', admin: '⚙️', gaming: '🎮', economy: '🪙', community: '🤝', fun: '🎉' };

function settingsLang(guildId) { try { return require('../../db/repositories/settings').get(guildId).language; } catch { return 'ar'; } }

function describe(cmd) {
  const json = cmd.data.toJSON();
  const subs = (json.options || []).flatMap((o) => (o.type === 1 ? [`/${json.name} ${o.name}`] : o.type === 2 ? (o.options || []).map((s) => `/${json.name} ${o.name} ${s.name}`) : []));
  return { name: `/${json.name}`, description: json.description, subs };
}

function categoryEmbed(guildId, client, category, member) {
  const cmds = [...client.commands.values()].filter((c) => c.category === category && perms.levelOf(member) >= perms.requiredLevel(guildId, c));
  const e = embeds.base(guildId).setTitle(`${CATEGORY_EMOJI[category] || '📁'} ${t(guildId, `help.categories.${category}`)}`);
  e.setDescription(cmds.map((c) => { const d = describe(c); return `**${d.name}** — ${d.description}${d.subs.length ? `\n> ${d.subs.slice(0, 12).join(' • ')}` : ''}`; }).join('\n\n').slice(0, 4000) || t(guildId, 'help.empty'));
  return e;
}

function menu(guildId, client, selected) {
  const cats = [...new Set([...client.commands.values()].map((c) => c.category))];
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('help:cat').setPlaceholder(t(guildId, 'help.placeholder'))
    .addOptions(cats.map((c) => ({ label: t(guildId, `help.categories.${c}`), value: c, emoji: CATEGORY_EMOJI[c] || '📁', default: c === selected }))));
}

module.exports = {
  data: new SlashCommandBuilder().setName('help').setDescription('قائمة الأوامر مرتبة حسب الفئات')
    .addStringOption((o) => o.setName('command').setDescription('اسم أمر لعرض تفاصيله').setAutocomplete(true)),
  cooldown: 3,
  customIdPrefix: 'help',
  async execute(interaction, client) {
    const g = interaction.guildId;
    const name = interaction.options.getString('command');
    if (name) {
      const cmd = client.commands.get(name.replace(/^\//, ''));
      if (!cmd) return interaction.reply({ embeds: [embeds.error(g, t(g, 'help.notFound'))], flags: MessageFlags.Ephemeral });
      const d = describe(cmd);
      return interaction.reply({ embeds: [embeds.base(g).setTitle(d.name).setDescription(`${d.description}\n\n${d.subs.join('\n')}`)
        .addFields({ name: t(g, 'help.category'), value: t(g, `help.categories.${cmd.category}`), inline: true }, { name: t(g, 'help.cooldown'), value: `${cmd.cooldown ?? 3}s`, inline: true },
          { name: t(g, 'help.permission'), value: t(g, `permissions.levels.${cmd.permission || 'everyone'}`), inline: true })], flags: MessageFlags.Ephemeral });
    }
    const e = embeds.base(g).setTitle(t(g, 'help.title')).setDescription(t(g, 'help.intro', { count: client.commands.size }))
      .setThumbnail(client.user.displayAvatarURL());
    const cats = [...new Set([...client.commands.values()].map((c) => c.category))];
    e.addFields({ name: t(g, 'help.gamesTitle'), value: games.list().map((x) => games.displayName(x.id, settingsLang(g))).join(' • '), inline: false });
    for (const c of cats) e.addFields({ name: `${CATEGORY_EMOJI[c] || '📁'} ${t(g, `help.categories.${c}`)}`, value: [...client.commands.values()].filter((x) => x.category === c).map((x) => `\`/${x.data.name}\``).join(' '), inline: false });
    e.addFields({ name: t(g, 'about.designerTitle'), value: t(g, 'about.designerValue', { name: about.designer.name, github: about.designer.github, instagram: about.designer.instagram, tiktok: about.designer.tiktok }), inline: false });
    if (config.dashboardUrl) {
      e.addFields({ name: t(g, 'help.legalTitle'), value: t(g, 'help.legalValue', { privacy: `${config.dashboardUrl}/privacy`, terms: `${config.dashboardUrl}/terms` }), inline: false });
    }
    return interaction.reply({ embeds: [e], components: [menu(g, client)], flags: MessageFlags.Ephemeral });
  },
  async autocomplete(interaction, client) {
    const q = interaction.options.getFocused().toLowerCase();
    await interaction.respond([...client.commands.keys()].filter((n) => n.includes(q)).slice(0, 25).map((n) => ({ name: `/${n}`, value: n })));
  },
  async handleComponent(interaction, _p, client) {
    const cat = interaction.values[0];
    return interaction.update({ embeds: [categoryEmbed(interaction.guildId, client, cat, interaction.member)], components: [menu(interaction.guildId, client, cat)] });
  },
};

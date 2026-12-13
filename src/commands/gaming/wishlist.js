'use strict';
const { SlashCommandBuilder } = require('discord.js');
const wl = require('../../systems/wishlist');
const fortniteApi = require('../../systems/fortniteApi');
const repo = require('../../db/repositories');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');

const ac = new Map(); // query → { at, choices } (3 s autocomplete budget → cache)
/** Wishlist: save Fortnite cosmetics, get a DM when one is in the item shop. */
module.exports = {
  data: new SlashCommandBuilder().setName('wishlist').setDescription('قائمة أمنياتك من فورت نايت 🛍️: بنرسل لك خاص لما العنصر ينزل المتجر')
    .addSubcommand((s) => s.setName('add').setDescription('أضف سكن أو عنصر لقائمتك')
      .addStringOption((o) => o.setName('item').setDescription('اسم العنصر بالإنجليزي').setRequired(true).setAutocomplete(true).setMaxLength(100)))
    .addSubcommand((s) => s.setName('remove').setDescription('احذف عنصر من قائمتك')
      .addStringOption((o) => o.setName('item').setDescription('العنصر').setRequired(true).setAutocomplete(true).setMaxLength(100)))
    .addSubcommand((s) => s.setName('list').setDescription('قائمة أمنياتك وهل في عناصر نازلة المتجر الحين')),
  cooldown: 3,
  async execute(interaction) {
    const g = interaction.guildId; const sub = interaction.options.getSubcommand();
    if (sub === 'add') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const item = await wl.add(g, interaction.user.id, interaction.options.getString('item'));
      const inShop = (await wl.shopIds()).has(item.id);
      return interaction.editReply({ embeds: [embeds.success(g, t(g, inShop ? 'wishlist.addedInShop' : 'wishlist.added', { item: item.name, type: item.type }))] });
    }
    if (sub === 'remove') {
      const row = wl.remove(g, interaction.user.id, interaction.options.getString('item'));
      return reply.ok(interaction, 'wishlist.removed', { item: row.item_name }, true);
    }
    await interaction.deferReply({ flags: reply.Ephemeral });
    const rows = repo.fnpack.wishlist.list(g, interaction.user.id);
    return interaction.editReply({ embeds: [wl.listEmbed(g, rows, rows.length ? await wl.shopIds() : new Set())] });
  },
  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    const sub = interaction.options.getSubcommand();
    const q = String(focused.value || '').trim();
    if (sub === 'remove') {
      const rows = repo.fnpack.wishlist.list(interaction.guildId, interaction.user.id).filter((r) => r.item_name.toLowerCase().includes(q.toLowerCase())).slice(0, 25);
      return interaction.respond(rows.map((r) => ({ name: r.item_name.slice(0, 100), value: r.item_id })));
    }
    if (q.length < 2) return interaction.respond([]);
    const key = q.toLowerCase(); const hit = ac.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return interaction.respond(hit.choices);
    const found = await Promise.race([fortniteApi.searchCosmetics(q), new Promise((r) => setTimeout(() => r([]), 2200))]).catch(() => []);
    const seen = new Set();
    const choices = found.filter((c) => (seen.has(c.id) ? false : seen.add(c.id))).slice(0, 25).map((c) => ({ name: `${c.name} — ${c.type?.displayValue || ''}`.slice(0, 100), value: c.id }));
    if (choices.length) { if (ac.size > 200) ac.clear(); ac.set(key, { at: Date.now(), choices }); }
    return interaction.respond(choices);
  },
};

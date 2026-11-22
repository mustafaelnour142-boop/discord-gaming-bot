'use strict';
const { SlashCommandBuilder } = require('discord.js');
const economySys = require('../../systems/economy');
const { economy } = require('../../db/repositories');
const config = require('../../config');
const reply = require('../../utils/reply');
const embeds = require('../../utils/embeds');
const { t } = require('../../utils/i18n');
const { isHexColor, num } = require('../../utils/helpers');
const { UserError } = require('../../utils/errors');

const TYPE_ICON = { role: '🎭', color: '🎨', xpboost: '⚡', vip: '💎', custom: '📦' };

/** Server shop: roles, colors, perks (feature 28). */
module.exports = {
  data: new SlashCommandBuilder().setName('shop').setDescription('متجر السيرفر (رتب، ألوان، مميزات)')
    .addSubcommand((s) => s.setName('list').setDescription('عرض المتجر'))
    .addSubcommand((s) => s.setName('buy').setDescription('شراء عنصر').addIntegerOption((o) => o.setName('item').setDescription('العنصر').setRequired(true).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('add').setDescription('إضافة عنصر (للإدارة)')
      .addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(60))
      .addStringOption((o) => o.setName('type').setDescription('النوع').setRequired(true).addChoices(
        { name: '🎭 رتبة', value: 'role' }, { name: '🎨 لون اسم', value: 'color' }, { name: '⚡ مضاعف XP', value: 'xpboost' }, { name: '💎 VIP', value: 'vip' }, { name: '📦 عنصر مخصص', value: 'custom' }))
      .addIntegerOption((o) => o.setName('price').setDescription('السعر').setRequired(true).setMinValue(1).setMaxValue(10_000_000))
      .addRoleOption((o) => o.setName('role').setDescription('الرتبة (لنوع رتبة)'))
      .addStringOption((o) => o.setName('color').setDescription('اللون HEX مثل #ff0055 (لنوع لون)'))
      .addIntegerOption((o) => o.setName('days').setDescription('مدة الصلاحية بالأيام (فارغ = دائم)').setMinValue(1).setMaxValue(365))
      .addIntegerOption((o) => o.setName('stock').setDescription('الكمية المتاحة (فارغ = غير محدود)').setMinValue(1))
      .addStringOption((o) => o.setName('vip_tier').setDescription('مستوى VIP').addChoices(...Object.keys(config.vipTiers).map((k) => ({ name: k, value: k }))))
      .addStringOption((o) => o.setName('description').setDescription('الوصف').setMaxLength(200)))
    .addSubcommand((s) => s.setName('remove').setDescription('حذف عنصر (للإدارة)').addIntegerOption((o) => o.setName('item').setDescription('العنصر').setRequired(true).setAutocomplete(true))),
  cooldown: 5, subPermissions: { add: 'admin', remove: 'admin' },
  async execute(interaction) {
    const g = interaction.guildId;
    const sub = interaction.options.getSubcommand();
    const cur = config.economy.currency;
    if (sub === 'list') {
      const items = economy.listItems(g);
      const e = embeds.base(g).setTitle(t(g, 'shop.title')).setDescription(items.map((i) => `${TYPE_ICON[i.type] || '📦'} \`#${i.id}\` **${i.name}** — ${num(i.price)} ${cur}${i.duration_days ? ` • ⏳ ${i.duration_days}d` : ''}${i.stock !== null ? ` • 📦 ${i.stock}` : ''}${i.role_id ? ` • <@&${i.role_id}>` : ''}${i.description ? `\n> ${i.description}` : ''}`).join('\n') || t(g, 'shop.empty'))
        .addFields({ name: '💎 VIP', value: Object.entries(require('../../systems/rates').vipTiers(g)).map(([k, v]) => `${v.emoji} **${k}** — ${num(v.price)} ${cur} / ${v.days}d • XP x${v.xpMultiplier} • ${t(g, 'vip.earnAt', { level: v.earnLevel })}`).join('\n') })
        .setFooter({ text: t(g, 'shop.footer') });
      return reply.embed(interaction, e);
    }
    if (sub === 'buy') {
      await interaction.deferReply({ flags: reply.Ephemeral });
      const item = await economySys.buy(interaction.member, interaction.options.getInteger('item'));
      return reply.ok(interaction, 'shop.bought', { item: item.name, price: num(item.price), currency: cur });
    }
    if (sub === 'remove') { if (!economy.removeItem(g, interaction.options.getInteger('item'))) throw new UserError('shop.notFound'); return reply.ok(interaction, 'shop.removed', {}, true); }
    const type = interaction.options.getString('type');
    const role = interaction.options.getRole('role');
    const color = interaction.options.getString('color');
    if (type === 'role' && !role) throw new UserError('shop.needRole');
    if (type === 'color' && !role && !isHexColor(color)) throw new UserError('shop.needColor');
    if (role && role.position >= interaction.guild.members.me.roles.highest.position) throw new UserError('errors.botLowerRole');
    const id = economy.addItem(g, { name: interaction.options.getString('name'), description: interaction.options.getString('description'), type, price: interaction.options.getInteger('price'),
      roleId: role?.id, color, durationDays: interaction.options.getInteger('days'), stock: interaction.options.getInteger('stock'), data: { tier: interaction.options.getString('vip_tier') || 'silver' } });
    return reply.ok(interaction, 'shop.added', { id, name: interaction.options.getString('name') }, true);
  },
  async autocomplete(interaction) {
    const q = String(interaction.options.getFocused()).toLowerCase();
    await interaction.respond(economy.listItems(interaction.guildId).filter((i) => i.name.toLowerCase().includes(q) || String(i.id) === q).slice(0, 25).map((i) => ({ name: `#${i.id} ${i.name} — ${i.price}`.slice(0, 100), value: i.id })));
  },
};

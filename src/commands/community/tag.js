'use strict';
const { SlashCommandBuilder } = require('discord.js');
const probot = require('../../systems/probot');
const repo = require('../../db/repositories/probot');
const embeds = require('../../utils/embeds');
const reply = require('../../utils/reply');
const { UserError } = require('../../utils/errors');
/** Tags library: searchable saved content (text/links), by category. */
module.exports = {
  data: new SlashCommandBuilder().setName('tag').setDescription('مكتبة الوسوم والمحتوى الجاهز')
    .addSubcommand((s) => s.setName('get').setDescription('عرض وسم').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('قائمة الوسوم والبحث فيها').addStringOption((o) => o.setName('search').setDescription('كلمة بحث أو فئة')))
    .addSubcommand((s) => s.setName('add').setDescription('إضافة وسم (للإدارة)').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(40)).addStringOption((o) => o.setName('content').setDescription('المحتوى').setRequired(true).setMaxLength(1900)).addStringOption((o) => o.setName('category').setDescription('الفئة').setMaxLength(40)))
    .addSubcommand((s) => s.setName('remove').setDescription('حذف وسم (للإدارة)').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true))),
  cooldown: 3, subPermissions: { add: 'admin', remove: 'admin' },
  async execute(i) {
    const g = i.guildId; const sub = i.options.getSubcommand();
    if (sub === 'get') {
      const name = i.options.getString('name').trim().toLowerCase();
      const t = repo.tag(g, name);
      if (!t) throw new UserError('probot.tagNotFound');
      repo.useTag(g, name);
      return reply.embed(i, embeds.base(g).setTitle(`🏷️ ${t.name}`).setDescription(t.content));
    }
    if (sub === 'list') {
      const rows = repo.tags(g, i.options.getString('search') || '');
      return reply.embed(i, embeds.base(g).setTitle('🏷️ مكتبة الوسوم').setDescription(rows.map((t) => `**${t.name}**${t.category ? ` • ${t.category}` : ''} • استُخدم ${t.uses}`).join('\n') || 'لسه ما في وسوم.'));
    }
    if (sub === 'add') {
      const name = probot.addTag(g, i.user.id, i.options.getString('name'), i.options.getString('content'), i.options.getString('category'));
      return reply.embed(i, embeds.success(g, `🏷️ اتحفظ الوسم **${name}**`), true);
    }
    if (!repo.removeTag(g, i.options.getString('name').trim().toLowerCase())) throw new UserError('probot.tagNotFound');
    return reply.embed(i, embeds.success(g, '🗑️ اتحذف الوسم.'), true);
  },
};

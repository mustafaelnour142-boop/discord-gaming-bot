'use strict';
const { one, all, run, now, parse } = require('./_base');
module.exports = {
  addItem: (g, i) => run('INSERT INTO shop_items (guild_id, name, description, type, price, role_id, color, duration_days, stock, data, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    g, i.name, i.description || null, i.type, i.price, i.roleId || null, i.color || null, i.durationDays || null, i.stock ?? null, JSON.stringify(i.data || {}), now()).lastInsertRowid,
  updateItem: (g, id, i) => run('UPDATE shop_items SET name = ?, description = ?, type = ?, price = ?, role_id = ?, color = ?, duration_days = ?, stock = ?, data = ? WHERE guild_id = ? AND id = ?',
    i.name, i.description || null, i.type, i.price, i.roleId || null, i.color || null, i.durationDays || null, i.stock ?? null, JSON.stringify(i.data || {}), g, id).changes,
  removeItem: (g, id) => run('DELETE FROM shop_items WHERE guild_id = ? AND id = ?', g, id).changes,
  getItem: (g, id) => { const r = one('SELECT * FROM shop_items WHERE guild_id = ? AND id = ?', g, id); return r && { ...r, data: parse(r.data, {}) }; },
  listItems: (g) => all('SELECT * FROM shop_items WHERE guild_id = ? ORDER BY price ASC', g),
  setItemRole: (id, roleId) => run('UPDATE shop_items SET role_id = ? WHERE id = ?', roleId, id),
  // Conditional decrement: .changes === 1 only for the buyer who actually reserved the unit.
  decStock: (id) => run('UPDATE shop_items SET stock = stock - 1 WHERE id = ? AND stock IS NOT NULL AND stock > 0', id),
  incStock: (id) => run('UPDATE shop_items SET stock = stock + 1 WHERE id = ? AND stock IS NOT NULL', id),
  addInventory: (g, u, itemId, expiresAt) => run('INSERT INTO inventory (guild_id, user_id, item_id, acquired_at, expires_at) VALUES (?,?,?,?,?)', g, u, itemId, now(), expiresAt || null).lastInsertRowid,
  inventory: (g, u) => all('SELECT i.*, s.name, s.type, s.role_id, s.color FROM inventory i LEFT JOIN shop_items s ON s.id = i.item_id WHERE i.guild_id = ? AND i.user_id = ? AND i.active = 1 ORDER BY i.id DESC', g, u),
  owns: (g, u, itemId) => !!one('SELECT 1 FROM inventory WHERE guild_id = ? AND user_id = ? AND item_id = ? AND active = 1', g, u, itemId),
  expiredInventory: (ts = now()) => all('SELECT i.*, s.role_id FROM inventory i LEFT JOIN shop_items s ON s.id = i.item_id WHERE i.active = 1 AND i.expires_at IS NOT NULL AND i.expires_at < ?', ts),
  deactivate: (id) => run('UPDATE inventory SET active = 0 WHERE id = ?', id),
  // level roles (feature 16)
  setLevelRole: (g, level, roleId) => run('INSERT INTO level_roles (guild_id, level, role_id) VALUES (?,?,?) ON CONFLICT(guild_id, level) DO UPDATE SET role_id = excluded.role_id', g, level, roleId),
  removeLevelRole: (g, level) => run('DELETE FROM level_roles WHERE guild_id = ? AND level = ?', g, level).changes,
  levelRoles: (g) => all('SELECT * FROM level_roles WHERE guild_id = ? ORDER BY level ASC', g),
};

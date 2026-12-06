const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAdmin, requireOwner, requirePerm, PERMISSION_KEYS, effectivePermissions } = require('../middleware/auth');
const { logAction } = require('../middleware/audit');
const { changeOrderStatus } = require('../services/order-status');

// ---- Массовое редактирование меню ----
router.post('/menu/bulk', requirePerm('menu_edit'), (req, res) => {
  const { updates } = req.body || {};
  if (!Array.isArray(updates) || updates.length === 0) {
    return res.status(400).json({ error: 'Нужен массив обновлений' });
  }
  const allowed = [
    'category_slug', 'price', 'old_price', 'description', 'composition', 'weight',
    'image_url', 'image_srcset', 'source_url', 'is_free', 'is_active', 'in_stock',
    'is_spicy', 'is_vegetarian', 'is_hit', 'is_new', 'sort_order'
  ];
  const errors = [];
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  db.transaction(() => {
    for (const u of updates) {
      const id = Number.parseInt(u.id, 10);
      if (!Number.isInteger(id)) { errors.push({ id: u.id, error: 'Некорректный ID' }); continue; }
      const item = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
      if (!item) { errors.push({ id, error: 'Блюдо не найдено' }); continue; }
      const set = [];
      const params = [];
      for (const key of allowed) {
        if (u[key] !== undefined) {
          set.push(key + ' = ?');
          params.push(key === 'image_srcset' ? String(u[key]).slice(0, 1000) : u[key]);
        }
      }
      if (set.length > 0) {
        set.push('updated_at = ?');
        params.push(now, id);
        try {
          db.prepare(`UPDATE menu_items SET ${set.join(', ')} WHERE id = ?`).run(...params);
          logAction(req.session.adminId, 'bulk_update_menu_item', 'menu_item', id, JSON.stringify(u));
        } catch (e) {
          errors.push({ id, error: e.message });
        }
      }
    }
  })();
  res.json({ ok: true, errors });
});

// ---- Сотрудники ----
router.get('/staff', requirePerm('staff_manage'), (req, res) => {
  const staff = db.prepare('SELECT id, username, role, is_active, permissions, created_at FROM admin_users ORDER BY id').all();
  res.json(staff.map(s => ({ ...s, effective: effectivePermissions(s) })));
});

function cleanPermissions(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const key of PERMISSION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(input, key)) out[key] = !!input[key];
  }
  return out;
}

router.post('/staff', requireOwner, (req, res) => {
  const { username, password, role, permissions } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Логин и пароль обязательны' });
  const existing = db.prepare('SELECT id FROM admin_users WHERE username = ?').get(username);
  if (existing) return res.status(409).json({ error: 'Пользователь уже существует' });
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync(password, 10);
  const perms = JSON.stringify(cleanPermissions(permissions));
  const result = db.prepare('INSERT INTO admin_users (username, password_hash, role, is_active, permissions) VALUES (?, ?, ?, 1, ?)')
    .run(username, hash, role || 'manager', perms);
  logAction(req.session.adminId, 'create_staff', 'admin_user', result.lastInsertRowid, username);
  res.status(201).json({ ok: true, id: result.lastInsertRowid });
});

router.put('/staff/:id', requireOwner, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const { password, role, is_active, permissions } = req.body;
  const staff = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(id);
  if (!staff) return res.status(404).json({ error: 'Сотрудник не найден' });
  const bcrypt = require('bcryptjs');
  const updates = [];
  const params = [];
  if (password) { updates.push('password_hash = ?'); params.push(bcrypt.hashSync(password, 10)); }
  if (role !== undefined) { updates.push('role = ?'); params.push(role); }
  if (is_active !== undefined) { updates.push('is_active = ?'); params.push(is_active ? 1 : 0); }
  if (permissions !== undefined) { updates.push('permissions = ?'); params.push(JSON.stringify(cleanPermissions(permissions))); }
  if (updates.length === 0) return res.status(400).json({ error: 'Нет полей для обновления' });
  updates.push('updated_at = CURRENT_TIMESTAMP');
  params.push(id);
  db.prepare(`UPDATE admin_users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  logAction(req.session.adminId, 'update_staff', 'admin_user', id, JSON.stringify({ password: !!password, role, is_active, permissions: permissions !== undefined }));
  res.json({ ok: true });
});

router.delete('/staff/:id', requireOwner, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (id === req.session.adminId) return res.status(400).json({ error: 'Нельзя удалить самого себя' });
  const staff = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(id);
  if (!staff) return res.status(404).json({ error: 'Сотрудник не найден' });
  // Журнал ссылается на сотрудника — сохраняем записи, но убираем ссылку,
  // иначе внешний ключ блокирует удаление.
  db.transaction(() => {
    db.prepare('UPDATE admin_logs SET admin_id = NULL WHERE admin_id = ?').run(id);
    db.prepare('DELETE FROM admin_users WHERE id = ?').run(id);
  })();
  logAction(req.session.adminId, 'delete_staff', 'admin_user', null, staff.username);
  res.json({ ok: true });
});

// ---- Модерация отзывов ----
router.get('/reviews/pending', requirePerm('reviews_moderate'), (req, res) => {
  const reviews = db.prepare(`
    SELECT r.id, r.menu_item_id, r.rating, r.text, r.created_at, r.is_verified_purchase,
           u.name AS user_name, m.name AS menu_item_name
    FROM reviews r
    JOIN users u ON r.user_id = u.id
    JOIN menu_items m ON r.menu_item_id = m.id
    WHERE r.is_approved = 0
    ORDER BY r.created_at DESC
  `).all();
  res.json(reviews);
});

router.put('/reviews/:id/approve', requirePerm('reviews_moderate'), (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const { approved } = req.body;
  const review = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
  if (!review) return res.status(404).json({ error: 'Отзыв не найден' });
  db.prepare(`
    UPDATE reviews SET is_approved = ?, moderated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).run(approved ? 1 : 0, id);
  logAction(req.session.adminId, approved ? 'approve_review' : 'reject_review', 'review', id, review.text);
  res.json({ ok: true });
});

// ---- Промокоды ----
router.get('/promo-codes', requirePerm('promo_edit'), (req, res) => {
  const codes = db.prepare('SELECT * FROM promo_codes ORDER BY created_at DESC').all();
  res.json(codes);
});

router.post('/promo-codes', requirePerm('promo_edit'), (req, res) => {
  const {
    code, discount_type, discount_value, min_order, max_discount,
    active_from, active_until, uses_limit, per_user_limit, menu_item_id,
    description, image_url, is_active
  } = req.body;
  if (!code || !discount_type || discount_value === undefined) {
    return res.status(400).json({ error: 'Код, тип скидки и значение обязательны' });
  }
  if (!['percent', 'fixed'].includes(discount_type)) {
    return res.status(400).json({ error: 'discount_type должен быть percent или fixed' });
  }
  const cleanCode = String(code).trim().toUpperCase();
  const existing = db.prepare('SELECT code FROM promo_codes WHERE code = ?').get(cleanCode);
  if (existing) return res.status(409).json({ error: 'Такой промокод уже существует' });
  const result = db.prepare(`
    INSERT INTO promo_codes (code, discount_type, discount_value, min_order, max_discount,
      active_from, active_until, uses_limit, per_user_limit, menu_item_id,
      description, image_url, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(cleanCode, discount_type, Number.parseInt(discount_value, 10),
    Number.parseInt(min_order, 10) || 0, max_discount ? Number.parseInt(max_discount, 10) : null,
    active_from || null, active_until || null, uses_limit ? Number.parseInt(uses_limit, 10) : null,
    per_user_limit ? Number.parseInt(per_user_limit, 10) : null,
    menu_item_id ? Number.parseInt(menu_item_id, 10) : null,
    description || '', image_url || '', is_active !== undefined ? (is_active ? 1 : 0) : 1);
  logAction(req.session.adminId, 'create_promo_code', 'promo_code', result.lastInsertRowid, cleanCode);
  res.status(201).json({ ok: true, id: result.lastInsertRowid });
});

router.put('/promo-codes/:id', requirePerm('promo_edit'), (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const { code, discount_type, discount_value, min_order, max_discount,
    active_from, active_until, uses_limit, per_user_limit, menu_item_id,
    description, image_url, is_active } = req.body;
  const promo = db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(id);
  if (!promo) return res.status(404).json({ error: 'Промокод не найден' });
  const updates = [];
  const params = [];
  const setIf = (key, value) => {
    if (value !== undefined) { updates.push(key + ' = ?'); params.push(value); }
  };
  if (code !== undefined) {
    const cleanCode = String(code).trim().toUpperCase();
    if (cleanCode !== promo.code) {
      const existing = db.prepare('SELECT code FROM promo_codes WHERE code = ?').get(cleanCode);
      if (existing) return res.status(409).json({ error: 'Такой промокод уже существует' });
    }
    setIf('code', cleanCode);
  }
  setIf('discount_type', discount_type);
  setIf('discount_value', discount_value !== undefined ? Number.parseInt(discount_value, 10) : undefined);
  setIf('min_order', min_order !== undefined ? Number.parseInt(min_order, 10) : undefined);
  setIf('max_discount', max_discount !== undefined ? (max_discount === '' ? null : Number.parseInt(max_discount, 10)) : undefined);
  setIf('active_from', active_from !== undefined ? active_from : undefined);
  setIf('active_until', active_until !== undefined ? active_until : undefined);
  setIf('uses_limit', uses_limit !== undefined ? (uses_limit === '' ? null : Number.parseInt(uses_limit, 10)) : undefined);
  setIf('per_user_limit', per_user_limit !== undefined ? (per_user_limit === '' ? null : Number.parseInt(per_user_limit, 10)) : undefined);
  setIf('menu_item_id', menu_item_id !== undefined ? (menu_item_id === '' ? null : Number.parseInt(menu_item_id, 10)) : undefined);
  setIf('description', description !== undefined ? description : undefined);
  setIf('image_url', image_url !== undefined ? image_url : undefined);
  setIf('is_active', is_active !== undefined ? (is_active ? 1 : 0) : undefined);
  if (updates.length === 0) return res.status(400).json({ error: 'Нет полей для обновления' });
  params.push(id);
  db.prepare(`UPDATE promo_codes SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  logAction(req.session.adminId, 'update_promo_code', 'promo_code', id, JSON.stringify(req.body));
  res.json({ ok: true });
});

router.delete('/promo-codes/:id', requirePerm('promo_edit'), (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const promo = db.prepare('SELECT code FROM promo_codes WHERE id = ?').get(id);
  if (!promo) return res.status(404).json({ error: 'Промокод не найден' });
  db.prepare('DELETE FROM promo_codes WHERE id = ?').run(id);
  logAction(req.session.adminId, 'delete_promo_code', 'promo_code', id, promo.code);
  res.json({ ok: true });
});

// ---- История статусов заказа ----
router.get('/orders/:id/history', requirePerm('orders_view'), (req, res) => {
  const history = db.prepare('SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC, id ASC').all(req.params.id);
  res.json(history);
});

// ---- Изменение статуса заказа ----
router.put('/orders/:id/status', requirePerm('orders_edit'), (req, res) => {
  try {
    const { status, comment } = req.body;
    const updated = changeOrderStatus(req.params.id, status, 'admin', req.session.adminId, comment || '');
    if (!updated.unchanged) logAction(req.session.adminId, 'change_order_status', 'order', Number.parseInt(req.params.id, 10), 'new status: ' + status);
    res.json(updated);
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

// ---- Настройки магазина (법ные реквизиты, контакты) ----
router.get('/settings', requirePerm('settings_edit'), (req, res) => {
  const settings = db.prepare('SELECT * FROM settings ORDER BY key').all();
  const obj = {};
  for (const s of settings) obj[s.key] = s.value;
  res.json(obj);
});

router.put('/settings', requirePerm('settings_edit'), (req, res) => {
  const updates = req.body || {};
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)');
  for (const [key, value] of Object.entries(updates)) {
    stmt.run(key, value === null || value === undefined ? '' : String(value));
  }
  logAction(req.session.adminId, 'update_settings', 'settings', null, JSON.stringify(updates));
  res.json({ ok: true });
});

// ---- Экспорт заказов CSV ----
router.get('/orders/export', requirePerm('orders_view'), (req, res) => {
  const { status } = req.query;
  let sql = `
    SELECT o.order_number, o.customer_name, o.customer_phone, o.delivery_address,
           o.delivery_type, o.apartment, o.entrance, o.floor, o.intercom, o.courier_comment,
           o.requested_delivery_at, o.estimated_min_minutes, o.estimated_max_minutes,
           o.total_amount, o.delivery_price, o.discount_amount, o.promo_code,
           o.payment_method, o.payment_status, o.status, o.created_at
    FROM orders o
  `;
  const params = [];
  if (status) {
    sql += ' WHERE o.status = ?';
    params.push(status);
  }
  sql += ' ORDER BY o.created_at DESC';
  const orders = db.prepare(sql).all(...params);
  const lines = [
    ['Номер','Имя','Телефон','Адрес','Способ получения','Квартира','Подъезд','Этаж','Домофон','Комментарий курьеру',
     'Запрошено время','ETA мин','ETA макс','Сумма','Доставка','Скидка','Промокод','Оплата','Статус оплаты','Статус заказа','Дата'].join(';')
  ];
  for (const o of orders) {
    lines.push([
      o.order_number,
      '"' + (o.customer_name || '') + '"',
      o.customer_phone,
      '"' + (o.delivery_address || '') + '"',
      o.delivery_type || 'delivery',
      '"' + (o.apartment || '') + '"',
      '"' + (o.entrance || '') + '"',
      '"' + (o.floor || '') + '"',
      '"' + (o.intercom || '') + '"',
      '"' + (o.courier_comment || '') + '"',
      o.requested_delivery_at || '',
      o.estimated_min_minutes,
      o.estimated_max_minutes,
      o.total_amount,
      o.delivery_price,
      o.discount_amount || 0,
      o.promo_code || '',
      o.payment_method,
      o.payment_status,
      o.status,
      o.created_at
    ].join(';'));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=smolroll_orders_' + new Date().toISOString().slice(0, 10) + '.csv');
  res.send(lines.join('\n'));
});

// ---- Экспорт статистики в CSV (открывается в Excel) ----
function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[";\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

router.get('/stats/export', requirePerm('stats_view'), (req, res) => {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const sumStatus = "status NOT IN ('cancelled')";

  const revenue = {
    today: db.prepare(`SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE date(created_at) = ? AND ${sumStatus}`).get(today).total,
    week: db.prepare(`SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE date(created_at) >= ? AND ${sumStatus}`).get(weekAgo).total,
    month: db.prepare(`SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE date(created_at) >= ? AND ${sumStatus}`).get(monthAgo).total,
    all: db.prepare(`SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE ${sumStatus}`).get().total
  };
  const orders = {
    today: db.prepare('SELECT COUNT(*) AS c FROM orders WHERE date(created_at) = ?').get(today).c,
    week: db.prepare('SELECT COUNT(*) AS c FROM orders WHERE date(created_at) >= ?').get(weekAgo).c,
    month: db.prepare('SELECT COUNT(*) AS c FROM orders WHERE date(created_at) >= ?').get(monthAgo).c,
    all: db.prepare('SELECT COUNT(*) AS c FROM orders').get().c
  };
  const topItems = db.prepare(`
    SELECT oi.name_snapshot AS name, SUM(oi.quantity) AS qty, SUM(oi.price_at_order * oi.quantity) AS revenue
    FROM order_items oi
    JOIN orders o ON oi.order_id = o.id
    WHERE o.status NOT IN ('cancelled')
    GROUP BY oi.name_snapshot
    ORDER BY qty DESC
    LIMIT 10
  `).all();
  const promoStats = db.prepare(`
    SELECT code, discount_type, discount_value, uses_count, per_user_limit, active_from, active_until, is_active
    FROM promo_codes ORDER BY uses_count DESC LIMIT 10
  `).all();

  const lines = [
    ['SmolRoll — статистика', 'Дата выгрузки', new Date().toLocaleString('ru-RU')].map(csvCell).join(';'),
    '',
    ['Показатель', 'Значение'].map(csvCell).join(';'),
    ['Выручка сегодня', revenue.today].map(csvCell).join(';'),
    ['Выручка за неделю', revenue.week].map(csvCell).join(';'),
    ['Выручка за месяц', revenue.month].map(csvCell).join(';'),
    ['Выручка всего', revenue.all].map(csvCell).join(';'),
    ['Заказов сегодня', orders.today].map(csvCell).join(';'),
    ['Заказов за неделю', orders.week].map(csvCell).join(';'),
    ['Заказов за месяц', orders.month].map(csvCell).join(';'),
    ['Заказов всего', orders.all].map(csvCell).join(';'),
    '',
    ['Популярные блюда'].map(csvCell).join(';'),
    ['Блюдо', 'Количество', 'Выручка'].map(csvCell).join(';'),
    ...topItems.map(i => [i.name, i.qty, i.revenue].map(csvCell).join(';')),
    '',
    ['Промокоды'].map(csvCell).join(';'),
    ['Код', 'Тип', 'Значение', 'Использований', 'Лимит на клиента', 'Активен'].map(csvCell).join(';'),
    ...promoStats.map(p => [
      p.code,
      p.discount_type === 'percent' ? 'Процент' : 'Фиксированная сумма',
      p.discount_value,
      p.uses_count,
      p.per_user_limit,
      p.is_active ? 'Да' : 'Нет'
    ].map(csvCell).join(';'))
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=smolroll_stats_' + new Date().toISOString().slice(0, 10) + '.csv');
  res.send('\uFEFF' + lines.join('\r\n'));
});

// ---- Статистика заказов и промокодов ----
router.get('/stats', requirePerm('stats_view'), (req, res) => {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const sumStatus = "status NOT IN ('cancelled')";
  const sumToday = db.prepare(`SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE date(created_at) = ? AND ${sumStatus}`).get(today).total;
  const sumWeek = db.prepare(`SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE date(created_at) >= ? AND ${sumStatus}`).get(weekAgo).total;
  const sumMonth = db.prepare(`SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE date(created_at) >= ? AND ${sumStatus}`).get(monthAgo).total;
  const sumAll = db.prepare(`SELECT COALESCE(SUM(total_amount),0) AS total FROM orders WHERE ${sumStatus}`).get().total;

  const countToday = db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE date(created_at) = ?`).get(today).c;
  const countWeek = db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE date(created_at) >= ?`).get(weekAgo).c;
  const countMonth = db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE date(created_at) >= ?`).get(monthAgo).c;
  const countAll = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;

  const topItems = db.prepare(`
    SELECT oi.name_snapshot AS name, SUM(oi.quantity) AS qty, SUM(oi.price_at_order * oi.quantity) AS revenue
    FROM order_items oi
    JOIN orders o ON oi.order_id = o.id
    WHERE o.status NOT IN ('cancelled')
    GROUP BY oi.name_snapshot
    ORDER BY qty DESC
    LIMIT 10
  `).all();

  const promoStats = db.prepare(`
    SELECT code, discount_type, discount_value, uses_count, per_user_limit,
           active_from, active_until, is_active
    FROM promo_codes ORDER BY uses_count DESC LIMIT 10
  `).all();

  res.json({
    revenue: { today: sumToday, week: sumWeek, month: sumMonth, all: sumAll },
    orders: { today: countToday, week: countWeek, month: countMonth, all: countAll },
    topItems,
    promoStats
  });
});

// ---- KKTs (Online Cash Registers) ----
router.get('/kkt', requirePerm('kkt_manage'), (req, res) => {
  const kkts = db.prepare('SELECT * FROM kkt_devices ORDER BY point, name').all();
  res.json(kkts);
});

router.post('/kkt', requirePerm('kkt_manage'), (req, res) => {
  const { name, serial_number, fn_number, inn, point, provider, api_url, api_key, api_secret, vat_code, is_active } = req.body;
  if (!name || !serial_number || !point) {
    return res.status(400).json({ error: 'Название, серийный номер и точка обязательны' });
  }
  const existing = db.prepare('SELECT id FROM kkt_devices WHERE serial_number = ?').get(serial_number);
  if (existing) return res.status(409).json({ error: 'ККТ с таким серийным номером уже существует' });
  const result = db.prepare(`
    INSERT INTO kkt_devices (name, serial_number, fn_number, inn, point, provider, api_url, api_key, api_secret, vat_code, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(name, serial_number, fn_number || null, inn || null, point, provider || 'yookassa', api_url || null, api_key || null, api_secret || null, vat_code || '1', is_active ? 1 : 0);
  logAction(req.session.adminId, 'create_kkt', 'kkt_device', result.lastInsertRowid, name);
  res.status(201).json({ ok: true, id: result.lastInsertRowid });
});

router.put('/kkt/:id', requirePerm('kkt_manage'), (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const kkt = db.prepare('SELECT * FROM kkt_devices WHERE id = ?').get(id);
  if (!kkt) return res.status(404).json({ error: 'ККТ не найдена' });
  const { name, serial_number, fn_number, inn, point, provider, api_url, api_key, api_secret, vat_code, is_active, status } = req.body;
  if (serial_number && serial_number !== kkt.serial_number) {
    const existing = db.prepare('SELECT id FROM kkt_devices WHERE serial_number = ?').get(serial_number);
    if (existing) return res.status(409).json({ error: 'ККТ с таким серийным номером уже существует' });
  }
  const updates = [];
  const params = [];
  if (name !== undefined) { updates.push('name = ?'); params.push(name); }
  if (serial_number !== undefined) { updates.push('serial_number = ?'); params.push(serial_number); }
  if (fn_number !== undefined) { updates.push('fn_number = ?'); params.push(fn_number); }
  if (inn !== undefined) { updates.push('inn = ?'); params.push(inn); }
  if (point !== undefined) { updates.push('point = ?'); params.push(point); }
  if (provider !== undefined) { updates.push('provider = ?'); params.push(provider); }
  if (api_url !== undefined) { updates.push('api_url = ?'); params.push(api_url); }
  if (api_key !== undefined) { updates.push('api_key = ?'); params.push(api_key); }
  if (api_secret !== undefined) { updates.push('api_secret = ?'); params.push(api_secret); }
  if (vat_code !== undefined) { updates.push('vat_code = ?'); params.push(vat_code); }
  if (is_active !== undefined) { updates.push('is_active = ?'); params.push(is_active ? 1 : 0); }
  if (status !== undefined) { updates.push('status = ?'); params.push(status); }
  if (updates.length === 0) return res.status(400).json({ error: 'Нет полей для обновления' });
  updates.push('updated_at = CURRENT_TIMESTAMP');
  params.push(id);
  db.prepare(`UPDATE kkt_devices SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  logAction(req.session.adminId, 'update_kkt', 'kkt_device', id, JSON.stringify(req.body));
  res.json({ ok: true });
});

router.delete('/kkt/:id', requirePerm('kkt_manage'), (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const kkt = db.prepare('SELECT name FROM kkt_devices WHERE id = ?').get(id);
  if (!kkt) return res.status(404).json({ error: 'ККТ не найдена' });
  db.prepare('DELETE FROM kkt_devices WHERE id = ?').run(id);
  logAction(req.session.adminId, 'delete_kkt', 'kkt_device', id, kkt.name);
  res.json({ ok: true });
});

// Получить активную ККТ для точки (для использования при оформлении чека)
router.get('/kkt/by-point/:point', (req, res) => {
  const point = req.params.point;
  const kkt = db.prepare('SELECT * FROM kkt_devices WHERE point = ? AND is_active = 1 AND status = \'active\' ORDER BY id LIMIT 1').get(point);
  if (!kkt) return res.status(404).json({ error: 'Активная ККТ для этой точки не найдена' });
  res.json(kkt);
});

module.exports = router;

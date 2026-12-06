const express = require('express');
const router = express.Router();
const db = require('../db');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { requireAdmin, requirePerm, requireMenuViewer, effectivePermissions, PERMISSION_KEYS } = require('../middleware/auth');
const { logAction } = require('../middleware/audit');
const { changeOrderStatus } = require('../services/order-status');

// Загрузка фото блюд
const uploadDir = path.join(__dirname, '..', 'public', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, 'dish_' + Date.now() + '_' + Math.round(Math.random() * 1000) + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp/;
    if (allowed.test(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new Error('Только изображения JPG/PNG/WEBP'));
  }
});

// POST /api/admin/login
router.post('/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM admin_users WHERE username = ? AND is_active = 1').get(username);
  if (!user) return res.status(401).json({ error: 'Неверный логин или пароль' });
  if (!bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  req.session.adminId = user.id;
  req.session.adminRole = user.role;
  res.json({ ok: true, username: user.username, role: user.role, permissions: effectivePermissions(user) });
});

// POST /api/admin/logout
router.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ ok: true });
});

// GET /api/admin/me — доступен любому авторизованному сотруднику
router.get('/me', (req, res) => {
  if (!req.session || !req.session.adminId) return res.status(401).json({ error: 'Не авторизован' });
  const user = db.prepare('SELECT id, username, role, permissions FROM admin_users WHERE id = ? AND is_active = 1').get(req.session.adminId);
  if (!user) return res.status(401).json({ error: 'Не авторизован' });
  res.json({ id: user.id, username: user.username, role: user.role, permissions: effectivePermissions(user) });
});

// Категории меню
router.get('/categories', requireMenuViewer, (req, res) => {
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all();
  res.json(categories);
});

router.post('/categories', requirePerm('menu_edit'), (req, res) => {
  const { slug, name, sort_order } = req.body;
  const cleanSlug = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanSlug || !cleanName) {
    return res.status(400).json({ error: 'Slug и название обязательны' });
  }
  if (!/^[a-z0-9_-]+$/.test(cleanSlug)) {
    return res.status(400).json({ error: 'Slug должен содержать только латинские буквы, цифры, _ и -' });
  }
  const existing = db.prepare('SELECT slug FROM categories WHERE slug = ?').get(cleanSlug);
  if (existing) return res.status(409).json({ error: 'Категория с таким slug уже существует' });
  const result = db.prepare('INSERT INTO categories (slug, name, sort_order) VALUES (?, ?, ?)')
    .run(cleanSlug, cleanName, Number.parseInt(sort_order, 10) || 0);
  logAction(req.session.adminId, 'create_category', 'category', result.lastInsertRowid, cleanName);
  res.status(201).json({ ok: true, id: result.lastInsertRowid, slug: cleanSlug, name: cleanName });
});

router.put('/categories/:slug', requirePerm('menu_edit'), (req, res) => {
  const category = db.prepare('SELECT * FROM categories WHERE slug = ?').get(req.params.slug);
  if (!category) return res.status(404).json({ error: 'Категория не найдена' });
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : category.name;
  if (!name) return res.status(400).json({ error: 'Название не может быть пустым' });
  const sortOrder = req.body.sort_order !== undefined
    ? Number.parseInt(req.body.sort_order, 10) || 0
    : category.sort_order;
  db.prepare('UPDATE categories SET name = ?, sort_order = ? WHERE slug = ?')
    .run(name, sortOrder, req.params.slug);
  logAction(req.session.adminId, 'update_category', 'category', req.params.slug, name);
  res.json({ ok: true });
});

router.delete('/categories/:slug', requirePerm('menu_edit'), (req, res) => {
  const itemCount = db.prepare('SELECT COUNT(*) AS count FROM menu_items WHERE category_slug = ?').get(req.params.slug).count;
  if (itemCount > 0) {
    return res.status(409).json({ error: 'Сначала переместите или удалите блюда из этой категории' });
  }
  const result = db.prepare('DELETE FROM categories WHERE slug = ?').run(req.params.slug);
  if (!result.changes) return res.status(404).json({ error: 'Категория не найдена' });
  logAction(req.session.adminId, 'delete_category', 'category', req.params.slug, req.params.slug);
  res.json({ ok: true });
});

// GET /api/admin/menu — все блюда (админ)
router.get('/menu', requireMenuViewer, (req, res) => {
  const items = db.prepare('SELECT m.*, c.name as category_name FROM menu_items m LEFT JOIN categories c ON m.category_slug = c.slug ORDER BY c.sort_order, m.sort_order, m.name').all();
  res.json(items);
});

// POST /api/admin/menu — создать блюдо
router.post('/menu', requirePerm('menu_edit'), (req, res) => {
  const { name, category_slug, price, old_price, description, composition, weight, image_url, source_url, is_free, is_active, in_stock, is_spicy, is_vegetarian, is_hit, is_new, image_srcset, sort_order } = req.body;
  if (!name || !category_slug) return res.status(400).json({ error: 'Название и категория обязательны' });
  const result = db.prepare(`
    INSERT INTO menu_items (name, category_slug, price, old_price, description, composition, weight, image_url, source_url, is_free, is_active, in_stock, is_spicy, is_vegetarian, is_hit, is_new, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(name, category_slug, price || 0, old_price || null, description || '', composition || '', weight || '', image_url || '', source_url || '', is_free ? 1 : 0, is_active !== undefined ? is_active : 1, in_stock !== undefined ? (in_stock ? 1 : 0) : 1, is_spicy ? 1 : 0, is_vegetarian ? 1 : 0, is_hit ? 1 : 0, is_new ? 1 : 0, sort_order || 0);
  logAction(req.session.adminId, 'create_menu_item', 'menu_item', result.lastInsertRowid, name);
  res.json({ ok: true, id: result.lastInsertRowid });
});

// PUT /api/admin/menu/:id — обновить блюдо
router.put('/menu/:id', requirePerm('menu_edit'), (req, res) => {
  const { name, category_slug, price, old_price, description, composition, weight, image_url, source_url, is_free, is_active, in_stock, is_spicy, is_vegetarian, is_hit, is_new, sort_order } = req.body;
  const item = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Not found' });
  db.prepare(`
    UPDATE menu_items SET name = ?, category_slug = ?, price = ?, old_price = ?, description = ?, composition = ?, weight = ?, image_url = ?, source_url = ?, is_free = ?, is_active = ?, in_stock = ?, is_spicy = ?, is_vegetarian = ?, is_hit = ?, is_new = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    name !== undefined ? name : item.name,
    category_slug !== undefined ? category_slug : item.category_slug,
    price !== undefined ? price : item.price,
    old_price !== undefined ? old_price : item.old_price,
    description !== undefined ? description : item.description,
    composition !== undefined ? composition : item.composition,
    weight !== undefined ? weight : item.weight,
    image_url !== undefined ? image_url : item.image_url,
    source_url !== undefined ? source_url : item.source_url,
    is_free !== undefined ? is_free : item.is_free,
    is_active !== undefined ? is_active : item.is_active,
    in_stock !== undefined ? (in_stock ? 1 : 0) : item.in_stock,
    is_spicy !== undefined ? (is_spicy ? 1 : 0) : item.is_spicy,
    is_vegetarian !== undefined ? (is_vegetarian ? 1 : 0) : item.is_vegetarian,
    is_hit !== undefined ? (is_hit ? 1 : 0) : item.is_hit,
    is_new !== undefined ? (is_new ? 1 : 0) : item.is_new,
    sort_order !== undefined ? sort_order : item.sort_order,
    req.params.id
  );
  logAction(req.session.adminId, 'update_menu_item', 'menu_item', Number.parseInt(req.params.id, 10), name || item.name);
  res.json({ ok: true });
});

// DELETE /api/admin/menu/:id — удалить блюдо
router.delete('/menu/:id', requirePerm('menu_edit'), (req, res) => {
  const item = db.prepare('SELECT id, name FROM menu_items WHERE id = ?').get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Блюдо не найдено' });
  const orderCount = db.prepare('SELECT COUNT(*) AS count FROM order_items WHERE menu_item_id = ?').get(req.params.id).count;
  if (orderCount > 0) {
    return res.status(409).json({ error: 'Блюдо уже есть в заказах. Вместо удаления снимите отметку «Активно».' });
  }
  db.prepare('DELETE FROM menu_items WHERE id = ?').run(req.params.id);
  logAction(req.session.adminId, 'delete_menu_item', 'menu_item', Number.parseInt(req.params.id, 10), item.name);
  res.json({ ok: true });
});

// POST /api/admin/menu/:id/photo — загрузка фото блюда
router.post('/menu/:id/photo', requirePerm('menu_edit'), upload.single('photo'), (req, res) => {
  const item = db.prepare('SELECT id, image_local FROM menu_items WHERE id = ?').get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Блюдо не найдено' });
  if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });

  // Удаляем старое локальное фото если было
  if (item.image_local) {
    try { fs.unlinkSync(path.join(__dirname, '..', 'public', item.image_local)); } catch (e) {}
  }

  const imageLocal = 'uploads/' + req.file.filename;
  db.prepare('UPDATE menu_items SET image_local = ? WHERE id = ?').run(imageLocal, req.params.id);
  res.json({ ok: true, image_local: imageLocal, image_url: '/uploads/' + imageLocal });
});

// GET /api/admin/orders — все заказы (админ)
router.get('/orders', requirePerm('orders_view'), (req, res) => {
  const { status, limit = 100 } = req.query;
  let sql = 'SELECT * FROM orders';
  const params = [];
  if (status) {
    sql += ' WHERE status = ?';
    params.push(status);
  }
  sql += ' ORDER BY created_at DESC LIMIT ?';
  params.push(parseInt(limit));
  const orders = db.prepare(sql).all(...params);
  // Добавляем items к каждому заказу
  const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const o of orders) {
    o.items = getItems.all(o.id);
  }
  res.json(orders);
});

// PUT /api/admin/orders/:id/status — изменить статус заказа
router.put('/orders/:id/status', requirePerm('orders_edit'), (req, res) => {
  const { status } = req.body;
  const validStatuses = ['new', 'confirmed', 'preparing', 'delivering', 'completed', 'cancelled'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: 'Неверный статус' });
  }
  const updated = changeOrderStatus(req.params.id, status, 'admin', req.session.adminId, 'Статус изменён администратором');
  if (!updated.unchanged) logAction(req.session.adminId, 'change_order_status', 'order', Number.parseInt(req.params.id, 10), 'new status: ' + status);
  res.json({ ok: true });
});

// GET /api/admin/settings — настройки
router.get('/settings', requirePerm('settings_edit'), (req, res) => {
  const settings = db.prepare('SELECT * FROM settings').all();
  const obj = {};
  for (const s of settings) obj[s.key] = s.value;
  res.json(obj);
});

// PUT /api/admin/settings — обновить настройки
router.put('/settings', requirePerm('settings_edit'), (req, res) => {
  const updates = req.body;
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)');
  for (const [key, value] of Object.entries(updates)) {
    stmt.run(key, String(value));
  }
  logAction(req.session.adminId, 'update_settings', 'settings', null, JSON.stringify(updates));
  res.json({ ok: true });
});

// POST /api/admin/change-password — смена пароля
router.post('/change-password', requireAdmin, (req, res) => {
  const { old_password, new_password } = req.body;
  const user = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(req.session.adminId);
  if (!bcrypt.compareSync(old_password, user.password_hash)) {
    return res.status(400).json({ error: 'Неверный текущий пароль' });
  }
  const hash = bcrypt.hashSync(new_password, 10);
  db.prepare('UPDATE admin_users SET password_hash = ? WHERE id = ?').run(hash, req.session.adminId);
  logAction(req.session.adminId, 'change_password', 'admin_user', req.session.adminId, null);
  res.json({ ok: true });
});

// GET /api/admin/stats — статистика выручки и заказов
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

  const discountToday = db.prepare(`SELECT COALESCE(SUM(discount_amount),0) AS total FROM orders WHERE date(created_at) = ?`).get(today).total;
  const discountWeek = db.prepare(`SELECT COALESCE(SUM(discount_amount),0) AS total FROM orders WHERE date(created_at) >= ?`).get(weekAgo).total;
  const discountMonth = db.prepare(`SELECT COALESCE(SUM(discount_amount),0) AS total FROM orders WHERE date(created_at) >= ?`).get(monthAgo).total;
  const discountAll = db.prepare(`SELECT COALESCE(SUM(discount_amount),0) AS total FROM orders`).get().total;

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

  res.json({
    revenue: { today: sumToday, week: sumWeek, month: sumMonth, all: sumAll },
    orders: { today: countToday, week: countWeek, month: countMonth, all: countAll },
    discounts: { today: discountToday, week: discountWeek, month: discountMonth, all: discountAll },
    topItems
  });
});

// GET /api/admin/orders/export — экспорт заказов в CSV
router.get('/orders/export', requirePerm('orders_view'), (req, res) => {
  const { status } = req.query;
  let sql = `
    SELECT o.order_number, o.customer_name, o.customer_phone, o.delivery_address,
           o.total_amount, o.delivery_price, o.payment_method, o.payment_status,
           o.status, o.created_at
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
    ['Номер заказа','Имя','Телефон','Адрес','Сумма','Доставка','Оплата','Статус оплаты','Статус заказа','Дата'].join(';')
  ];
  for (const o of orders) {
    const getItems = db.prepare('SELECT name_snapshot, quantity FROM order_items WHERE order_id = ?');
    const items = getItems.all(o.id).map(i => i.name_snapshot + ' ×' + i.quantity).join(', ');
    lines.push([
      o.order_number,
      '"' + (o.customer_name || '') + '"',
      o.customer_phone,
      '"' + (o.delivery_address || '') + '"',
      o.total_amount,
      o.delivery_price,
      o.payment_method,
      o.payment_status,
      o.status,
      o.created_at,
      '"' + items + '"'
    ].join(';'));
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=smolroll_orders_' + new Date().toISOString().slice(0, 10) + '.csv');
  res.send(lines.join('\n'));
});

// GET /api/admin/logs — журнал действий админа
router.get('/logs', requirePerm('logs_view'), (req, res) => {
  const { limit = 100 } = req.query;
  const logs = db.prepare(`
    SELECT l.*, a.username
    FROM admin_logs l
    LEFT JOIN admin_users a ON l.admin_id = a.id
    ORDER BY l.created_at DESC LIMIT ?
  `).all(Math.min(Math.max(Number.parseInt(limit, 10) || 100, 1), 500));
  res.json(logs);
});

// --- ПРОМОКОДЫ ---

// GET /api/admin/promo-codes — список всех промокодов
router.get('/promo-codes', requirePerm('promo_edit'), (req, res) => {
  const codes = db.prepare('SELECT * FROM promo_codes ORDER BY created_at DESC').all();
  res.json(codes);
});

// POST /api/admin/promo-codes — создать промокод
router.post('/promo-codes', requirePerm('promo_edit'), (req, res) => {
  const { code, discount_type, discount_value, min_order, max_discount, active_until, uses_limit } = req.body;
  if (!code || !discount_type || !discount_value) {
    return res.status(400).json({ error: 'Код, тип скидки и значение обязательны' });
  }
  if (!['percent', 'fixed'].includes(discount_type)) {
    return res.status(400).json({ error: 'discount_type должен быть percent или fixed' });
  }
  const cleanCode = String(code).trim().toUpperCase();
  const existing = db.prepare('SELECT code FROM promo_codes WHERE code = ?').get(cleanCode);
  if (existing) return res.status(409).json({ error: 'Такой промокод уже существует' });
  const result = db.prepare(`
    INSERT INTO promo_codes (code, discount_type, discount_value, min_order, max_discount, active_until, uses_limit)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(cleanCode, discount_type, Number.parseInt(discount_value, 10), Number.parseInt(min_order, 10) || 0, max_discount ? Number.parseInt(max_discount, 10) : null, active_until || null, uses_limit ? Number.parseInt(uses_limit, 10) : null);
  logAction(req.session.adminId, 'create_promo_code', 'promo_code', result.lastInsertRowid, cleanCode);
  res.status(201).json({ ok: true, id: result.lastInsertRowid, code: cleanCode });
});

// PUT /api/admin/promo-codes/:id — обновить промокод
router.put('/promo-codes/:id', requirePerm('promo_edit'), (req, res) => {
  const { code, discount_type, discount_value, min_order, max_discount, active_until, is_active, uses_limit } = req.body;
  const promo = db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(req.params.id);
  if (!promo) return res.status(404).json({ error: 'Промокод не найден' });
  const cleanCode = code ? String(code).trim().toUpperCase() : promo.code;
  if (cleanCode !== promo.code) {
    const existing = db.prepare('SELECT code FROM promo_codes WHERE code = ?').get(cleanCode);
    if (existing) return res.status(409).json({ error: 'Такой промокод уже существует' });
  }
  if (discount_type !== undefined && !['percent', 'fixed'].includes(discount_type)) {
    return res.status(400).json({ error: 'discount_type должен быть percent или fixed' });
  }
  db.prepare(`
    UPDATE promo_codes SET code = ?, discount_type = ?, discount_value = ?, min_order = ?, max_discount = ?, active_until = ?, is_active = ?, uses_limit = ?
    WHERE id = ?
  `).run(
    cleanCode,
    discount_type !== undefined ? discount_type : promo.discount_type,
    discount_value !== undefined ? Number.parseInt(discount_value, 10) : promo.discount_value,
    min_order !== undefined ? Number.parseInt(min_order, 10) : promo.min_order,
    max_discount !== undefined ? (max_discount === '' ? null : Number.parseInt(max_discount, 10)) : promo.max_discount,
    active_until !== undefined ? active_until : promo.active_until,
    is_active !== undefined ? (is_active === '1' || is_active === true ? 1 : 0) : promo.is_active,
    uses_limit !== undefined ? (uses_limit === '' ? null : Number.parseInt(uses_limit, 10)) : promo.uses_limit,
    req.params.id
  );
  logAction(req.session.adminId, 'update_promo_code', 'promo_code', Number.parseInt(req.params.id, 10), cleanCode);
  res.json({ ok: true });
});

// DELETE /api/admin/promo-codes/:id — удалить промокод
router.delete('/promo-codes/:id', requirePerm('promo_edit'), (req, res) => {
  const promo = db.prepare('SELECT code FROM promo_codes WHERE id = ?').get(req.params.id);
  if (!promo) return res.status(404).json({ error: 'Промокод не найден' });
  db.prepare('DELETE FROM promo_codes WHERE id = ?').run(req.params.id);
  logAction(req.session.adminId, 'delete_promo_code', 'promo_code', Number.parseInt(req.params.id, 10), promo.code);
  res.json({ ok: true });
});

module.exports = router;

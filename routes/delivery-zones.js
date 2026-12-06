const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { logAction } = require('../middleware/audit');

// GET /api/delivery-zones — все активные зоны
router.get('/', (req, res) => {
  const zones = db.prepare('SELECT * FROM delivery_zones WHERE is_active = 1 ORDER BY sort_order, name').all();
  res.json(zones);
});

// GET /api/delivery-zones/all — все зоны (админ)
router.get('/all', requireAdmin, (req, res) => {
  const zones = db.prepare('SELECT * FROM delivery_zones ORDER BY sort_order, name').all();
  res.json(zones);
});

// POST /api/delivery-zones — создать зону (админ)
router.post('/', requireAdmin, (req, res) => {
  const { name, description, price, free_from, is_active, sort_order } = req.body;
  if (!name) return res.status(400).json({ error: 'Название обязательно' });
  const result = db.prepare(`
    INSERT INTO delivery_zones (name, description, price, free_from, is_active, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(name, description || '', price || 0, free_from || 0, is_active !== undefined ? is_active : 1, sort_order || 0);
  logAction(req.session.adminId, 'create_delivery_zone', 'delivery_zone', result.lastInsertRowid, name);
  res.json({ ok: true, id: result.lastInsertRowid });
});

// PUT /api/delivery-zones/:id — обновить зону (админ)
router.put('/:id', requireAdmin, (req, res) => {
  const { name, description, price, free_from, is_active, sort_order } = req.body;
  const zone = db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(req.params.id);
  if (!zone) return res.status(404).json({ error: 'Not found' });
  db.prepare(`
    UPDATE delivery_zones SET name = ?, description = ?, price = ?, free_from = ?, is_active = ?, sort_order = ?
    WHERE id = ?
  `).run(
    name !== undefined ? name : zone.name,
    description !== undefined ? description : zone.description,
    price !== undefined ? price : zone.price,
    free_from !== undefined ? free_from : zone.free_from,
    is_active !== undefined ? is_active : zone.is_active,
    sort_order !== undefined ? sort_order : zone.sort_order,
    req.params.id
  );
  logAction(req.session.adminId, 'update_delivery_zone', 'delivery_zone', Number.parseInt(req.params.id, 10), name || zone.name);
  res.json({ ok: true });
});

// DELETE /api/delivery-zones/:id — удалить зону (админ)
router.delete('/:id', requireAdmin, (req, res) => {
  const zone = db.prepare('SELECT id, name FROM delivery_zones WHERE id = ?').get(req.params.id);
  if (!zone) return res.status(404).json({ error: 'Зона доставки не найдена' });
  const orderCount = db.prepare('SELECT COUNT(*) AS count FROM orders WHERE delivery_zone_id = ?').get(req.params.id).count;
  if (orderCount > 0) {
    return res.status(409).json({ error: 'Зона используется в заказах. Вместо удаления сделайте её неактивной.' });
  }
  db.prepare('DELETE FROM delivery_zones WHERE id = ?').run(req.params.id);
  logAction(req.session.adminId, 'delete_delivery_zone', 'delivery_zone', Number.parseInt(req.params.id, 10), zone.name);
  res.json({ ok: true });
});

module.exports = router;

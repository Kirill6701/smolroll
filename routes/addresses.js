const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireUser } = require('../middleware/auth');
const { logAction } = require('../middleware/audit');

// GET /api/addresses — адреса текущего пользователя
router.get('/', requireUser, (req, res) => {
  const addresses = db.prepare('SELECT * FROM customer_addresses WHERE user_id = ? ORDER BY is_default DESC, created_at DESC').all(req.session.userId);
  res.json(addresses);
});

// POST /api/addresses — создать адрес
router.post('/', requireUser, (req, res) => {
  const { name, address, zone_id, is_default } = req.body;
  if (!address || !address.trim()) return res.status(400).json({ error: 'Укажите адрес' });

  if (is_default) {
    db.prepare('UPDATE customer_addresses SET is_default = 0 WHERE user_id = ?').run(req.session.userId);
  }

  const result = db.prepare(`
    INSERT INTO customer_addresses (user_id, name, address, zone_id, is_default)
    VALUES (?, ?, ?, ?, ?)
  `).run(req.session.userId, name || '', address.trim(), zone_id || null, is_default ? 1 : 0);
  logAction(req.session.adminId || req.session.userId, 'create_address', 'customer_address', result.lastInsertRowId, address);
  res.status(201).json({ ok: true, id: result.lastInsertRowId });
});

// PUT /api/addresses/:id — обновить адрес
router.put('/:id', requireUser, (req, res) => {
  const { name, address, zone_id, is_default } = req.body;
  const addr = db.prepare('SELECT * FROM customer_addresses WHERE id = ? AND user_id = ?').get(req.params.id, req.session.userId);
  if (!addr) return res.status(404).json({ error: 'Адрес не найден' });

  if (is_default) {
    db.prepare('UPDATE customer_addresses SET is_default = 0 WHERE user_id = ?').run(req.session.userId);
  }

  db.prepare(`
    UPDATE customer_addresses SET name = ?, address = ?, zone_id = ?, is_default = ?
    WHERE id = ? AND user_id = ?
  `).run(name || '', address.trim(), zone_id || null, is_default ? 1 : 0, req.params.id, req.session.userId);
  logAction(req.session.adminId || req.session.userId, 'update_address', 'customer_address', Number.parseInt(req.params.id, 10), address);
  res.json({ ok: true });
});

// DELETE /api/addresses/:id — удалить адрес
router.delete('/:id', requireUser, (req, res) => {
  const addr = db.prepare('SELECT * FROM customer_addresses WHERE id = ? AND user_id = ?').get(req.params.id, req.session.userId);
  if (!addr) return res.status(404).json({ error: 'Адрес не найден' });
  db.prepare('DELETE FROM customer_addresses WHERE id = ? AND user_id = ?').run(req.params.id, req.session.userId);
  logAction(req.session.adminId || req.session.userId, 'delete_address', 'customer_address', Number.parseInt(req.params.id, 10), addr.address);
  res.json({ ok: true });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireUser } = require('../middleware/auth');

// Публично видны только прошедшие модерацию отзывы.
router.get('/', (req, res) => {
  const reviews = db.prepare(`
    SELECT r.id, r.menu_item_id, r.rating, r.text, r.created_at,
           r.is_verified_purchase, u.name AS user_name, m.name AS menu_item_name
    FROM reviews r
    JOIN users u ON r.user_id = u.id
    JOIN menu_items m ON r.menu_item_id = m.id
    WHERE r.is_approved = 1
    ORDER BY r.created_at DESC
  `).all();
  res.json(reviews);
});

router.post('/', requireUser, (req, res) => {
  const { menu_item_id, rating, text } = req.body;
  const menuItem = db.prepare('SELECT id FROM menu_items WHERE id = ?').get(menu_item_id);
  if (!menuItem) return res.status(400).json({ error: 'Блюдо не найдено' });
  const ratingNum = Number.parseInt(rating, 10);
  if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
    return res.status(400).json({ error: 'Рейтинг от 1 до 5' });
  }
  const cleanText = String(text || '').trim().slice(0, 2000);
  const verifiedPurchase = !!db.prepare(`
    SELECT 1 FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    WHERE o.user_id = ? AND oi.menu_item_id = ? AND o.status = 'completed'
    LIMIT 1
  `).get(req.session.userId, menu_item_id);
  const existing = db.prepare('SELECT id FROM reviews WHERE menu_item_id = ? AND user_id = ?').get(menu_item_id, req.session.userId);
  if (existing) {
    db.prepare(`
      UPDATE reviews SET rating = ?, text = ?, is_verified_purchase = ?,
        is_approved = 0, moderated_at = NULL, created_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(ratingNum, cleanText, verifiedPurchase ? 1 : 0, existing.id);
    return res.json({ ok: true, id: existing.id, moderation: true });
  }
  const result = db.prepare(`
    INSERT INTO reviews (menu_item_id, user_id, rating, text, is_approved, is_verified_purchase)
    VALUES (?, ?, ?, ?, 0, ?)
  `).run(menu_item_id, req.session.userId, ratingNum, cleanText, verifiedPurchase ? 1 : 0);
  res.status(201).json({ ok: true, id: result.lastInsertRowid, moderation: true });
});

router.get('/item/:menuItemId', (req, res) => {
  const reviews = db.prepare(`
    SELECT r.id, r.menu_item_id, r.rating, r.text, r.created_at,
           r.is_verified_purchase, u.name AS user_name
    FROM reviews r
    JOIN users u ON r.user_id = u.id
    WHERE r.menu_item_id = ? AND r.is_approved = 1
    ORDER BY r.created_at DESC
  `).all(req.params.menuItemId);
  res.json(reviews);
});

router.delete('/:id', requireUser, (req, res) => {
  const review = db.prepare('SELECT id FROM reviews WHERE id = ? AND user_id = ?').get(req.params.id, req.session.userId);
  if (!review) return res.status(404).json({ error: 'Отзыв не найден' });
  db.prepare('DELETE FROM reviews WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

module.exports = router;

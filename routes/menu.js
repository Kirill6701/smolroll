const express = require('express');
const router = express.Router();
const db = require('../db');

// GET /api/menu — все активные блюда с категориями
router.get('/', (req, res) => {
  const { category, search, limit } = req.query;
  let sql = `
    SELECT m.*, c.name as category_name, c.sort_order as cat_sort,
      (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.menu_item_id = m.id AND o.status = 'completed') AS purchase_count,
      (SELECT ROUND(AVG(r.rating), 1) FROM reviews r WHERE r.menu_item_id = m.id AND r.is_approved = 1) AS rating
    FROM menu_items m
    LEFT JOIN categories c ON m.category_slug = c.slug
    WHERE m.is_active = 1
  `;
  const params = [];
  if (category && category !== 'all') {
    sql += ' AND m.category_slug = ?';
    params.push(category);
  }
  if (search) {
    sql += ' AND m.name LIKE ?';
    params.push(`%${search}%`);
  }
  sql += ' ORDER BY c.sort_order, m.sort_order, m.name';
  if (limit) {
    sql += ' LIMIT ?';
    params.push(parseInt(limit));
  }
  const items = db.prepare(sql).all(...params);
  res.json(items);
});

// GET /api/menu/categories — все категории
router.get('/categories', (req, res) => {
  const cats = db.prepare('SELECT * FROM categories ORDER BY sort_order').all();
  res.json(cats);
});

// GET /api/menu/free — бесплатные добавки
router.get('/free', (req, res) => {
  const items = db.prepare('SELECT * FROM menu_items WHERE is_free = 1 AND is_active = 1').all();
  res.json(items);
});

// GET /api/menu/:id — одно блюдо
router.get('/:id', (req, res) => {
  const item = db.prepare('SELECT m.*, c.name as category_name FROM menu_items m LEFT JOIN categories c ON m.category_slug = c.slug WHERE m.id = ?').get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Not found' });
  res.json(item);
});

module.exports = router;

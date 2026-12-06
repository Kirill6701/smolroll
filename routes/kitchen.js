const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireKitchen } = require('../middleware/auth');
const { changeOrderStatus, STATUSES } = require('../services/order-status');

router.get('/me', requireKitchen, (req, res) => {
  res.json({ id: req.admin.id, username: req.admin.username, role: req.admin.role });
});

router.get('/orders', requireKitchen, (req, res) => {
  const orders = db.prepare(`
    SELECT * FROM orders
    WHERE status IN ('new', 'confirmed', 'preparing')
    ORDER BY created_at ASC
  `).all();
  const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const order of orders) order.items = getItems.all(order.id);
  res.json(orders);
});

router.post('/orders/:id/status', requireKitchen, (req, res) => {
  try {
    const { status } = req.body;
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Неверный статус' });
    const result = changeOrderStatus(req.params.id, status, 'kitchen', req.admin.id, 'Статус изменён на кухне');
    res.json(result);
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

module.exports = router;

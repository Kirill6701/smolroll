const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireCourier } = require('../middleware/auth');
const { changeOrderStatus } = require('../services/order-status');

router.get('/me', requireCourier, (req, res) => {
  res.json({ id: req.admin.id, username: req.admin.username, role: req.admin.role });
});

// Курьер видит только заказы, переданные кухней в доставку
router.get('/orders', requireCourier, (req, res) => {
  const orders = db.prepare(`
    SELECT * FROM orders
    WHERE status = 'delivering'
    ORDER BY created_at ASC
  `).all();
  const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const order of orders) order.items = getItems.all(order.id);
  res.json(orders);
});

// Кнопка «Доставить»: только delivering -> completed
router.post('/orders/:id/complete', requireCourier, (req, res) => {
  try {
    const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(req.params.id);
    if (!order) return res.status(404).json({ error: 'Заказ не найден' });
    if (order.status !== 'delivering') {
      return res.status(400).json({ error: 'Заказ ещё не передан в доставку' });
    }
    const result = changeOrderStatus(req.params.id, 'completed', 'courier', req.admin.id, 'Доставлено курьером');
    res.json(result);
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

module.exports = router;

const db = require('../db');

const STATUSES = ['new', 'confirmed', 'preparing', 'delivering', 'completed', 'cancelled'];

function recordStatus(orderId, status, actorType = 'system', actorId = null, comment = '') {
  db.prepare(`
    INSERT INTO order_status_history (order_id, status, actor_type, actor_id, comment)
    VALUES (?, ?, ?, ?, ?)
  `).run(orderId, status, actorType, actorId, comment || '');
}

function changeOrderStatus(orderId, status, actorType = 'system', actorId = null, comment = '') {
  if (!STATUSES.includes(status)) {
    const error = new Error('Неверный статус');
    error.status = 400;
    throw error;
  }
  const order = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(orderId);
  if (!order) {
    const error = new Error('Заказ не найден');
    error.status = 404;
    throw error;
  }
  if (order.status === status) return { ok: true, unchanged: true };
  db.transaction(() => {
    db.prepare('UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, orderId);
    recordStatus(orderId, status, actorType, actorId, comment);
  })();
  setImmediate(() => {
    try {
      require('./notifications').notifyOrderStatus(orderId, status).catch(error => {
        console.error('Order notification error:', error.message);
      });
    } catch (error) {
      console.error('Notification service error:', error.message);
    }
  });
  return { ok: true };
}

module.exports = { STATUSES, recordStatus, changeOrderStatus };

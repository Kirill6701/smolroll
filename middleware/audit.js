const db = require('../db');

function logAction(adminId, action, entity, entityId, details) {
  try {
    // admin_id имеет foreign key на admin_users — логируем только действия админов
    if (!adminId) return;
    const exists = db.prepare('SELECT 1 FROM admin_users WHERE id = ?').get(adminId);
    if (!exists) return;
    db.prepare(`
      INSERT INTO admin_logs (admin_id, action, entity, entity_id, details)
      VALUES (?, ?, ?, ?, ?)
    `).run(adminId, action, entity, entityId, details || null);
  } catch (e) {
    console.error('Audit log error:', e.message);
  }
}

module.exports = { logAction };

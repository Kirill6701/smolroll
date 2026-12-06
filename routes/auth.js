const express = require('express');
const router = express.Router();
const db = require('../db');
const bcrypt = require('bcryptjs');

function normalizePhone(phone) {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('8') && digits.length === 11) return '+7' + digits.slice(1);
  if (digits.length === 10) return '+7' + digits;
  if (digits.startsWith('7') && digits.length === 11) return '+' + digits;
  return '+' + digits;
}

// POST /auth/register — регистрация клиента (телефон + пароль + имя)
router.post('/register', async (req, res) => {
  const { phone, name, password } = req.body;
  const normalized = normalizePhone(phone);
  if (!name || !name.trim()) return res.status(400).json({ error: 'Укажите имя' });
  if (!normalized || normalized.replace(/\D/g, '').length < 10) {
    return res.status(400).json({ error: 'Укажите корректный телефон' });
  }
  if (!password || password.length < 6) {
    return res.status(400).json({ error: 'Пароль минимум 6 символов' });
  }
  const existing = db.prepare('SELECT id FROM users WHERE phone = ?').get(normalized);
  if (existing) return res.status(409).json({ error: 'Пользователь с таким телефоном уже зарегистрирован' });
  const hash = bcrypt.hashSync(password, 10);
  const result = db.prepare(`
    INSERT INTO users (phone, name, password_hash, role, is_verified)
    VALUES (?, ?, ?, 'customer', 0)
  `).run(normalized, name.trim(), hash);
  req.session.userId = result.lastInsertRowid;
  req.session.userRole = 'customer';
  res.json({ ok: true, user: { id: result.lastInsertRowid, phone: normalized, name: name.trim(), role: 'customer' } });
});

// POST /auth/login — вход клиента
router.post('/login', async (req, res) => {
  const { phone, password } = req.body;
  const normalized = normalizePhone(phone);
  if (!normalized || !password) {
    return res.status(400).json({ error: 'Телефон и пароль обязательны' });
  }
  const user = db.prepare('SELECT * FROM users WHERE phone = ?').get(normalized);
  if (!user) return res.status(401).json({ error: 'Неверный телефон или пароль' });
  if (!bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Неверный телефон или пароль' });
  }
  req.session.userId = user.id;
  req.session.userRole = user.role;
  res.json({ ok: true, user: { id: user.id, phone: user.phone, name: user.name, role: user.role } });
});

// POST /auth/logout
router.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ ok: true });
});

// GET /auth/me — текущий пользователь
router.get('/me', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authorized' });
  const user = db.prepare('SELECT id, phone, name, role, is_verified, created_at FROM users WHERE id = ?').get(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Not authorized' });
  res.json({ user });
});

module.exports = router;

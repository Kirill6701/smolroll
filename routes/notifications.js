const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireUser } = require('../middleware/auth');
const { getNotificationLinks } = require('../services/notifications');

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row && row.value !== null && row.value !== undefined ? String(row.value).trim() : '';
}

function sendOk(res) {
  return res.type('text/plain').send('ok');
}

// GET /api/notifications/links — ссылки для привязки каналов текущего пользователя.
router.get('/links', requireUser, (req, res) => {
  res.json(getNotificationLinks(req.session.userId));
});

// PUT /api/notifications/preferences — персональное согласие на каждый канал.
router.put('/preferences', requireUser, (req, res) => {
  const body = req.body || {};
  const channels = ['notify_sms', 'notify_telegram', 'notify_vk'];
  if (channels.some(channel => typeof body[channel] !== 'boolean')) {
    return res.status(400).json({ error: 'notify_sms, notify_telegram и notify_vk должны быть boolean' });
  }

  db.prepare(`
    UPDATE users
    SET notify_sms = ?, notify_telegram = ?, notify_vk = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    body.notify_sms ? 1 : 0,
    body.notify_telegram ? 1 : 0,
    body.notify_vk ? 1 : 0,
    req.session.userId
  );

  res.json({ ok: true });
});

// POST /api/notifications/telegram/webhook — привязка Telegram через deep link.
router.post('/telegram/webhook', (req, res) => {
  const expectedSecret = getSetting('telegram_webhook_secret');
  const providedSecret = req.get('X-Telegram-Bot-Api-Secret-Token');
  if (expectedSecret && providedSecret !== expectedSecret) {
    return res.status(401).type('text/plain').send('error');
  }

  const message = req.body && req.body.message;
  const text = message && typeof message.text === 'string' ? message.text.trim() : '';
  const match = /^\/start(?:@[A-Za-z0-9_]+)?\s+user_(\d+)$/.exec(text);
  const chatId = message && message.chat ? message.chat.id : null;

  if (match && chatId !== null && chatId !== undefined) {
    const userId = Number(match[1]);
    if (Number.isSafeInteger(userId) && userId > 0) {
      db.prepare('UPDATE users SET telegram_chat_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(String(chatId), userId);
    }
  }

  return sendOk(res);
});

// POST /api/notifications/vk/webhook — Callback API VK и привязка по коду user_<id>.
router.post('/vk/webhook', (req, res) => {
  const body = req.body || {};
  const expectedSecret = getSetting('vk_secret');
  if (expectedSecret && body.secret !== expectedSecret) {
    return res.status(403).type('text/plain').send('error');
  }

  if (body.type === 'confirmation') {
    const confirmationToken = getSetting('vk_confirmation_token');
    if (!confirmationToken) {
      return res.status(503).type('text/plain').send('error');
    }
    return res.type('text/plain').send(confirmationToken);
  }

  if (body.type === 'message_new') {
    const message = body.object && body.object.message ? body.object.message : body.object;
    const text = message && typeof message.text === 'string' ? message.text.trim() : '';
    const match = /^user_(\d+)$/.exec(text);
    const fromId = message ? message.from_id : null;

    if (match && fromId !== null && fromId !== undefined) {
      const userId = Number(match[1]);
      if (Number.isSafeInteger(userId) && userId > 0) {
        db.prepare('UPDATE users SET vk_user_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(String(fromId), userId);
      }
    }
  }

  return sendOk(res);
});

module.exports = router;

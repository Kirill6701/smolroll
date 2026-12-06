const express = require('express');
const router = express.Router();
const db = require('../db');

const PUBLIC_KEYS = [
  'shop_name', 'shop_phone', 'shop_phone_secondary', 'shop_address_1', 'shop_address_2',
  'delivery_hours', 'pickup_hours', 'legal_name', 'legal_inn', 'legal_ogrn', 'legal_address',
  'support_email', 'support_phone', 'telegram_bot_username', 'vk_group_url',
  'delivery_eta_min', 'delivery_eta_max', 'pickup_eta_min', 'pickup_eta_max'
];

function sendPublicSettings(req, res) {
  const placeholders = PUBLIC_KEYS.map(() => '?').join(',');
  const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`).all(...PUBLIC_KEYS);
  const settings = {};
  for (const row of rows) settings[row.key] = row.value;
  res.json(settings);
}

router.get('/', sendPublicSettings);
router.get('/public', sendPublicSettings);

module.exports = router;

const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAdmin } = require('../middleware/auth');

function getKassaConfig() {
  const get = (key) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : null;
  };
  return {
    provider: process.env.PAYMENT_PROVIDER || get('online_kassa_provider') || 'none',
    apiUrl: (process.env.YOOKASSA_API_URL || get('online_kassa_api_url') || 'https://api.yookassa.ru/v3').replace(/\/$/, ''),
    apiKey: process.env.YOOKASSA_SHOP_ID || get('online_kassa_api_key') || '',
    apiSecret: process.env.YOOKASSA_SECRET_KEY || get('online_kassa_api_secret') || '',
    vatCode: Number.parseInt(get('online_kassa_vat_code'), 10) || 1,
    enabled: ['0', '1'].includes(process.env.PAYMENTS_ENABLED)
      ? process.env.PAYMENTS_ENABLED === '1'
      : get('online_kassa_enabled') === '1'
  };
}

function isYooKassaReady(config) {
  return config.enabled && config.provider === 'yookassa' && Boolean(config.apiKey && config.apiSecret);
}

function yooKassaHeaders(config, idempotenceKey) {
  return {
    'Authorization': `Basic ${Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString('base64')}`,
    'Content-Type': 'application/json',
    ...(idempotenceKey ? { 'Idempotence-Key': idempotenceKey } : {})
  };
}

function money(value) {
  return Number(value).toFixed(2);
}

function receiptForOrder(order, items, config) {
  if (!order.customer_phone) {
    throw new Error('Для онлайн-оплаты и чека нужен телефон покупателя');
  }
  if (!Number.isInteger(config.vatCode) || config.vatCode < 1 || config.vatCode > 6) {
    throw new Error('Некорректный код НДС для чека');
  }

  const receiptItems = items
    .filter(item => item.price_at_order > 0)
    .map(item => ({
      description: item.name_snapshot.slice(0, 128),
      quantity: money(item.quantity),
      amount: { value: money(item.price_at_order), currency: 'RUB' },
      vat_code: config.vatCode,
      payment_mode: 'full_payment',
      payment_subject: 'commodity'
    }));

  if (order.delivery_price > 0) {
    receiptItems.push({
      description: 'Доставка',
      quantity: '1.00',
      amount: { value: money(order.delivery_price), currency: 'RUB' },
      vat_code: config.vatCode,
      payment_mode: 'full_payment',
      payment_subject: 'service'
    });
  }

  return {
    customer: { phone: order.customer_phone.replace(/\D/g, '') },
    items: receiptItems
  };
}

async function yooKassaRequest(path, config, options = {}) {
  const { idempotenceKey, ...fetchOptions } = options;
  const response = await fetch(`${config.apiUrl}${path}`, {
    ...fetchOptions,
    headers: yooKassaHeaders(config, idempotenceKey),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.description || data.message || `HTTP ${response.status}`;
    throw new Error(`Ошибка ЮKassa: ${message}`);
  }
  return data;
}

// Создание настоящего платежа. Сумма и состав заказа берутся только из БД.
async function createPayment(orderId) {
  const config = getKassaConfig();
  if (!isYooKassaReady(config)) {
    throw new Error('Онлайн-оплата не настроена: выберите ЮKassa и укажите shopId и секретный ключ');
  }

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) throw new Error('Заказ не найден');
  if (order.payment_status === 'paid') throw new Error('Заказ уже оплачен');
  if (order.payment_url && order.payment_status === 'pending') {
    return {
      id: order.payment_id,
      url: order.payment_url,
      provider: 'yookassa',
      status: 'pending'
    };
  }

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  if (process.env.NODE_ENV === 'production' && !process.env.BASE_URL) {
    throw new Error('Для возврата после оплаты задайте BASE_URL');
  }
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const returnUrl = `${baseUrl}/?payment=return&order=${encodeURIComponent(order.order_number)}`;
  const payload = {
    amount: { value: money(order.total_amount), currency: 'RUB' },
    capture: true,
    confirmation: { type: 'redirect', return_url: returnUrl },
    description: `Заказ ${order.order_number}`.slice(0, 128),
    metadata: { order_id: String(order.id), order_number: order.order_number },
    receipt: receiptForOrder(order, items, config)
  };

  const payment = await yooKassaRequest('/payments', config, {
    method: 'POST',
    idempotenceKey: `smolroll-${order.order_number}`,
    body: JSON.stringify(payload)
  });
  const paymentUrl = payment.confirmation && payment.confirmation.confirmation_url;
  if (!payment.id || !paymentUrl) throw new Error('ЮKassa не вернула ссылку на оплату');

  const paid = payment.status === 'succeeded' && payment.paid === true;
  db.prepare(`
    UPDATE orders
    SET payment_id = ?, payment_url = ?, payment_status = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(payment.id, paymentUrl, paid ? 'paid' : 'pending', order.id);
  if (paid) {
    db.prepare("UPDATE orders SET status = 'confirmed' WHERE id = ? AND status = 'new'").run(order.id);
  }

  return {
    id: payment.id,
    url: paymentUrl,
    provider: 'yookassa',
    status: paid ? 'paid' : 'pending'
  };
}

// Ручной повтор создания платежа доступен только администратору.
router.post('/create', requireAdmin, async (req, res, next) => {
  const orderId = Number.parseInt(req.body.order_id, 10);
  if (!orderId) return res.status(400).json({ error: 'Укажите order_id' });
  try {
    const payment = await createPayment(orderId);
    res.json({ ok: true, payment });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Публичный признак доступности оплаты для формы заказа; секреты не отдаются.
router.get('/status', (req, res) => {
  const config = getKassaConfig();
  res.json({ available: isYooKassaReady(config), provider: config.provider });
});

// Webhook ЮKassa. Статус обязательно проверяется запросом к API провайдера.
router.post('/callback', async (req, res) => {
  const notification = req.body && req.body.object;
  if (!notification || !notification.id) {
    return res.status(400).json({ error: 'Некорректное уведомление' });
  }

  try {
    const config = getKassaConfig();
    if (!isYooKassaReady(config)) return res.status(503).json({ error: 'ЮKassa не настроена' });

    const payment = await yooKassaRequest(`/payments/${encodeURIComponent(notification.id)}`, config);
    const orderNumber = payment.metadata && payment.metadata.order_number;
    if (!orderNumber) return res.status(400).json({ error: 'В платеже нет номера заказа' });

    const order = db.prepare('SELECT * FROM orders WHERE order_number = ?').get(orderNumber);
    if (!order) return res.status(404).json({ error: 'Заказ не найден' });
    if (order.payment_id && order.payment_id !== payment.id) {
      return res.status(400).json({ error: 'Платёж не соответствует заказу' });
    }
    if (!payment.amount || payment.amount.currency !== 'RUB' || Number(payment.amount.value) !== Number(order.total_amount)) {
      return res.status(400).json({ error: 'Сумма платежа не соответствует заказу' });
    }

    let paymentStatus = 'pending';
    if (payment.status === 'succeeded' && payment.paid === true) paymentStatus = 'paid';
    if (payment.status === 'canceled') paymentStatus = 'failed';

    db.prepare('UPDATE orders SET payment_id = ?, payment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(payment.id, paymentStatus, order.id);
    if (paymentStatus === 'paid') {
      db.prepare("UPDATE orders SET status = 'confirmed' WHERE id = ? AND status = 'new'").run(order.id);
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Payment callback error:', error.message);
    res.status(502).json({ error: 'Не удалось подтвердить статус платежа' });
  }
});

// Минимальный статус для страницы возврата после оплаты.
router.get('/order/:orderNumber', (req, res) => {
  const order = db.prepare('SELECT order_number, payment_status, status FROM orders WHERE order_number = ?').get(req.params.orderNumber);
  if (!order) return res.status(404).json({ error: 'Заказ не найден' });
  res.json(order);
});

router.get('/config', requireAdmin, (req, res) => {
  const config = getKassaConfig();
  res.json({
    provider: config.provider,
    apiUrl: config.apiUrl,
    apiKey: config.apiKey ? '***' : '',
    apiSecretConfigured: Boolean(config.apiSecret),
    enabled: config.enabled,
    available: isYooKassaReady(config)
  });
});

module.exports = { router, createPayment };

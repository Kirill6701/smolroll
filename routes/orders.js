const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAdmin, requireUser, requireAdminOrUser } = require('../middleware/auth');
const { logAction } = require('../middleware/audit');
const { recordStatus, changeOrderStatus } = require('../services/order-status');

function generateOrderNumber() {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `SR${y}${m}${d}-${rand}`;
}

function validateOrderItems(items) {
  if (!items || !Array.isArray(items) || items.length === 0) {
    throw new Error('Корзина пуста');
  }
  let itemsTotal = 0;
  const orderItems = [];
  for (const item of items) {
    const menuItem = db.prepare('SELECT * FROM menu_items WHERE id = ? AND is_active = 1 AND in_stock = 1').get(item.menu_item_id);
    if (!menuItem) throw new Error(`Блюдо недоступно: ${item.menu_item_id}`);
    const quantity = Number.parseInt(item.quantity, 10);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new Error(`Некорректное количество: ${menuItem.name}`);
    }
    itemsTotal += menuItem.price * quantity;
    orderItems.push({
      menu_item_id: menuItem.id,
      quantity,
      price_at_order: menuItem.price,
      name_snapshot: menuItem.name
    });
  }
  return { itemsTotal, orderItems };
}

function applyPromoCode(code, itemsTotal, userId = null) {
  if (!code || !code.trim()) return { discountAmount: 0, promoCode: null };
  const cleanCode = String(code).trim().toUpperCase();
  const promo = db.prepare('SELECT * FROM promo_codes WHERE code = ? AND is_active = 1').get(cleanCode);
  if (!promo) throw new Error('Промокод не найден или не активен');

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  if (promo.active_from && now < promo.active_from) throw new Error('Действие промокода ещё не началось');
  if (promo.active_until && now > promo.active_until) throw new Error('Срок действия промокода истек');
  if (promo.uses_limit !== null && promo.uses_count >= promo.uses_limit) throw new Error('Лимит использований промокода исчерпан');
  if (promo.per_user_limit && userId) {
    const usedByUser = db.prepare("SELECT COUNT(*) AS count FROM orders WHERE promo_code = ? AND user_id = ? AND status != 'cancelled'").get(cleanCode, userId).count;
    if (usedByUser >= promo.per_user_limit) throw new Error('Вы уже использовали этот промокод максимальное количество раз');
  }
  if (promo.min_order > 0 && itemsTotal < promo.min_order) throw new Error('Минимальная сумма заказа для промокода: ' + promo.min_order + ' ₽');

  let discountAmount = 0;
  if (promo.discount_type === 'percent') {
    discountAmount = Math.floor(itemsTotal * promo.discount_value / 100);
    if (promo.max_discount !== null && discountAmount > promo.max_discount) {
      discountAmount = promo.max_discount;
    }
  } else if (promo.discount_type === 'fixed') {
    discountAmount = promo.discount_value;
  }
  if (discountAmount > itemsTotal) discountAmount = itemsTotal;

  return { discountAmount, promoCode: cleanCode, promoId: promo.id };
}

function createOrderTransaction(payload) {
  const {
    customer_name, customer_phone, delivery_address, delivery_zone_id,
    comment, items, payment_method, user_id, promo_code,
    delivery_type = 'delivery', apartment = '', entrance = '', floor = '', intercom = '',
    courier_comment = '', requested_delivery_at = null
  } = payload;

  if (!customer_name || !customer_name.trim()) throw new Error('Укажите имя');
  if (!customer_phone || customer_phone.replace(/\D/g, '').length < 10) throw new Error('Укажите корректный телефон');
  if (!['delivery', 'pickup'].includes(delivery_type)) throw new Error('Некорректный способ получения');
  if (delivery_type === 'delivery' && (!delivery_address || !delivery_address.trim())) throw new Error('Укажите адрес доставки');
  if (delivery_type === 'delivery' && !delivery_zone_id) throw new Error('Выберите зону доставки');
  if (!['cash', 'online'].includes(payment_method || 'cash')) throw new Error('Некорректный способ оплаты');

  const zone = delivery_type === 'delivery'
    ? db.prepare('SELECT * FROM delivery_zones WHERE id = ? AND is_active = 1').get(delivery_zone_id)
    : null;
  if (delivery_type === 'delivery' && !zone) throw new Error('Зона доставки не найдена');
  const finalDeliveryAddress = delivery_type === 'pickup'
    ? String(delivery_address || db.prepare("SELECT value FROM settings WHERE key = 'shop_address_1'").get()?.value || '').trim()
    : delivery_address.trim();
  if (!finalDeliveryAddress) throw new Error('Выберите адрес самовывоза');

  let scheduledAt = null;
  if (requested_delivery_at && requested_delivery_at !== 'asap') {
    const scheduled = new Date(requested_delivery_at);
    const now = Date.now();
    if (Number.isNaN(scheduled.getTime())) throw new Error('Некорректные дата и время получения');
    if (scheduled.getTime() < now + 30 * 60 * 1000) throw new Error('Выберите время не раньше чем через 30 минут');
    if (scheduled.getTime() > now + 14 * 24 * 60 * 60 * 1000) throw new Error('Заказ ко времени доступен на 14 дней вперёд');
    const hours = scheduled.getHours();
    const minutes = scheduled.getMinutes();
    if (hours < 11 || hours > 21 || (hours === 21 && minutes > 30)) throw new Error('Выберите время с 11:00 до 21:30');
    const pad = value => String(value).padStart(2, '0');
    scheduledAt = `${scheduled.getFullYear()}-${pad(scheduled.getMonth() + 1)}-${pad(scheduled.getDate())} ${pad(hours)}:${pad(minutes)}:00`;
  }

  const { itemsTotal, orderItems } = validateOrderItems(items);
  const deliveryPrice = delivery_type === 'pickup' ? 0 : (zone.free_from > 0 && itemsTotal >= zone.free_from ? 0 : zone.price);
  const etaKey = delivery_type === 'pickup' ? 'pickup' : 'delivery';
  const etaMin = Number.parseInt(db.prepare(`SELECT value FROM settings WHERE key = '${etaKey}_eta_min'`).get()?.value, 10) || (delivery_type === 'pickup' ? 25 : 45);
  const etaMax = Number.parseInt(db.prepare(`SELECT value FROM settings WHERE key = '${etaKey}_eta_max'`).get()?.value, 10) || (delivery_type === 'pickup' ? 40 : 75);

  let discountAmount = 0;
  let promoCode = null;
  let promoId = null;
  if (promo_code) {
    const result = applyPromoCode(promo_code, itemsTotal, user_id);
    discountAmount = result.discountAmount;
    promoCode = result.promoCode;
    promoId = result.promoId;
  }

  const subtotal = itemsTotal + deliveryPrice;
  const finalTotal = Math.max(0, subtotal - discountAmount);
  const orderNumber = generateOrderNumber();
  const selectedPaymentMethod = payment_method || 'cash';

  const createOrder = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO orders (
        order_number, customer_name, customer_phone, delivery_address,
        delivery_zone_id, comment, total_amount, delivery_price,
        payment_method, payment_status, user_id, promo_code, discount_amount,
        delivery_type, apartment, entrance, floor, intercom, courier_comment,
        requested_delivery_at, estimated_min_minutes, estimated_max_minutes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderNumber,
      customer_name.trim(),
      customer_phone.trim(),
      finalDeliveryAddress,
      zone ? zone.id : null,
      comment || '',
      finalTotal,
      deliveryPrice,
      selectedPaymentMethod,
      selectedPaymentMethod === 'online' ? 'pending' : 'not_required',
      user_id,
      promoCode || null,
      discountAmount,
      delivery_type,
      String(apartment || '').slice(0, 30),
      String(entrance || '').slice(0, 30),
      String(floor || '').slice(0, 30),
      String(intercom || '').slice(0, 50),
      String(courier_comment || '').slice(0, 1000),
      scheduledAt,
      etaMin,
      etaMax
    );
    const orderId = result.lastInsertRowid;
    const insertItem = db.prepare(`
      INSERT INTO order_items (order_id, menu_item_id, quantity, price_at_order, name_snapshot)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const item of orderItems) {
      insertItem.run(orderId, item.menu_item_id, item.quantity, item.price_at_order, item.name_snapshot);
    }
    return orderId;
  });

  const orderId = createOrder();
  recordStatus(orderId, 'new', 'customer', user_id, 'Заказ создан');
  setImmediate(() => require('../services/notifications').notifyNewOrder(orderId).catch(error => console.error('New order notification error:', error.message)));

  logAction(user_id, 'create_order', 'order', orderId, orderNumber);

  if (promoId) {
    db.prepare('UPDATE promo_codes SET uses_count = uses_count + 1 WHERE id = ?').run(promoId);
  }

  // Уведомление в Telegram о новом заказе (если настроен бот)
  try {
    const tgRow = db.prepare("SELECT value FROM settings WHERE key = 'telegram_bot_token'").get();
    const tgChat = db.prepare("SELECT value FROM settings WHERE key = 'telegram_chat_id'").get();
    if (tgRow && tgRow.value && tgChat && tgChat.value) {
      const itemsText = orderItems.map(i => `• ${i.name_snapshot} ×${i.quantity}`).join('\n');
      const text = `
🍣 <b>Новый заказ SmolRoll</b>
📋 ${orderNumber}
👤 ${customer_name.trim()}
📞 ${customer_phone.trim()}
📍 ${finalDeliveryAddress}
💰 ${finalTotal} ₽ (доставка ${deliveryPrice} ₽)
${discountAmount > 0 ? '🎁 Скидка: ' + discountAmount + ' ₽ (промокод ' + promoCode + ')' : ''}
💳 ${selectedPaymentMethod === 'online' ? 'Онлайн' : 'Наличными'}
📝 ${comment || 'без комментария'}

${itemsText}
      `.trim();
      fetch(`https://api.telegram.org/bot${tgRow.value}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChat.value,
          text: text,
          parse_mode: 'HTML'
        })
      }).catch(e => console.error('Telegram notify failed:', e.message));
    }
  } catch (e) {
    console.error('Telegram notify error:', e.message);
  }

  return {
    orderId,
    orderNumber,
    finalTotal,
    deliveryPrice,
    selectedPaymentMethod,
    discountAmount,
    promoCode,
    deliveryType: delivery_type,
    requestedDeliveryAt: scheduledAt,
    estimatedMinMinutes: etaMin,
    estimatedMaxMinutes: etaMax
  };
}

// POST /api/orders — создать заказ (только для авторизованных клиентов)
router.post('/', requireUser, async (req, res) => {
  try {
    const { orderId, orderNumber, finalTotal, deliveryPrice, selectedPaymentMethod, discountAmount, promoCode, deliveryType, requestedDeliveryAt, estimatedMinMinutes, estimatedMaxMinutes } =
      createOrderTransaction({ ...req.body, user_id: req.session.userId });

    let paymentUrl = null;
    let paymentError = null;

    if (selectedPaymentMethod === 'online') {
      try {
        const payment = await require('./payments').createPayment(orderId);
        paymentUrl = payment.url;
      } catch (error) {
        console.error('Payment creation failed:', error.message);
        paymentError = 'Заказ сохранён, но ссылку на оплату создать не удалось. Выберите оплату при получении или свяжитесь с магазином.';
        db.prepare("UPDATE orders SET payment_status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(orderId);
      }
    }

    res.status(201).json({
      ok: true,
      order_id: orderId,
      order_number: orderNumber,
      total_amount: finalTotal,
      delivery_price: deliveryPrice,
      discount_amount: discountAmount,
      promo_code: promoCode,
      delivery_type: deliveryType,
      requested_delivery_at: requestedDeliveryAt,
      estimated_min_minutes: estimatedMinMinutes,
      estimated_max_minutes: estimatedMaxMinutes,
      payment_url: paymentUrl,
      payment_error: paymentError
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// POST /api/orders/repeat/:id — повторный заказ в один клик
router.post('/repeat/:id', requireUser, async (req, res) => {
  try {
    const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, req.session.userId);
    if (!order) return res.status(404).json({ error: 'Заказ не найден' });

    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(req.params.id);
    const orderItems = items.map(i => ({
      menu_item_id: i.menu_item_id,
      quantity: i.quantity
    }));

    const { orderId, orderNumber, finalTotal, deliveryPrice, selectedPaymentMethod, discountAmount, promoCode, deliveryType, requestedDeliveryAt, estimatedMinMinutes, estimatedMaxMinutes } =
      createOrderTransaction({
        customer_name: order.customer_name,
        customer_phone: order.customer_phone,
        delivery_address: order.delivery_address,
        delivery_zone_id: order.delivery_zone_id,
        delivery_type: order.delivery_type || 'delivery',
        apartment: order.apartment,
        entrance: order.entrance,
        floor: order.floor,
        intercom: order.intercom,
        courier_comment: order.courier_comment,
        comment: order.comment || 'Повтор заказа #' + order.order_number,
        items: orderItems,
        payment_method: order.payment_method,
        user_id: req.session.userId
      });

    let paymentUrl = null;
    let paymentError = null;

    if (selectedPaymentMethod === 'online') {
      try {
        const payment = await require('./payments').createPayment(orderId);
        paymentUrl = payment.url;
      } catch (error) {
        console.error('Payment creation failed:', error.message);
        paymentError = 'Заказ сохранён, но ссылку на оплату создать не удалось.';
        db.prepare("UPDATE orders SET payment_status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(orderId);
      }
    }

    res.status(201).json({
      ok: true,
      order_id: orderId,
      order_number: orderNumber,
      total_amount: finalTotal,
      delivery_price: deliveryPrice,
      discount_amount: discountAmount,
      promo_code: promoCode,
      delivery_type: deliveryType,
      requested_delivery_at: requestedDeliveryAt,
      estimated_min_minutes: estimatedMinMinutes,
      estimated_max_minutes: estimatedMaxMinutes,
      payment_url: paymentUrl,
      payment_error: paymentError
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Публичное отслеживание: номер заказа + последние 10 цифр телефона.
router.get('/track/:orderNumber', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_number = ?').get(String(req.params.orderNumber).trim());
  const phone = String(req.query.phone || '').replace(/\D/g, '').slice(-10);
  const orderPhone = order ? String(order.customer_phone || '').replace(/\D/g, '').slice(-10) : '';
  if (!order || !phone || phone !== orderPhone) return res.status(404).json({ error: 'Заказ не найден. Проверьте номер и телефон.' });
  const history = db.prepare('SELECT status, comment, created_at FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC, id ASC').all(order.id);
  res.json({
    order_number: order.order_number,
    status: order.status,
    created_at: order.created_at,
    updated_at: order.updated_at,
    delivery_type: order.delivery_type || 'delivery',
    requested_delivery_at: order.requested_delivery_at,
    estimated_min_minutes: order.estimated_min_minutes,
    estimated_max_minutes: order.estimated_max_minutes,
    total_amount: order.total_amount,
    payment_status: order.payment_status,
    history
  });
});

// GET /api/orders/my — заказы текущего пользователя
router.get('/my', requireUser, (req, res) => {
  const { limit = 50 } = req.query;
  const orders = db.prepare(`
    SELECT * FROM orders WHERE user_id = ?
    ORDER BY created_at DESC LIMIT ?
  `).all(req.session.userId, Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200));
  const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const o of orders) {
    o.items = getItems.all(o.id);
  }
  res.json(orders);
});

// Данные заказов содержат персональные данные и доступны только администратору.
router.get('/:id', requireAdmin, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Not found' });
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(req.params.id);
  const history = db.prepare('SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC, id ASC').all(order.id);
  res.json({ ...order, items, history });
});

// GET /api/orders — список заказов (админ)
router.get('/', requireAdmin, (req, res) => {
  const { status, limit = 50 } = req.query;
  let sql = 'SELECT * FROM orders';
  const params = [];
  if (status) {
    sql += ' WHERE status = ?';
    params.push(status);
  }
  sql += ' ORDER BY created_at DESC LIMIT ?';
  params.push(Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200));
  const orders = db.prepare(sql).all(...params);
  res.json(orders);
});

// Активные акции для витрины и кнопки «Добавить и применить».
router.get('/promotions/active', (req, res) => {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const promos = db.prepare(`
    SELECT p.id, p.code, p.discount_type, p.discount_value, p.min_order, p.max_discount,
           p.description, p.image_url, p.menu_item_id, p.active_from, p.active_until,
           m.name AS item_name, m.price AS item_price, m.in_stock
    FROM promo_codes p
    LEFT JOIN menu_items m ON m.id = p.menu_item_id AND m.is_active = 1
    WHERE p.is_active = 1
      AND (p.active_from IS NULL OR p.active_from <= ?)
      AND (p.active_until IS NULL OR p.active_until >= ?)
      AND (p.uses_limit IS NULL OR p.uses_count < p.uses_limit)
    ORDER BY p.created_at DESC
  `).all(now, now);
  res.json(promos);
});

// GET /api/orders/promo-code/check — публичная проверка промокода
router.get('/promo-code/check', (req, res) => {
  const { code } = req.query;
  if (!code) return res.status(400).json({ error: 'Укажите код' });
  const cleanCode = String(code).trim().toUpperCase();
  const promo = db.prepare('SELECT * FROM promo_codes WHERE code = ? AND is_active = 1').get(cleanCode);
  if (!promo) return res.status(404).json({ error: 'Промокод не найден или не активен' });

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  if (promo.active_from && now < promo.active_from) {
    return res.status(400).json({ error: 'Действие промокода ещё не началось' });
  }
  if (promo.active_until && now > promo.active_until) {
    return res.status(400).json({ error: 'Срок действия промокода истек' });
  }
  if (promo.uses_limit !== null && promo.uses_count >= promo.uses_limit) {
    return res.status(400).json({ error: 'Лимит использований промокода исчерпан' });
  }

  let description = '';
  if (promo.discount_type === 'percent') {
    description = '- ' + promo.discount_value + '%';
    if (promo.max_discount !== null) description += ' (макс. ' + promo.max_discount + ' ₽)';
  } else {
    description = '- ' + promo.discount_value + ' ₽';
  }

  res.json({
    valid: true,
    code: cleanCode,
    discount_type: promo.discount_type,
    discount_value: promo.discount_value,
    min_order: promo.min_order,
    max_discount: promo.max_discount,
    description: promo.description || description,
    menu_item_id: promo.menu_item_id,
    per_user_limit: promo.per_user_limit,
    active_from: promo.active_from,
    active_until: promo.active_until
  });
});

// POST /api/orders/:id/cancel — отмена заказа (админ или клиент)
router.post('/:id/cancel', requireAdminOrUser, (req, res) => {
  const isAdmin = req.session.adminId;
  const order = isAdmin
    ? db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id)
    : db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, req.session.userId);
  if (!order) return res.status(404).json({ error: 'Заказ не найден' });
  if (!['new', 'confirmed'].includes(order.status)) {
    return res.status(400).json({ error: 'Этот заказ нельзя отменить' });
  }
  changeOrderStatus(req.params.id, 'cancelled', isAdmin ? 'admin' : 'customer', isAdmin ? req.session.adminId : req.session.userId, isAdmin ? 'Отменён администратором' : 'Отменён клиентом');
  logAction(isAdmin ? req.session.adminId : req.session.userId, 'cancel_order', 'order', Number.parseInt(req.params.id, 10), isAdmin ? 'admin cancelled' : 'client cancelled');
  res.json({ ok: true });
});

module.exports = router;
